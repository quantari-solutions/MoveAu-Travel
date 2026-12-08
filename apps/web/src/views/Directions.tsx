import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { LngLatBounds, Marker, type ExpressionSpecification, type GeoJSONSource, type Map as MapLibreMap, type MapLayerMouseEvent } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { OPAL_CARD_LABELS } from '@moveau/shared-types';
import { api, ApiRequestError, type FoodPick, type FoodSuggestions, type Place, type Route, type RouteCamera, type RouteIncident, type RoutePreference, type TransitOption, type TravelMode, type TripBriefing, type TripMode } from '../api';
import { Icon } from '../components';
import { recordProblem } from '../diagnostics';
import { age, clock, dayTime, duration } from '../format';
import { FoodItem } from '../TripView';
import { alongRoute, driveCostText, fareText, isTravel, legChips, optionLabels, ridesText, singleOption, thinPath, trackworkLabels, travelOf, wayCostText, wayTitle, type Travel } from '../ways';
import { retryLocation, startLocation, useLocation } from '../location';
import {
  advance,
  announcement,
  announcer,
  arrivalTime,
  cameraName,
  cameraRoadHere,
  cameraWarnDistance,
  cameraWords,
  camerasAhead,
  canRecheck,
  closuresAhead,
  cumulative,
  incidentsAhead,
  offerWords,
  recheckDelay,
  sameCourse,
  shortDistance,
  snapToLine,
  spokenDistance,
  track,
  turnSymbol,
  worthOffering,
  type Announcer,
  type Progress,
  type Tracker,
} from '../nav';
import { onBack, tap } from '../native';
import { instantPlaces, kindLabel, SEARCH_DEBOUNCE_MS, searchPlaces } from '../places';
import { foodToSend, opalCardToSend, type Settings } from '../settings';
import { useSpeech } from '../voice';
import { useCommands, type Command, type CommandResult } from '../commands';

type Stage = 'search' | 'preview' | 'navigate';

const MODE_KEY = 'moveau.travelMode.v1';
const PREFERENCE_KEY = 'moveau.routePreference.v1';
const PREFERENCES: Array<{ id: RoutePreference; label: string; hint: string }> = [
  { id: 'fastest', label: 'Fastest', hint: 'Least time by the router\u2019s estimate' },
  { id: 'shortest', label: 'Shortest', hint: 'Fewest kilometres' },
];
/** How long a camera card and a route offer stay on screen. */
const CAMERA_CARD_MS = 8_000;
const OFFER_MS = 30_000;
const MODES: Array<{ id: Travel; label: string; icon: string }> = [
  { id: 'drive', label: 'Drive', icon: 'drive' },
  { id: 'transit', label: 'Transit', icon: 'public_transport' },
  { id: 'walk', label: 'Walk', icon: 'walk' },
  { id: 'cycle', label: 'Cycle', icon: 'cycle' },
];
/** How long a food card stays while driving, and how far ahead a place is announced. */
const FOOD_CARD_MS = 12_000;
const FOOD_AHEAD_M = 3_000;
const SOURCE = 'moveau-route';
const LAYERS = ['route-alt', 'route-casing', 'route-main'];
/** How close an incident must be to the line to count as on the route. */
const NEAR_ROUTE = { drive: 150, walk: 60, cycle: 60 } as const;

const minutes = (seconds: number) => duration(Math.max(1, Math.round(seconds / 60)));

function readPreference(): RoutePreference {
  try {
    return localStorage.getItem(PREFERENCE_KEY) === 'shortest' ? 'shortest' : 'fastest';
  } catch {
    return 'fastest';
  }
}

/** Which route is the quickest and which the shortest, for the labels on the route cards. */
function routeLabels(routes: Route[]): Map<number, string[]> {
  const labels = new Map<number, string[]>();
  if (routes.length < 2) return labels;
  const add = (index: number, label: string) => labels.set(index, [...(labels.get(index) ?? []), label]);
  add(routes.reduce((best, item, index) => (item.durationSeconds < routes[best]!.durationSeconds ? index : best), 0), 'Fastest');
  add(routes.reduce((best, item, index) => (item.distanceMetres < routes[best]!.distanceMetres ? index : best), 0), 'Shortest');
  const fewest = routes.reduce((best, item, index) => (item.cameras.length < routes[best]!.cameras.length ? index : best), 0);
  if (routes.some((item) => item.cameras.length !== routes[fewest]!.cameras.length)) add(fewest, routes[fewest]!.cameras.length ? 'Fewest cameras' : 'No cameras');
  return labels;
}

function readMode(): Travel {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return isTravel(saved) ? saved : 'drive';
  } catch {
    return 'drive';
  }
}

/** The road most of the route is on, for "via ...". */
function via(route: Route): string | null {
  const totals = new Map<string, number>();
  for (const step of route.steps) for (const name of step.streetNames.slice(0, 1)) totals.set(name, (totals.get(name) ?? 0) + step.distanceMetres);
  let best: string | null = null;
  for (const [name, metres] of totals) if (!best || metres > totals.get(best)!) best = name;
  return best;
}

/** Draws the routes. Throws while a new map style is still loading; they are drawn again when it has. */
function drawRoutes(map: MapLibreMap, routes: Route[], selected: number): void {
  const data: FeatureCollection = {
    type: 'FeatureCollection',
    // The chosen route last, so it is drawn on top.
    features: routes
      .map((route, index) => ({ type: 'Feature' as const, properties: { index, selected: index === selected }, geometry: { type: 'LineString' as const, coordinates: route.geometry } }))
      .sort((a, b) => Number(a.properties.selected) - Number(b.properties.selected)),
  };
  const source = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (source) {
    source.setData(data);
    return;
  }
  map.addSource(SOURCE, { type: 'geojson', data });
  const beforeLabels = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
  const width = (base: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 8, base * 0.5, 14, base, 18, base * 1.5];
  map.addLayer({ id: 'route-alt', type: 'line', source: SOURCE, filter: ['!', ['get', 'selected']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#7f95b5', 'line-width': width(6), 'line-opacity': 0.85 } }, beforeLabels);
  map.addLayer({ id: 'route-casing', type: 'line', source: SOURCE, filter: ['get', 'selected'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0b3d91', 'line-width': width(10) } }, beforeLabels);
  map.addLayer({ id: 'route-main', type: 'line', source: SOURCE, filter: ['get', 'selected'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2f7cf6', 'line-width': width(6.5) } }, beforeLabels);
}

function clearRoutes(map: MapLibreMap): void {
  try {
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  } catch {
    // The style is being replaced, which removes them anyway.
  }
}

/** A box around the next part of the route, within the API's 2° limit. */
function boxAhead(line: Array<[number, number]>, from: number): string | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (let i = Math.max(0, from); i < line.length; i++) {
    const [lng, lat] = line[i]!;
    const w = Math.min(west, lng);
    const e = Math.max(east, lng);
    const s = Math.min(south, lat);
    const n = Math.max(north, lat);
    if (e - w > 1.9 || n - s > 1.9) break;
    [west, east, south, north] = [w, e, s, n];
  }
  if (!Number.isFinite(west)) return null;
  const pad = 0.01;
  return [west - pad, south - pad, east + pad, north + pad].map((value) => value.toFixed(4)).join(',');
}

function zoomFor(speed: number | null, mode: TravelMode): number {
  if (mode !== 'drive') return 17.3;
  const s = speed ?? 0;
  return s < 8 ? 17 : s < 17 ? 16.4 : s < 25 ? 15.8 : 15.2;
}

export function Directions({
  map,
  ready,
  settings,
  initialDestination,
  onClose,
  onNavigating,
  onPreview,
}: {
  map: MapLibreMap | null;
  ready: number;
  settings: Settings;
  initialDestination: Place | null;
  onClose: () => void;
  onNavigating: (on: boolean) => void;
  onPreview: () => void;
}) {
  const { status: locationStatus, fix } = useLocation();
  const [stage, setStage] = useState<Stage>(initialDestination ? 'preview' : 'search');
  const [to, setTo] = useState<Place | null>(initialDestination);
  const [from, setFrom] = useState<Place | null>(null);
  const [editing, setEditing] = useState<'to' | 'from'>('to');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [mode, setMode] = useState<Travel>(readMode);
  const [preference, setPreference] = useState<RoutePreference>(readPreference);
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [loading, setLoading] = useState(false);
  const [routeNote, setRouteNote] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [liveIncidents, setLiveIncidents] = useState<RouteIncident[]>([]);
  const [arrived, setArrived] = useState(false);
  const [voiceOn, setVoiceOn] = useState(settings.navVoice);
  const [paused, setPaused] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  /** The camera being warned about, shown for a few seconds. */
  const [cameraCard, setCameraCard] = useState<{ item: RouteCamera; at: number } | null>(null);
  /** A better route found while driving, waiting for the driver's choice. */
  const [offer, setOffer] = useState<{ route: Route; saving: number; avoidsClosure: boolean; at: number } | null>(null);
  /** Every way to make this trip with its cost, from the trip briefing; null while it loads or when it failed. */
  const [briefing, setBriefing] = useState<TripBriefing | null>(null);
  const [briefingNote, setBriefingNote] = useState<string | null>(null);
  const [waysRetry, setWaysRetry] = useState(0);
  const briefingKey = useRef<string | null>(null);
  /** Places to eat along the chosen driving route. */
  const [food, setFood] = useState<FoodSuggestions | null>(null);
  const foodKey = useRef<string | null>(null);
  /** The place to eat coming up while driving, shown for a few seconds. */
  const [foodCard, setFoodCard] = useState<{ pick: FoodPick; metresAlong: number } | null>(null);
  /** Which public transport journey is unfolded. */
  const [openOption, setOpenOption] = useState<number | 'park_and_ride' | null>(null);
  const speech = useSpeech(settings.voice);
  const voiceRef = useRef(voiceOn);
  voiceRef.current = voiceOn;
  const say = useCallback(
    (text: string | null) => {
      if (text && voiceRef.current) speech.speak(text);
    },
    [speech.speak],
  );
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const nav = useRef<{ tracker: Tracker; announcer: Announcer; lastReroute: number; heard: Set<string>; warned: Set<string>; along: number[]; cameras: RouteCamera[]; cameraRoads: Route['cameraRoads']; checking: boolean; food: Array<{ pick: FoodPick; metresAlong: number }>; fed: Set<string> } | null>(null);
  const destinationMarker = useRef<Marker | null>(null);
  const origin = useRef<{ lng: number; lat: number } | null>(null);
  const route = routes?.[selected] ?? null;
  // The latest values for the timers, which must not restart on every position.
  const fixRef = useRef(fix);
  fixRef.current = fix;
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const routeRef = useRef(route);
  routeRef.current = route;
  const offerRef = useRef(offer);
  offerRef.current = offer;
  const liveIncidentsRef = useRef(liveIncidents);
  liveIncidentsRef.current = liveIncidents;

  // ── Search ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (stage !== 'search') return;
    input.current?.focus();
  }, [stage, editing]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      setSearchNote(null);
      return;
    }
    let cancelled = false;
    // Suburbs the app carries show at once; the server's stations, streets and places follow.
    const instant = instantPlaces(q, fix);
    if (instant.length) {
      setResults(instant);
      setSearchNote(null);
    }
    const timer = setTimeout(() => {
      searchPlaces(q, fix)
        .then((found) => {
          if (cancelled) return;
          setResults(found);
          setSearchNote(found.length ? null : 'No places found in Australia. Try a street address, suburb or the name of a place.');
        })
        .catch((error: Error) => {
          if (cancelled) return;
          if (instant.length) return;
          setResults([]);
          setSearchNote(error instanceof ApiRequestError && error.status === 0 ? 'Connecting to MoveAU… try again in a moment.' : "Place search isn't answering just now. Try again in a moment.");
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // The position only ranks results; a new fix does not repeat the search.
  }, [query]);

  // Searching starts the phone's location if it is not already being followed, so the nearest places rank first.
  useEffect(() => {
    if (stage === 'search') void startLocation();
  }, [stage]);

  const choose = (place: Place) => {
    tap();
    if (editing === 'from') setFrom(place);
    else setTo(place);
    setQuery('');
    setResults(null);
    setStage('preview');
  };

  // ── Routes ────────────────────────────────────────────────────────────
  const start = from?.location ?? (fix ? { lng: fix.lng, lat: fix.lat } : null);
  const haveStart = start !== null;
  const [retry, setRetry] = useState(0);
  const loadRoutes = useCallback(
    async (begin: { lng: number; lat: number }, end: Place, travel: TravelMode) => {
      setLoading(true);
      setRouteNote(null);
      origin.current = begin;
      try {
        const answer = await api.directions({ from: begin, to: end.location, mode: travel, alternatives: true, preference: travel === 'drive' ? preference : 'fastest' });
        setRoutes(answer.data.routes);
        setSelected(0);
      } catch (error) {
        setRoutes(null);
        const status = error instanceof ApiRequestError ? error.status : -1;
        setRouteNote(
          status === 422
            ? (error as Error).message
            : status === 0
              ? 'Connecting to MoveAU. The server may take up to a minute to wake up; trying again…'
              : "Directions aren't available just now. Trying again…",
        );
        if (status !== 422) {
          if (status !== 0) recordProblem('directions', (error as Error).message, { report: true });
          setTimeout(() => setRetry((value) => value + 1), status === 0 ? 8_000 : 20_000);
        }
      } finally {
        setLoading(false);
      }
    },
    [preference],
  );
  useEffect(() => {
    if (stage !== 'preview' || !to || !haveStart) return;
    if (mode === 'transit') {
      setRoutes(null);
      setRouteNote(null);
      setLoading(false);
      return;
    }
    void loadRoutes(start!, to, mode);
    // A new position does not reload the preview; the route starts where the traveller was when it was asked for.
  }, [stage, to, from, mode, haveStart, retry, loadRoutes]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCE_KEY, preference);
    } catch {
      // Remembered for this visit only.
    }
  }, [preference]);

  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Remembered for this visit only.
    }
  }, [mode]);

  // ── Every way to go, with its cost ────────────────────────────────────
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    const begin = startRef.current;
    if (stage !== 'preview' || !to || !begin) return;
    // One briefing per trip: a new position does not ask again, a new start or destination does.
    const key = `${from ? `${from.location.lng},${from.location.lat}` : 'here'}>${to.location.lng},${to.location.lat}|${settings.opalCard}|${waysRetry}`;
    if (briefingKey.current === key) return;
    briefingKey.current = key;
    setBriefing(null);
    setBriefingNote(null);
    setOpenOption(null);
    let cancelled = false;
    const preferences = foodToSend(settings);
    api
      .planTrip({
        from: { name: from?.name ?? 'Your location', location: begin },
        to: { name: to.name, location: to.location },
        vehicle: { fuelType: settings.fuelType, litres: settings.litres, consumption: settings.consumption },
        ...(preferences ? { food: preferences } : {}),
        suggestFood: settings.suggestFood,
        ...opalCardToSend(settings),
      })
      .then((answer) => {
        if (!cancelled) setBriefing(answer.data);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        briefingKey.current = null;
        const status = error instanceof ApiRequestError ? error.status : -1;
        setBriefingNote(status === 0 ? 'Connecting to MoveAU for public transport and prices…' : status === 400 ? (error as Error).message : "Public transport and prices aren't available just now.");
        if (status > 0 && status !== 400) recordProblem('ways', (error as Error).message, { report: true });
      });
    return () => {
      cancelled = true;
    };
  }, [stage, to, from, haveStart, settings, waysRetry]);

  // Food along the chosen driving route (the briefing's picks follow the straight line; these follow the road).
  useEffect(() => {
    if (stage !== 'preview' || mode !== 'drive' || !route || !to || !settings.suggestFood) return;
    const key = `${route.geometry.length}:${route.distanceMetres}:${route.geometry[0]?.join(',')}>${to.location.lng},${to.location.lat}`;
    if (foodKey.current === key) return;
    foodKey.current = key;
    setFood(null);
    let cancelled = false;
    const preferences = foodToSend(settings);
    api
      .foodSuggest({ along: thinPath(route.geometry), minutes: Math.max(1, Math.round(route.durationSeconds / 60)), ...(preferences ? { food: preferences } : {}) })
      .then((answer) => {
        if (!cancelled) setFood(answer.data);
      })
      .catch(() => {
        if (!cancelled) foodKey.current = null;
      });
    return () => {
      cancelled = true;
    };
  }, [stage, mode, route, to, settings]);

  // ── Drawing on the map ────────────────────────────────────────────────
  useEffect(() => {
    if (!map || ready === 0) return;
    if (!routes?.length) return clearRoutes(map);
    try {
      drawRoutes(map, routes, selected);
    } catch {
      // The map style is changing; `ready` changes when it has loaded and this runs again.
    }
  }, [map, ready, routes, selected]);

  useEffect(() => {
    if (!map) return;
    const pick = (event: MapLayerMouseEvent) => {
      const index = event.features?.[0]?.properties?.index;
      if (typeof index === 'number' && stage === 'preview') setSelected(index);
    };
    map.on('click', 'route-alt', pick);
    return () => {
      map.off('click', 'route-alt', pick);
    };
  }, [map, stage]);

  useEffect(() => {
    if (!map || !to) return;
    if (!destinationMarker.current) {
      const element = document.createElement('div');
      element.className = 'dest-pin';
      element.setAttribute('role', 'img');
      element.setAttribute('aria-label', `Destination: ${to.name}`);
      destinationMarker.current = new Marker({ element, anchor: 'bottom' });
    }
    destinationMarker.current.setLngLat([to.location.lng, to.location.lat]).addTo(map);
  }, [map, to]);

  // Fit the routes on screen in the preview.
  useEffect(() => {
    if (!map || !routes?.length || stage !== 'preview') return;
    onPreview();
    const bounds = new LngLatBounds();
    for (const item of routes) for (const point of item.geometry) bounds.extend(point);
    const phone = matchMedia('(max-width: 640px)').matches;
    // Leaves room for the route options, which cover the bottom of the map on a phone and the left on wider screens.
    const covered = panel.current?.offsetHeight ?? 330;
    const wide = panel.current ? panel.current.offsetWidth + 40 : 440;
    map.fitBounds(bounds, { padding: phone ? { top: 70, bottom: Math.min(covered + 30, map.getContainer().clientHeight - 140), left: 40, right: 40 } : { top: 80, bottom: 80, left: wide, right: 80 }, duration: 700, maxZoom: 16, bearing: 0, pitch: 0 });
  }, [map, routes, stage, onPreview]);

  // Clean up the map when closing.
  useEffect(
    () => () => {
      destinationMarker.current?.remove();
      if (map) {
        clearRoutes(map);
        map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, pitch: 0, bearing: 0, duration: 400 });
      }
    },
    [map],
  );

  // ── Navigation ────────────────────────────────────────────────────────
  const beginNavigation = () => {
    if (!route) return;
    tap();
    const along = cumulative(route.geometry);
    const picks = route.mode === 'drive' ? (food?.onTheWay ?? briefing?.food?.onTheWay ?? []) : [];
    const foodAlong = picks
      .map((pick) => ({ pick, ...alongRoute(pick.place.location, route.geometry, along) }))
      .filter((item) => item.metresOff <= 600)
      .sort((a, b) => a.metresAlong - b.metresAlong);
    nav.current = { tracker: track(route), announcer: announcer(), lastReroute: 0, heard: new Set(), warned: new Set(), along, cameras: route.cameras, cameraRoads: route.cameraRoads, checking: false, food: foodAlong, fed: new Set() };
    setLiveIncidents(route.incidents);
    setCameraCard(null);
    setFoodCard(null);
    setOffer(null);
    setArrived(false);
    setPaused(false);
    setRoutes([route]);
    setSelected(0);
    setStage('navigate');
    onNavigating(true);
    const first = route.steps[0];
    say(first ? (first.spokenBefore ?? first.instruction) : null);
  };

  const endNavigation = useCallback(() => {
    speech.cancel();
    nav.current = null;
    setProgress(null);
    setCameraCard(null);
    setOffer(null);
    setStage('preview');
    onNavigating(false);
    if (map) map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, pitch: 0, bearing: 0, duration: 500 });
  }, [map, onNavigating, speech.cancel]);

  // Leaving the map while navigating ends the guidance cleanly.
  useEffect(() => () => onNavigating(false), [onNavigating]);

  const reroute = useCallback(
    async (here: { lng: number; lat: number }) => {
      if (!to || !nav.current) return;
      nav.current.lastReroute = Date.now();
      setRerouting(true);
      say('Rerouting.');
      try {
        const travel = routeRef.current?.mode ?? 'drive';
        const answer = await api.directions({ from: here, to: to.location, mode: travel, alternatives: false, preference: travel === 'drive' ? preference : 'fastest' });
        const next = answer.data.routes[0];
        if (!next || !nav.current) return;
        follow(next);
      } catch (error) {
        if (!(error instanceof ApiRequestError && error.status === 0)) recordProblem('reroute', (error as Error).message, { report: true });
      } finally {
        setRerouting(false);
      }
    },
    [to, preference, say],
  );

  /** Guidance continues on a new route (after a reroute, or when the driver takes a better route). Cameras already warned about stay warned. */
  const follow = (next: Route) => {
    if (!nav.current) return;
    const along = cumulative(next.geometry);
    nav.current = {
      ...nav.current, tracker: track(next), announcer: announcer(), along, cameras: next.cameras, cameraRoads: next.cameraRoads,
      food: nav.current.food.map((item) => ({ pick: item.pick, ...alongRoute(item.pick.place.location, next.geometry, along) })).filter((item) => item.metresOff <= 600).sort((a, b) => a.metresAlong - b.metresAlong),
    };
    setRoutes([next]);
    setSelected(0);
    setLiveIncidents(next.incidents);
    setOffer(null);
  };

  const takeOffer = () => {
    if (!offer) return;
    tap();
    say('Taking the new route.');
    follow(offer.route);
  };

  // ── Voice commands ────────────────────────────────────────────────────
  const fuelPrice = briefing?.fuel?.centsPerLitre ?? null;
  const onTheWay = food?.onTheWay ?? briefing?.food?.onTheWay ?? [];
  const nearDestination = briefing?.food?.nearDestination ?? [];
  /** Guidance starts by itself once routes have loaded, after "take me to…" or "switch to walking" while on the way. */
  const autoStart = useRef(false);
  const beginRef = useRef(beginNavigation);
  beginRef.current = beginNavigation;
  useEffect(() => {
    if (!autoStart.current || stage !== 'preview' || !routes?.length || mode === 'transit') return;
    autoStart.current = false;
    beginRef.current();
  }, [routes, stage, mode]);
  const foodWords = (picks: FoodPick[]) => picks.slice(0, 3).map((pick) => `${pick.place.name}${pick.why ? `, ${pick.why}` : ''}`).join('. ');
  useCommands(
    useCallback(
      (command: Command): CommandResult => {
        const navigating = stage === 'navigate';
        switch (command.type) {
          case 'navigate': {
            if (navigating) endNavigation();
            nav.current = null;
            setFrom(null);
            setTo(command.to);
            setQuery('');
            setResults(null);
            if (command.travel) setMode(command.travel);
            setStage('preview');
            // While driving, the next destination starts at once; from the map, the traveller sees every way first.
            autoStart.current = navigating && (command.travel ?? mode) !== 'transit';
            return true;
          }
          case 'mode': {
            if (!to) return 'Tell me where to go first.';
            if (navigating) {
              if (command.travel === 'transit') return 'Public transport is on the Transit tab, which I can show once you end this trip.';
              endNavigation();
              autoStart.current = true;
            }
            setMode(command.travel);
            return true;
          }
          case 'preference': {
            if (mode !== 'drive') return 'Fastest or shortest only applies to driving.';
            setPreference(command.preference);
            return true;
          }
          case 'start': {
            if (navigating) return 'Guidance is already running.';
            if (!to) return 'Tell me where to go first.';
            if (mode === 'transit') return 'Public transport trips are guided by the Transit tab, not turn by turn.';
            if (!routeRef.current) {
              autoStart.current = true;
              return true;
            }
            beginRef.current();
            return true;
          }
          case 'end': {
            if (!navigating) return "There's no trip running.";
            endNavigation();
            return true;
          }
          case 'mute':
            setVoiceOn(false);
            return true;
          case 'unmute':
            setVoiceOn(true);
            return true;
          case 'repeat': {
            if (!navigating || !routeRef.current) return "There's no trip running.";
            const next = progressRef.current?.next ?? routeRef.current.steps[1] ?? routeRef.current.steps[0];
            if (!next) return 'You are nearly there.';
            const metres = progressRef.current?.metresToNext;
            return `${metres !== undefined ? `In ${shortDistance(metres)}, ` : ''}${next.instruction}`;
          }
          case 'status': {
            if (!navigating || !routeRef.current) return "There's no trip running.";
            const secondsLeft = progressRef.current?.secondsLeft ?? routeRef.current.durationSeconds;
            const metresLeft = progressRef.current?.metresLeft ?? routeRef.current.distanceMetres;
            return `${shortDistance(metresLeft)} to go, about ${Math.max(1, Math.round(secondsLeft / 60))} minutes. Arriving at ${arrivalTime(secondsLeft)}.`;
          }
          case 'switch': {
            if (!offerRef.current) return 'There is no faster route to take right now.';
            follow(offerRef.current.route);
            return true;
          }
          case 'keep':
            setOffer(null);
            return true;
          case 'food': {
            if (navigating) {
              const along = progressRef.current?.snap.metresAlong ?? 0;
              const coming = (nav.current?.food ?? []).filter((item) => item.metresAlong > along).slice(0, 3);
              if (!coming.length) return mode === 'drive' ? 'No places to eat are left on this route. Try Nearby when you stop.' : 'Places to eat are listed at your destination.';
              return `Coming up: ${coming.map((item) => `${item.pick.place.name} in ${shortDistance(item.metresAlong - along)}`).join('. ')}.`;
            }
            const picks = mode === 'drive' ? onTheWay : nearDestination;
            if (!picks.length) return food === null && briefing === null ? 'Still looking for places to eat.' : 'No places to eat were found for this trip.';
            return `${mode === 'drive' ? 'On the way' : 'Near your destination'}: ${foodWords(picks)}.`;
          }
          case 'fuel':
            return fuelPrice !== null ? `Fuel is about ${(fuelPrice / 100).toFixed(2)} dollars a litre around here. Open Nearby for the cheapest stations.` : 'Open Nearby for the cheapest fuel stations around you.';
          default:
            return 'I did not get that.';
        }
      },
      [stage, mode, to, endNavigation, onTheWay, nearDestination, food, briefing, fuelPrice],
    ),
  );

  // Every new position moves the guidance on.
  useEffect(() => {
    if (stage !== 'navigate' || !fix || !nav.current || !route || arrived) return;
    const state = nav.current;
    const now = advance(state.tracker, [fix.lng, fix.lat], fix.accuracy);
    setProgress(now);
    if (now.arrived) {
      setArrived(true);
      say(`You have arrived at ${to?.name ?? 'your destination'}.`);
      return;
    }
    if (now.offRoute) {
      if (Date.now() - state.lastReroute > 12_000) void reroute({ lng: fix.lng, lat: fix.lat });
    } else {
      say(announcement(state.announcer, now, fix.speed, route.mode));
      // A live incident coming up is said once, when it is within 3 km.
      for (const item of incidentsAhead(liveIncidents, now.snap.metresAlong, 3_000)) {
        if (state.heard.has(item.incident.id)) continue;
        state.heard.add(item.incident.id);
        say(`${item.incident.isClosure ? 'Road closure' : item.incident.title} reported ahead, in ${spokenDistance(item.metresAlongRoute - now.snap.metresAlong)}.`);
        break;
      }
      // A speed or red-light camera is warned about once, 12 s ahead at the current speed (150–600 m). Cameras within 40 m of each other share one warning.
      const warnAt = route.mode === 'drive' ? cameraWarnDistance(fix.speed) : null;
      if (warnAt !== null) {
        const ahead = camerasAhead(state.cameras, now.snap.metresAlong, warnAt).filter((item) => !state.warned.has(item.camera.id));
        const first = ahead[0];
        if (first) {
          for (const item of ahead) if (item.metresAlongRoute - first.metresAlongRoute <= 40) state.warned.add(item.camera.id);
          say(cameraWords(first, first.metresAlongRoute - now.snap.metresAlong));
          setCameraCard({ item: first, at: Date.now() });
        }
      }
      // A place to eat that suits the traveller is mentioned once, 3 km before it, and never over a turn or a camera warning.
      if (route.mode === 'drive' && !cameraCard) {
        const coming = state.food.find((item) => !state.fed.has(item.pick.place.id) && item.metresAlong - now.snap.metresAlong > 200 && item.metresAlong - now.snap.metresAlong <= FOOD_AHEAD_M);
        if (coming && now.metresToNext > 400) {
          state.fed.add(coming.pick.place.id);
          setFoodCard(coming);
          say(`Coming up in ${spokenDistance(coming.metresAlong - now.snap.metresAlong)}: ${coming.pick.place.name}${coming.pick.why[0] ? `, ${coming.pick.why[0].replace(/, (your first choice|which you like)$/, '')}` : ''}.`);
        }
      }
    }
    if (map && !paused) {
      map.easeTo({
        center: now.offRoute ? [fix.lng, fix.lat] : now.snap.point,
        bearing: fix.heading ?? now.routeBearing,
        pitch: 55,
        zoom: zoomFor(fix.speed, route.mode),
        padding: { top: 140, bottom: 170, left: 0, right: 0 },
        duration: 950,
        easing: (t) => t,
        essential: true,
      });
    }
  }, [fix, stage]);

  // Live incidents on the rest of the route, refreshed every minute while navigating.
  useEffect(() => {
    if (stage !== 'navigate' || !route) return;
    let cancelled = false;
    const refresh = async () => {
      const state = nav.current;
      const box = state ? boxAhead(route.geometry, state.tracker.segment) : null;
      if (!state || !box) return;
      try {
        const answer = await api.incidents(box);
        if (cancelled || !nav.current) return;
        const limit = NEAR_ROUTE[route.mode];
        const found: RouteIncident[] = [];
        for (const incident of answer.data) {
          if (incident.ended) continue;
          const snap = snapToLine(route.geometry, state.along, [incident.location.lng, incident.location.lat]);
          if (snap.metresFromLine <= limit) found.push({ incident, metresAlongRoute: Math.round(snap.metresAlong), metresFromRoute: Math.round(snap.metresFromLine) });
        }
        setLiveIncidents(found.sort((a, b) => a.metresAlongRoute - b.metresAlongRoute));
      } catch {
        // Kept as it was; the next refresh tries again. The failed request is recorded for "Send report".
      }
    };
    const timer = setInterval(() => void refresh(), 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [stage, route]);

  // Every two minutes or so while driving, a fresh route from here is compared with the rest of this one. A route that
  // saves 90 s or more, or that gets around a closure ahead, is offered; the driver chooses. Without live traffic speeds
  // the estimates are the router's, so most checks find nothing new; a closure reported ahead is what changes them.
  useEffect(() => {
    if (stage !== 'navigate' || !route || route.mode !== 'drive' || !to || arrived) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      const state = nav.current;
      const here = fixRef.current;
      const now = progressRef.current;
      if (!state || !here || !now || state.checking || offerRef.current || !canRecheck(now, here.accuracy)) return;
      state.checking = true;
      try {
        const avoid = closuresAhead(liveIncidentsRef.current, now.snap.metresAlong);
        const answer = await api.directions({ from: { lng: here.lng, lat: here.lat }, to: to.location, mode: 'drive', alternatives: true, preference, avoid });
        if (cancelled || !nav.current) return;
        const current = routeRef.current;
        if (!current) return;
        const closuresNow = closuresAhead(liveIncidentsRef.current, now.snap.metresAlong).length;
        let best: { route: Route; saving: number; avoidsClosure: boolean } | null = null;
        for (const candidate of answer.data.routes) {
          if (sameCourse(current.geometry, state.along, candidate.geometry, state.tracker.segment)) continue;
          const saving = now.secondsLeft - candidate.durationSeconds;
          const avoidsClosure = closuresNow > 0 && candidate.incidents.filter((item) => item.incident.isClosure).length < closuresNow;
          if (!avoidsClosure && !worthOffering(now.secondsLeft, candidate.durationSeconds)) continue;
          if (!best || saving > best.saving) best = { route: candidate, saving, avoidsClosure };
        }
        if (best) {
          setOffer({ ...best, at: Date.now() });
          say(offerWords(best.saving, best.avoidsClosure));
        }
      } catch {
        // Nothing to offer this time; the next check tries again.
      } finally {
        if (nav.current) nav.current.checking = false;
      }
    };
    const schedule = () => {
      timer = setTimeout(() => {
        void check().finally(() => {
          if (!cancelled) schedule();
        });
      }, recheckDelay());
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [stage, route?.mode, to, arrived, preference, say]);

  // Cards and offers leave the screen on their own.
  useEffect(() => {
    if (!cameraCard) return;
    const timer = setTimeout(() => setCameraCard(null), CAMERA_CARD_MS);
    return () => clearTimeout(timer);
  }, [cameraCard]);
  useEffect(() => {
    if (!offer) return;
    const timer = setTimeout(() => setOffer(null), OFFER_MS);
    return () => clearTimeout(timer);
  }, [offer]);
  useEffect(() => {
    if (!foodCard) return;
    const timer = setTimeout(() => setFoodCard(null), FOOD_CARD_MS);
    return () => clearTimeout(timer);
  }, [foodCard]);

  // The screen stays on while navigating.
  useEffect(() => {
    if (stage !== 'navigate') return;
    let lock: WakeLockSentinel | null = null;
    const acquire = async () => {
      try {
        lock = (await navigator.wakeLock?.request('screen')) ?? null;
      } catch {
        // Not supported here; the phone's own screen timeout applies.
      }
    };
    void acquire();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [stage]);

  // Moving the map by hand while navigating pauses the camera; it comes back after a few seconds or with Re-centre.
  useEffect(() => {
    if (!map || stage !== 'navigate') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onDrag = (event: { originalEvent?: Event }) => {
      if (!event.originalEvent) return;
      setPaused(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setPaused(false), 12_000);
    };
    map.on('dragstart', onDrag);
    return () => {
      map.off('dragstart', onDrag);
      if (timer) clearTimeout(timer);
    };
  }, [map, stage]);

  // The Android back button steps back: navigation → preview → search → closed.
  useEffect(
    () =>
      onBack(() => {
        if (stage === 'navigate') endNavigation();
        else if (stage === 'preview' && !initialDestination) setStage('search');
        else onClose();
      }),
    [stage, endNavigation, onClose, initialDestination],
  );

  const labels = useMemo(() => routeLabels(routes ?? []), [routes]);
  const incidentsOnRoute = useMemo(() => (stage === 'navigate' ? liveIncidents : (route?.incidents ?? [])), [stage, liveIncidents, route]);
  const ways = briefing?.modes ?? null;
  const transitWay = ways?.find((way) => way.kind === 'public_transport') ?? null;
  const parkRideWay = ways?.find((way) => way.kind === 'park_and_ride') ?? null;

  // ── Views ─────────────────────────────────────────────────────────────
  if (stage === 'navigate' && route) {
    const next = progress?.next ?? route.steps[1] ?? null;
    const ahead = progress ? incidentsAhead(incidentsOnRoute, progress.snap.metresAlong, 5_000) : incidentsOnRoute.slice(0, 1);
    const secondsLeft = progress?.secondsLeft ?? route.durationSeconds;
    const cameraRoad = progress ? cameraRoadHere(nav.current?.cameraRoads ?? route.cameraRoads, progress.snap.metresAlong) : null;
    return (
      <>
        <div className="nav-banner" role="status" aria-live="polite">
          {arrived ? (
            <div className="nav-turn">
              <span className="nav-arrow" aria-hidden="true">⚑</span>
              <div>
                <div className="nav-distance">Arrived</div>
                <div className="nav-instruction">{to?.name}</div>
              </div>
            </div>
          ) : (
            <div className="nav-turn">
              <span className="nav-arrow" aria-hidden="true">{next ? turnSymbol(next.type) : '↑'}</span>
              <div>
                <div className="nav-distance">{progress ? shortDistance(progress.metresToNext) : '…'}</div>
                <div className="nav-instruction">{rerouting ? 'Finding a new route…' : (next?.instruction ?? route.steps[0]?.instruction)}</div>
              </div>
            </div>
          )}
          {!arrived && cameraCard && progress ? (
            <div className="nav-camera" role="alert">
              <Icon name="camera" />
              <span>
                <strong>{cameraName(cameraCard.item.camera)}</strong> · {shortDistance(Math.max(0, cameraCard.item.metresAlongRoute - progress.snap.metresAlong))} ahead
                {cameraCard.item.camera.schoolZone ? ' · school zone' : ''}
              </span>
            </div>
          ) : null}
          {!arrived && ahead[0] && progress ? (
            <div className={`nav-incident${ahead[0].incident.isClosure ? ' closure' : ''}`}>
              <Icon name="alert" /> {ahead[0].incident.title} · {shortDistance(Math.max(0, ahead[0].metresAlongRoute - progress.snap.metresAlong))} ahead
            </div>
          ) : null}
          {!arrived && foodCard && !cameraCard && progress ? (
            <div className="nav-food" role="status">
              <Icon name="food" />
              <span>
                <strong>{foodCard.pick.place.name}</strong> · {shortDistance(Math.max(0, foodCard.metresAlong - progress.snap.metresAlong))} ahead
                <span className="faint">{foodCard.pick.why.slice(0, 2).join(' · ')}{foodCard.pick.open === 'open' ? ' · open' : ' · hours unknown'}</span>
              </span>
              <button type="button" className="btn-outline small" onClick={() => { tap(); setFoodCard(null); }}>
                OK
              </button>
            </div>
          ) : null}
          {!arrived && !cameraCard && progress && cameraRoad ? (
            <div className="nav-incident calm">
              <Icon name="camera" /> Mobile speed cameras operate on {cameraRoad.street}
            </div>
          ) : null}
          {offer && !arrived ? (
            <div className="nav-offer" role="dialog" aria-label="A better route">
              <div>
                <strong>{offer.avoidsClosure ? 'Route around the closure' : 'Faster route'}</strong>
                <span className="faint">
                  {offer.saving >= 60 ? `Saves ${minutes(offer.saving)}` : offer.avoidsClosure ? 'Avoids the reported road closure' : 'A little quicker'} · {minutes(offer.route.durationSeconds)} · {shortDistance(offer.route.distanceMetres)}
                  {offer.route.cameras.length ? ` · ${offer.route.cameras.length} camera${offer.route.cameras.length === 1 ? '' : 's'}` : ''}
                </span>
              </div>
              <button type="button" className="btn-primary" onClick={takeOffer}>
                Switch
              </button>
              <button type="button" className="btn-outline" onClick={() => { tap(); setOffer(null); }}>
                Keep
              </button>
            </div>
          ) : null}
          {locationStatus !== 'on' ? <div className="nav-incident calm">Waiting for your position…</div> : null}
          {arrived && briefing?.food?.nearDestination.length ? (
            <div className="nav-arrived-food">
              <strong>Near here</strong>
              {briefing.food.nearDestination.slice(0, 3).map((pick) => (
                <span key={pick.place.id}>{pick.place.name} · {pick.why[0]}{pick.open === 'open' ? ' · open' : ''}</span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="nav-bottom glass">
          <div className="nav-eta">
            <strong>{arrived ? 'You have arrived' : arrivalTime(secondsLeft)}</strong>
            {!arrived ? (
              <span className="faint">
                {minutes(secondsLeft)} · {shortDistance(progress?.metresLeft ?? route.distanceMetres)}
              </span>
            ) : null}
          </div>
          <button type="button" className="icon-btn" aria-label={voiceOn ? 'Mute directions' : 'Speak directions'} aria-pressed={voiceOn} onClick={() => { setVoiceOn((on) => !on); speech.cancel(); }}>
            <Icon name={voiceOn ? 'volume' : 'mute'} />
          </button>
          {paused ? (
            <button type="button" className="btn-outline" onClick={() => setPaused(false)}>
              Re-centre
            </button>
          ) : null}
          <button type="button" className="btn-danger" onClick={endNavigation}>
            {arrived ? 'Done' : 'End'}
          </button>
        </div>
      </>
    );
  }

  const fields = (
    <div className="dir-fields">
      <button type="button" className={`dir-field${stage === 'search' && editing === 'from' ? ' active' : ''}`} onClick={() => { setEditing('from'); setStage('search'); }}>
        <span className="dir-dot from" aria-hidden="true" />
        <span className="dir-label">{from ? from.name : 'Your location'}</span>
      </button>
      <button type="button" className={`dir-field${stage === 'search' && editing === 'to' ? ' active' : ''}`} onClick={() => { setEditing('to'); setStage('search'); }}>
        <span className="dir-dot to" aria-hidden="true" />
        <span className={`dir-label${to ? '' : ' faint'}`}>{to ? to.name : 'Choose a destination'}</span>
      </button>
    </div>
  );

  if (stage === 'search') {
    const submit = (event: FormEvent) => {
      event.preventDefault();
      if (results?.[0]) choose(results[0]);
    };
    return (
      <div className="dir-panel search glass" role="dialog" aria-label="Directions">
        <div className="dir-head">
          <button type="button" className="icon-btn" aria-label="Close directions" onClick={onClose}>
            <Icon name="close" />
          </button>
          <form className="dir-search" onSubmit={submit} role="search">
            <Icon name="search" />
            <input
              ref={input}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              value={query}
              placeholder={editing === 'from' ? 'Start from…' : 'Search for a place or address'}
              aria-label={editing === 'from' ? 'Where to start from' : 'Where to'}
              onChange={(event) => setQuery(event.target.value)}
            />
          </form>
        </div>
        {to || from ? fields : null}
        <div className="dir-results">
          {editing === 'from' ? (
            <button type="button" className="dir-result" onClick={() => { setFrom(null); setStage(to ? 'preview' : 'search'); setEditing('to'); }}>
              <span className="cell-icon accent"><Icon name="locate" /></span>
              <span>
                <strong>Your location</strong>
                <span className="faint">{fix ? 'Found' : locationStatus === 'denied' ? 'Location is off for MoveAU' : 'Finding it…'}</span>
              </span>
            </button>
          ) : null}
          {(results ?? []).map((place) => (
            <button key={`${place.name}|${place.location.lng},${place.location.lat}`} type="button" className="dir-result" onClick={() => choose(place)}>
              <span className="cell-icon"><Icon name="pin" /></span>
              <span>
                <span className="place-line"><strong>{place.name}</strong>{place.address ? `, ${place.address}` : ''}</span>
                <span className="faint">{kindLabel(place.kind)}</span>
              </span>
            </button>
          ))}
          {searchNote ? <p className="faint dir-note">{searchNote}</p> : null}
          {!results && !searchNote ? <p className="faint dir-note">Search for an address, suburb, station or place in Australia.</p> : null}
        </div>
        <p className="dir-credit faint">Places: Transport for NSW · © OpenStreetMap contributors</p>
      </div>
    );
  }

  // Preview
  return (
    <div className="dir-panel preview glass" role="dialog" aria-label="Route options" ref={panel}>
      <div className="dir-head">
        <button type="button" className="icon-btn" aria-label="Back" onClick={() => (initialDestination ? onClose() : setStage('search'))}>
          <Icon name="close" />
        </button>
        {fields}
      </div>
      <div className="segmented dir-modes" role="radiogroup" aria-label="How to travel">
        {MODES.map((item) => (
          <button key={item.id} type="button" role="radio" aria-checked={mode === item.id} onClick={() => { tap(); setMode(item.id); }}>
            <Icon name={item.icon} /> {item.label}
          </button>
        ))}
      </div>
      {mode === 'drive' ? (
        <div className="segmented dir-modes dir-pref" role="radiogroup" aria-label="Which route first">
          {PREFERENCES.map((item) => (
            <button key={item.id} type="button" role="radio" aria-checked={preference === item.id} title={item.hint} onClick={() => { tap(); setPreference(item.id); }}>
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      {haveStart ? (
        <div className="dir-ways" role="group" aria-label="Every way to go, with its cost">
          {ways ? (
            ways.map((way) => {
              const target = travelOf(way.kind);
              const current = target === mode && (way.kind !== 'park_and_ride' || openOption === 'park_and_ride') && (way.kind !== 'public_transport' || openOption !== 'park_and_ride');
              const badge = briefing!.cheapest === way.kind ? 'Cheapest' : briefing!.fastest === way.kind ? 'Fastest' : null;
              return (
                <button
                  key={way.kind}
                  type="button"
                  className={`dir-way${way.available && way.journey ? '' : ' off'}`}
                  aria-pressed={current}
                  title={way.available ? way.basis : (way.reason ?? '')}
                  onClick={() => {
                    tap();
                    setMode(target);
                    setOpenOption(way.kind === 'park_and_ride' ? 'park_and_ride' : null);
                  }}
                >
                  <span className="dir-way-head"><Icon name={way.kind} /> {wayTitle(way)}</span>
                  {way.available && way.journey ? (
                    <>
                      <strong>{duration(way.journey.totalMinutes)}</strong>
                      <span className="dir-way-cost">{wayCostText(way)}</span>
                      {badge ? <span className={`tag ${badge === 'Cheapest' ? 'good' : 'neutral'}`}>{badge}</span> : null}
                    </>
                  ) : (
                    <span className="dir-way-cost">Not an option</span>
                  )}
                </button>
              );
            })
          ) : briefingNote ? (
            <p className="faint dir-note">
              {briefingNote}{' '}
              <button type="button" className="link-btn" onClick={() => setWaysRetry((value) => value + 1)}>
                Try again
              </button>
            </p>
          ) : (
            <p className="faint dir-note" aria-busy="true">Comparing every way to go and what each costs…</p>
          )}
        </div>
      ) : null}
      {!haveStart ? (
        <div className="notice calm" role="status">
          {locationStatus === 'denied' ? (
            <>
              Location is off for MoveAU. <button type="button" className="link-btn" onClick={() => void retryLocation()}>Turn it on</button> or choose where to start.
            </>
          ) : (
            'Finding your location…'
          )}
        </div>
      ) : mode === 'transit' ? (
        <TransitTab briefing={briefing} note={briefingNote} transit={transitWay} parkRide={parkRideWay} open={openOption} setOpen={setOpenOption} card={settings.opalCard} destination={to?.name ?? 'your destination'} food={nearDestination} />
      ) : loading && !routes ? (
        <div className="empty" aria-busy="true">Finding routes…</div>
      ) : routeNote ? (
        <div className="notice calm" role="status">{routeNote}</div>
      ) : routes ? (
        <>
          <div className="dir-routes" role="listbox" aria-label="Routes">
            {routes.map((item, index) => {
              const road = via(item);
              const count = item.incidents.length;
              const cameras = item.cameras.length;
              return (
                <button key={index} type="button" role="option" aria-selected={index === selected} className="dir-route" onClick={() => { tap(); setSelected(index); }}>
                  <span className="dir-route-time">{minutes(item.durationSeconds)}</span>
                  <span className="dir-route-info">
                    {shortDistance(item.distanceMetres)}
                    {road ? ` · via ${road}` : ''}
                    {labels.get(index)?.length ? <span className="dir-route-labels">{labels.get(index)!.join(' · ')}</span> : null}
                    <span className="dir-route-cost">{mode === 'drive' ? (briefing ? driveCostText(item.distanceMetres / 1000, settings.consumption, fuelPrice) : 'Working out the fuel cost…') : 'Free'}</span>
                  </span>
                  <span className="dir-route-tags">
                    {count ? <span className="tag bad">{count} incident{count === 1 ? '' : 's'}</span> : <span className="tag good">No incidents</span>}
                    {mode === 'drive' && cameras ? <span className="tag camera">{cameras} camera{cameras === 1 ? '' : 's'}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {route && route.incidents.length ? (
            <div className="list dir-incidents">
              {route.incidents.slice(0, 4).map((item) => (
                <RouteIncidentRow key={item.incident.id} item={item} />
              ))}
            </div>
          ) : null}
          {route && mode === 'drive' && (route.cameras.length || route.cameraRoads.length) ? (
            <div className="dir-cameras">
              {route.cameras.slice(0, 5).map((item) => (
                <div key={item.camera.id} className="dir-camera">
                  <Icon name="camera" />
                  <span>
                    <strong>{cameraName(item.camera)}</strong>
                    {item.camera.schoolZone ? <span className="tag camera">school zone</span> : null}
                    <span className="faint">
                      {item.camera.road}
                      {item.camera.suburb ? `, ${item.camera.suburb}` : ''} · {shortDistance(item.metresAlongRoute)} along
                    </span>
                  </span>
                </div>
              ))}
              {route.cameras.length > 5 ? <p className="faint dir-note">And {route.cameras.length - 5} more. You will be warned before each one.</p> : null}
              {route.cameraRoads.length ? (
                <p className="faint dir-note">
                  Mobile speed cameras operate on {route.cameraRoads.slice(0, 3).map((road) => road.street).join(', ')}
                  {route.cameraRoads.length > 3 ? ` and ${route.cameraRoads.length - 3} more road${route.cameraRoads.length - 3 === 1 ? '' : 's'}` : ''} (TfNSW list; not a live sighting).
                </p>
              ) : null}
            </div>
          ) : null}
          {settings.suggestFood && (mode === 'drive' ? onTheWay.length || food || briefing : nearDestination.length) ? (
            <div className="dir-food">
              <h3 className="group-title">{mode === 'drive' ? 'Something to eat on the way' : `Something to eat near ${to?.name ?? 'the destination'}`}</h3>
              {(mode === 'drive' ? onTheWay : nearDestination).length ? (
                <ul className="cells">
                  {(mode === 'drive' ? onTheWay : nearDestination).slice(0, 3).map((pick) => (
                    <FoodItem key={pick.place.id} pick={pick} />
                  ))}
                </ul>
              ) : (
                <p className="faint dir-note">{food?.note ?? briefing?.food?.note ?? 'Looking for places to eat on the way…'}</p>
              )}
              <p className="faint dir-note">{food?.attribution ?? 'Places to eat: © OpenStreetMap contributors. No ratings or prices: the best picks are the ones that suit your preferences, are open when you pass, and are closest to the way.'}</p>
            </div>
          ) : null}
          <p className="faint dir-note">
            Times are the router\u2019s estimates without live traffic. Incidents are live from the traffic authority. While you drive, MoveAU checks for a better route every two minutes and warns before each camera on TfNSW\u2019s list. Police
            sightings aren\u2019t available: Waze and Google don\u2019t share theirs. Route: © OpenStreetMap contributors.
          </p>
          {from ? (
            <button type="button" className="btn-outline dir-start" onClick={() => setFrom(null)}>
              Guidance starts from where you are: use your location
            </button>
          ) : (
            <button type="button" className="btn-primary dir-start" onClick={beginNavigation} disabled={!route}>
              <Icon name="directions" /> Start
            </button>
          )}
        </>
      ) : null}
    </div>
  );
}

/** One way to go by public transport (or Park&Ride): times, the services ridden, the fare, and when unfolded every leg. */
function WayRow({ time, departAt, arriveAt, legs, live, price, priceDetail, disruptions, labels, trackwork, open, toggle, kicker }: {
  time: number; departAt: number; arriveAt: number; legs: TransitOption['legs']; live: boolean; price: string; priceDetail: string[]; disruptions: TripMode['disruptions'];
  labels: string[]; trackwork: string; open: boolean; toggle: () => void; kicker?: string;
}) {
  const chips = legChips(legs);
  return (
    <div className={`dir-transit${open ? ' open' : ''}`} role="listitem">
      <button type="button" className="dir-transit-head" aria-expanded={open} onClick={() => { tap(); toggle(); }}>
        <span className="dir-route-time">{duration(time)}</span>
        <span className="dir-transit-info">
          <span>
            {kicker ? <span className="dir-route-labels">{kicker}</span> : null}
            <strong>{clock(departAt)}</strong> → <strong>{clock(arriveAt)}</strong>
            {live ? <span className="tag good">live</span> : null}
            {labels.length ? <span className="dir-route-labels">{labels.join(' · ')}</span> : null}
          </span>
          <span className="legs">
            {chips.map((chip, index) => (
              <span key={index} className={`leg ${chip.mode}`}>{chip.text}</span>
            ))}
          </span>
        </span>
        <span className="dir-route-tags">
          <span className={`tag ${price.startsWith('$') ? 'accent' : 'neutral'}`}>{price}</span>
          {trackwork ? <span className={`tag ${trackwork === 'Trackwork' ? 'bad' : 'good'}`}>{trackwork}</span> : null}
          {disruptions.length ? <span className="tag warn">{disruptions.length} {disruptions.length === 1 ? 'delay' : 'delays'}</span> : null}
        </span>
      </button>
      {open ? (
        <div className="dir-transit-body">
          <ol className="steps">
            {legs.map((leg, index) => (
              <li key={index} className={`step ${leg.mode}`}>
                <span>{leg.label}</span>
                <span className="faint">{duration(leg.durationMinutes)}{leg.state === 'LIVE' ? ' · live' : ''}</span>
              </li>
            ))}
          </ol>
          <div className="costs">
            {priceDetail.map((line) => (
              <p key={line} className="faint">{line}</p>
            ))}
          </div>
          {disruptions.map((item) => (
            <p key={item.id} className="dir-disruption">
              <Icon name="alert" /> {item.title}{item.detail ? <span className="faint"> · {item.detail}</span> : null}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The Transit tab: every public transport journey Transport for NSW offers, Park&Ride, the fares, trackwork, and food near the destination. */
function TransitTab({ briefing, note, transit, parkRide, open, setOpen, card, destination, food }: {
  briefing: TripBriefing | null; note: string | null; transit: TripMode | null; parkRide: TripMode | null;
  open: number | 'park_and_ride' | null; setOpen: (value: number | 'park_and_ride' | null) => void; card: Settings['opalCard']; destination: string; food: FoodPick[];
}) {
  if (!briefing) {
    return note ? <div className="notice calm" role="status">{note}</div> : <div className="empty" aria-busy="true">Asking Transport for NSW for trains, Metro, buses, light rail and ferries…</div>;
  }
  const single = transit && !transit.options ? singleOption(transit) : null;
  const options = transit?.options ?? (single ? [single] : []);
  const labels = optionLabels(options);
  const trackwork = trackworkLabels(options);
  const anyTrackwork = options.some((option) => option.trackwork);
  const priceLines = (items: Array<{ label: string; amountCents: number | null; minCents?: number; explanation: string }>) =>
    items.map((item) => `${item.label}: ${fareText({ fare: { ...item, kind: 'fare', certainty: 'ESTIMATED', optional: false } })}. ${item.explanation}`);
  return (
    <>
      {anyTrackwork ? (
        <div className="notice calm" role="status">
          Trackwork affects some of these journeys: those marked <strong>Trackwork</strong> use replacement buses or run through it. The ones marked <strong>Avoids trackwork</strong> go another way, such as Metro or a bus. You choose.
        </div>
      ) : null}
      {options.length ? (
        <div className="dir-routes" role="list" aria-label="Public transport journeys">
          {options.map((option, index) => (
            <WayRow
              key={`${option.departAt}:${index}`}
              time={option.totalMinutes}
              departAt={option.departAt}
              arriveAt={option.arriveAt}
              legs={option.legs}
              live={option.live}
              price={fareText(option)}
              priceDetail={[`${option.fare.label}: ${fareText(option)}. ${option.fare.explanation}`]}
              disruptions={option.disruptions}
              labels={labels[index] ?? []}
              trackwork={trackwork[index] ?? ''}
              kicker={ridesText(option.modes)}
              open={open === index}
              toggle={() => setOpen(open === index ? null : index)}
            />
          ))}
        </div>
      ) : (
        <div className="notice calm" role="status">{transit?.reason ?? 'Public transport could not be planned for this trip.'}</div>
      )}
      {parkRide?.available && parkRide.journey ? (
        <div className="dir-routes" role="list" aria-label="Park and Ride">
          <WayRow
            time={parkRide.journey.totalMinutes}
            departAt={parkRide.journey.departAt}
            arriveAt={parkRide.journey.arriveAt}
            legs={parkRide.journey.legs}
            live={false}
            price={wayCostText(parkRide)}
            priceDetail={priceLines(parkRide.journey.cost.items)}
            disruptions={parkRide.disruptions}
            labels={[]}
            trackwork=""
            kicker={`Park&Ride: ${parkRide.parkAndRide?.name.replace(/^Park&Ride – /, '') ?? 'car park'}${parkRide.parkAndRide?.availableSpaces !== null && parkRide.parkAndRide?.availableSpaces !== undefined ? ` · ~${parkRide.parkAndRide.availableSpaces} spaces` : ' · spaces unknown'}`}
            open={open === 'park_and_ride'}
            toggle={() => setOpen(open === 'park_and_ride' ? null : 'park_and_ride')}
          />
        </div>
      ) : parkRide ? (
        <p className="faint dir-note">Park&Ride: {parkRide.reason}</p>
      ) : null}
      {food.length ? (
        <div className="dir-food">
          <h3 className="group-title">Something to eat near {destination}</h3>
          <ul className="cells">
            {food.slice(0, 3).map((pick) => (
              <FoodItem key={pick.place.id} pick={pick} />
            ))}
          </ul>
          <p className="faint dir-note">Places to eat: © OpenStreetMap contributors. No ratings or prices: the picks suit your preferences, are open when you arrive, and are a short walk away.</p>
        </div>
      ) : null}
      <p className="faint dir-note">
        Fares are for your {OPAL_CARD_LABELS[card]} Opal card, worked out from Transport for NSW\u2019s published fares (change the card in Profile). Times are from the Transport for NSW Trip Planner, real-time where a service is tracked. MoveAU is not a ticket: tap on with your Opal or contactless card. Turn-by-turn guidance is for driving, walking and cycling.
      </p>
    </>
  );
}

/** An incident on the chosen route: the headline, and when tapped, what the traffic authority said about it. */
function RouteIncidentRow({ item }: { item: RouteIncident }) {
  const [open, setOpen] = useState(false);
  const { incident } = item;
  const now = Date.now();
  return (
    <div className={`row alert-row${open ? ' open' : ''}`}>
      <button
        type="button"
        className="row-open"
        aria-expanded={open}
        onClick={() => {
          tap();
          setOpen((value) => !value);
        }}
      >
        <span className={`tag ${incident.isClosure ? 'bad' : 'neutral'}`}>{incident.isClosure ? 'closure' : incident.category.replace('_', ' ')}</span>
        <div className="row-main">
          <div className="row-title">{incident.title}</div>
          <div className="faint">
            {shortDistance(item.metresAlongRoute)} along the route · updated {age(incident.lastUpdatedAt, now)}
          </div>
        </div>
        <span className={`chev${open ? ' up' : ''}`} aria-hidden="true"><Icon name="chevron" /></span>
      </button>
      {open ? (
        <div className="alert-details">
          {incident.description ? <p>{incident.description}</p> : <p className="faint">The traffic authority gave no more detail than the headline.</p>}
          <dl className="facts">
            {incident.roads.length ? (<><dt>Road</dt><dd>{incident.roads.join(', ')}{incident.direction ? ` (${incident.direction})` : ''}</dd></>) : null}
            <dt>Severity</dt>
            <dd>{incident.severity === 'unknown' ? 'Not given' : incident.severity}</dd>
            <dt>Closed</dt>
            <dd>{incident.isClosure ? 'Yes' : 'No closure reported'}</dd>
            {incident.startedAt ? (<><dt>Started</dt><dd>{dayTime(incident.startedAt)}</dd></>) : null}
            <dt>Clears</dt>
            <dd>{incident.expectedClearanceAt ? `Expected ${dayTime(incident.expectedClearanceAt)}` : 'Not given by the source'}</dd>
          </dl>
          <p className="faint">Source: {incident.sources.map((source) => source.providerName).join(', ') || 'traffic authority'}</p>
        </div>
      ) : null}
    </div>
  );
}
