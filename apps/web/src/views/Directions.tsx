import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { OpeningNotice } from './OpeningNotice';
import { LngLatBounds, Marker, type ExpressionSpecification, type GeoJSONSource, type Map as MapLibreMap, type MapLayerMouseEvent } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { trafficFeatures } from '../routeTraffic';
import { arrowPath, laneWords, lanesLabel, LANES_FROM_METRES } from '../lanes';
import { api, ApiRequestError, type FoodPick, type FoodSuggestions, type Place, type Route, type RouteCamera, type RouteIncident, type RouteLane, type RoutePreference, type RouteToll, type TollChoice, type TravelMode, type TripBriefing } from '../api';
import { Icon, PlaceIcon } from '../components';
import { recordProblem } from '../diagnostics';
import { onRefresh, trackRefresh } from '../refresh';
import { age, dayTime, duration } from '../format';
import { FoodItem } from '../TripView';
import { FOOD_OFFER_MS, foodToOffer, placeOfPick } from '../foodOffer';
import { clock } from '../format';
import { rememberTrip } from '../recentTrips';
import { alongRoute, driveCostText, thinPath } from '../ways';
import { retryLocation, setGuiding, startLocation, useLocation } from '../location';
import { getSimulator, playSimulator, simulatorRoute, testClosure, useSimulator } from '../simulator';
import { addFix, finishRecording, logTrip, startRecording, tollCentsOf, type TripRecorder } from '../tripLog';
import { driverStint, stepStint, stintLength } from '../fatigue';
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
  bearing,
  canRecheck,
  closuresAhead, closuresOn,
  cumulative,
  incidentsAhead,
  keepMovingWords,
  keepsMoving,
  kmhOf,
  offerWords,
  overLimit,
  overLimitWords,
  recheckDelay,
  sameCourse,
  shortDistance,
  snapToLine,
  speedLimitAt,
  spokenDistance,
  track,
  travelledLine,
  turnSymbol,
  updateLive,
  worthOffering,
  type Announcer,
  type Progress,
  type Tracker,
} from '../nav';
import { navCourse } from '../carBody';
import { onBack, tap } from '../native';
import { farWords, instantPlaces, matchScore, placeKind, placesCredit, rankPlaces, ratingLine, ratingWord, SEARCH_DEBOUNCE_MS, searchPlaces } from '../places';
import { foodToSend, opalCardToSend, type Settings } from '../settings';
import { useSpeech } from '../voice';
import { bestStopAlong, dragTarget, insertByRoute, MAX_STOPS, movePoint, pointAlong, spokenQuery, stopLetter, stopsReached } from '../stops';
import { useCommands, type Command, type CommandResult } from '../commands';
import { requestTrip } from '../mapFocus';
import { cellKey, cellsAlong, nextSign, setGuidedSigns, SIGN_NAMES, signImageUrl, signsInCell, signsOnRoute, signsStillAhead, signWarnDistance, type RoadSign, type SignOnRoute } from '../roadSigns';

type Stage = 'search' | 'preview' | 'navigate';

const MODE_KEY = 'moveau.travelMode.v1';
const TOLLS_KEY = 'moveau.tolls.v1';
const TOLL_CHOICES: Array<{ id: TollChoice; label: string; hint: string }> = [
  { id: 'allow', label: 'Tolls', hint: 'Toll roads when they are quicker, with the toll shown' },
  { id: 'avoid', label: 'No tolls', hint: 'Keep off toll roads' },
];
/** How long a camera card and a route offer stay on screen. */
const CAMERA_CARD_MS = 8_000;
const OFFER_MS = 30_000;
/** What the traveller hears when a spoken command asks the map for another way to go. */
const TRIPS_TAB = 'Public transport, Park&Ride, walking and cycling are on the Plan trip tab. Opening it.';
/** How long a food card stays while driving, and how far ahead a place is announced. */
const FOOD_CARD_MS = 12_000;
const FOOD_AHEAD_M = 3_000;
const SOURCE = 'moveau-route';
const TRAFFIC_SOURCE = 'moveau-route-traffic';
const DONE_SOURCE = 'moveau-route-done';
const LAYERS = ['route-alt', 'route-casing', 'route-main', 'route-traffic', 'route-done'];
const NO_LINE: FeatureCollection = { type: 'FeatureCollection', features: [] };
/** Greys the part of the route already driven. */
function drawTravelled(map: MapLibreMap, line: Array<[number, number]>): void {
  try {
    (map.getSource(DONE_SOURCE) as GeoJSONSource | undefined)?.setData(line.length > 1 ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] } : NO_LINE);
  } catch {
    // The style is being replaced; the next position draws it.
  }
}
/** How close an incident must be to the line to count as on the route. */
const NEAR_ROUTE = { drive: 150, walk: 60, cycle: 60 } as const;

/** Quick kinds of stop, as in other maps apps' "add stop" screen. */
const STOP_KINDS = [
  { label: 'Petrol', query: 'petrol station', icon: 'fuel' },
  { label: 'Restaurants', query: 'restaurant', icon: 'food' },
  { label: 'Coffee', query: 'coffee', icon: 'food' },
  { label: 'Supermarket', query: 'supermarket', icon: 'saved' },
  { label: 'EV charging', query: 'EV charging station', icon: 'update' },
] as const;

const minutes = (seconds: number) => duration(Math.max(1, Math.round(seconds / 60)));

function readTolls(): TollChoice {
  try {
    return localStorage.getItem(TOLLS_KEY) === 'avoid' ? 'avoid' : 'allow';
  } catch {
    return 'allow';
  }
}

/** "Tolls ~$12.50" (Google's estimate), "Toll-free", "Has tolls", or nothing when the tolls are not known. */
export function tollText(toll: RouteToll | undefined): string | null {
  if (!toll) return null;
  if (toll.kind === 'none') return 'Toll-free';
  if (toll.kind === 'tolled') return 'Has tolls';
  return toll.aud === 0 ? 'Toll-free' : `Tolls ~$${toll.aud.toFixed(2)}`;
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
  routes.forEach((item, index) => {
    if (item.backStreets) add(index, 'Avoids the traffic');
  });
  return labels;
}

/** The map's Directions are for driving; other ways to go live on the Trips tab. A travel mode saved by an earlier version is forgotten. */
function readMode(): TravelMode {
  try {
    localStorage.removeItem(MODE_KEY);
  } catch {
    // Nothing saved.
  }
  return 'drive';
}

/** The way the car is moving, for a route that starts that way: only when it is moving (over about 10 km/h). */
function movingHeading(fix: { heading: number | null; speed: number | null } | null): { heading: number } | Record<string, never> {
  if (!fix || fix.heading === null || !Number.isFinite(fix.heading) || fix.speed === null || fix.speed < 3) return {};
  return { heading: Math.round(((fix.heading % 360) + 360) % 360) % 360 };
}

/** "Traffic adds 7 min": shown only when live traffic adds two minutes or more. */
export function trafficText(route: Pick<Route, 'trafficDelaySeconds'>): string | null {
  const delay = route.trafficDelaySeconds;
  if (delay === undefined || delay < 120) return null;
  return `Traffic adds ${Math.round(delay / 60)} min`;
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
  const traffic: FeatureCollection = { type: 'FeatureCollection', features: trafficFeatures(routes[selected]) };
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
    (map.getSource(TRAFFIC_SOURCE) as GeoJSONSource | undefined)?.setData(traffic);
    // A new or changed route starts where the traveller is: nothing of it is behind them yet.
    (map.getSource(DONE_SOURCE) as GeoJSONSource | undefined)?.setData(NO_LINE);
    return;
  }
  map.addSource(SOURCE, { type: 'geojson', data });
  map.addSource(TRAFFIC_SOURCE, { type: 'geojson', data: traffic });
  map.addSource(DONE_SOURCE, { type: 'geojson', data: NO_LINE });
  const beforeLabels = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
  const width = (base: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 8, base * 0.5, 14, base, 18, base * 1.5];
  map.addLayer({ id: 'route-alt', type: 'line', source: SOURCE, filter: ['!', ['get', 'selected']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#7f95b5', 'line-width': width(6), 'line-opacity': 0.85 } }, beforeLabels);
  map.addLayer({ id: 'route-casing', type: 'line', source: SOURCE, filter: ['get', 'selected'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0b3d91', 'line-width': width(10) } }, beforeLabels);
  map.addLayer({ id: 'route-main', type: 'line', source: SOURCE, filter: ['get', 'selected'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2f7cf6', 'line-width': width(6.5) } }, beforeLabels);
  // Slow stretches of the chosen route, on top of it: amber when slow, orange when slower, red when barely moving.
  map.addLayer({ id: 'route-traffic', type: 'line', source: TRAFFIC_SOURCE, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'colour'], 'line-width': width(6.5) } }, beforeLabels);
  // The part already driven, greyed over everything else of the route.
  map.addLayer({ id: 'route-done', type: 'line', source: DONE_SOURCE, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#9aa3b2', 'line-width': width(10) } }, beforeLabels);
}

function clearRoutes(map: MapLibreMap): void {
  try {
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    if (map.getSource(TRAFFIC_SOURCE)) map.removeSource(TRAFFIC_SOURCE);
    if (map.getSource(DONE_SOURCE)) map.removeSource(DONE_SOURCE);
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

/** The lanes arriving at the next manoeuvre, left to right: the ones to use are bright, with the arrow to follow picked out. */
function LaneStrip({ lanes }: { lanes: RouteLane[] }) {
  const words = laneWords(lanes);
  return (
    <div className="nav-lanes" role="img" aria-label={lanesLabel(lanes)}>
      <div className="nav-lanes-row" aria-hidden="true">
        {lanes.map((lane, index) => (
          <span key={index} className={`nav-lane ${lane.use}`}>
            <svg viewBox="0 0 24 28">
              {(lane.arrows.length ? lane.arrows : (['through'] as const)).map((arrow) => (
                <path key={arrow} d={arrowPath(arrow)} className={lane.use !== 'no' && (lane.go === arrow || !lane.arrows.length) ? 'go' : 'other'} />
              ))}
            </svg>
          </span>
        ))}
      </div>
      {words ? <span className="nav-lanes-words" aria-hidden="true">{words}</span> : null}
    </div>
  );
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
  const [editing, setEditing] = useState<'to' | 'from' | 'stop'>('to');
  /** A stop or the destination being dragged to another place in the trip. */
  const [drag, setDrag] = useState<{ index: number; over: number; dy: number; startY: number; row: number } | null>(null);
  /** Stops on the way, in order, not yet reached. */
  const [stops, setStops] = useState<Place[]>([]);
  const stopsRef = useRef(stops);
  stopsRef.current = stops;
  const stopKey = stops.map((stop) => `${stop.location.lng},${stop.location.lat}`).join(';');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [mode] = useState<TravelMode>(readMode);
  // Fastest first, as Google Maps does. The Fastest/Shortest buttons were removed; a spoken "shortest route" still works for the trip.
  const [preference, setPreference] = useState<RoutePreference>('fastest');
  const [tolls, setTolls] = useState<TollChoice>(readTolls);
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [loading, setLoading] = useState(false);
  const [routeNote, setRouteNote] = useState<string | null>(null);
  // Routes belong to the trip they were asked for: when the start, destination, stops or choices change outside guidance,
  // the old ones go before anything is drawn, so a card (or an automatic start) can never lead to the previous place.
  const planKey = `${from ? `${from.location.lng},${from.location.lat}` : 'here'}>${to ? `${to.location.lng},${to.location.lat}` : ''}|${stopKey}|${mode}|${preference}|${tolls}`;
  const [plannedFor, setPlannedFor] = useState(planKey);
  if (stage !== 'navigate' && plannedFor !== planKey) {
    setPlannedFor(planKey);
    setRoutes(null);
    setSelected(0);
    setRouteNote(null);
  }
  const [progress, setProgress] = useState<Progress | null>(null);
  const [liveIncidents, setLiveIncidents] = useState<RouteIncident[]>([]);
  const [arrived, setArrived] = useState(false);
  /** The trip being made under guidance, for the trip log on this phone (no places, no positions kept). */
  const tripRecorder = useRef<TripRecorder | null>(null);
  /** "Time for a break", shown for a while when 2 hours at the wheel are up. */
  const [breakCard, setBreakCard] = useState<{ words: string; at: number } | null>(null);
  /** The fuel price shown for this trip, cents a litre, read when guidance starts. */
  const fuelPriceRef = useRef<number | null>(null);
  /** Ends the recording: logged when long enough, dropped otherwise. */
  const finishTrip = useCallback((reached: boolean) => {
    const recorder = tripRecorder.current;
    tripRecorder.current = null;
    if (!recorder || getSimulator().on) return;
    const trip = finishRecording(recorder, reached);
    if (trip) logTrip(trip);
  }, []);
  const [voiceOn, setVoiceOn] = useState(settings.navVoice);
  const [paused, setPaused] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  /** Who gave the route: Google, or the OpenStreetMap router when Google is off or down. Shown in the route sheet. */
  const [routeCredit, setRouteCredit] = useState<string | null>(null);
  /** The camera being warned about, shown for a few seconds. */
  const [cameraCard, setCameraCard] = useState<{ item: RouteCamera; at: number } | null>(null);
  /** A better route found while driving, waiting for the driver's choice. */
  const [offer, setOffer] = useState<{ route: Route; saving: number; avoidsClosure: boolean; keepMoving?: number; at: number } | null>(null);
  /** Every way to make this trip with its cost, from the trip briefing; null while it loads or when it failed. */
  const [briefing, setBriefing] = useState<TripBriefing | null>(null);
  const briefingKey = useRef<string | null>(null);
  /** The last trip a briefing was asked for, so a Refresh of it keeps the old figures showing meanwhile. */
  const briefingRefresh = useRef<string | null>(null);
  /** Counts Refresh taps, so the route and the trip briefing load again; the next route request skips the server's one-minute reuse. */
  const [refreshed, setRefreshed] = useState(0);
  const freshRoute = useRef(false);
  /** While driving, Refresh reads incidents ahead and looks for a better route at once. */
  const readIncidentsNow = useRef<(() => Promise<void>) | null>(null);
  const recheckNow = useRef<(() => Promise<void>) | null>(null);
  /** Places to eat along the chosen driving route. */
  const [food, setFood] = useState<FoodSuggestions | null>(null);
  const foodKey = useRef<string | null>(null);
  /** The place to eat coming up while driving, shown for a few seconds. */
  const [foodCard, setFoodCard] = useState<{ pick: FoodPick; metresAlong: number } | null>(null);
  /** A place to eat matching the Profile's cuisines, offered once per destination as soon as the driving route is ready. */
  const [foodOffer, setFoodOffer] = useState<FoodPick | null>(null);
  const foodOffered = useRef<string | null>(null);
  /** Which public transport journey is unfolded. */
  const speech = useSpeech(settings.voice);
  const voiceRef = useRef(voiceOn);
  voiceRef.current = voiceOn;
  // Guidance lines wait for the one being read to finish, so no turn is cut off by the next.
  const say = useCallback(
    (text: string | null) => {
      if (text && voiceRef.current) speech.queue(text);
    },
    [speech.queue],
  );
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const nav = useRef<{ tracker: Tracker; announcer: Announcer; lastReroute: number; heard: Set<string>; warned: Set<string>; along: number[]; cameras: RouteCamera[]; cameraRoads: Route['cameraRoads']; checking: boolean; food: Array<{ pick: FoodPick; metresAlong: number }>; fed: Set<string>; legStops: Place[]; reached: number; over: boolean; overSaidAt: number } | null>(null);
  const stopMarkers = useRef<Marker[]>([]);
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
  // A test closure placed from the drive simulator joins the live incidents while it is on this route.
  const sim = useSimulator();
  const simIncident = useMemo(() => {
    if (!sim.on || !sim.closure || stage !== 'navigate' || !route) return null;
    const item = testClosure(sim.closure, route);
    return item.metresFromRoute <= 150 ? item : null;
  }, [sim.on, sim.closure, stage, route]);
  const incidentsNow = useMemo(() => (simIncident ? [...liveIncidents, simIncident].sort((a, b) => a.metresAlongRoute - b.metresAlongRoute) : liveIncidents), [liveIncidents, simIncident]);
  const liveIncidentsRef = useRef(incidentsNow);
  liveIncidentsRef.current = incidentsNow;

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
    // Until they come, only the earlier results that still fit what is typed stay on screen: "Ko" found Kogarah, "Koala" must not.
    const instant = instantPlaces(q, fix);
    setResults((current) => {
      const kept = (current ?? []).filter((place) => matchScore(place, q) > 0);
      return instant.length ? instant : kept.length ? kept : null;
    });
    setSearchNote(null);
    const timer = setTimeout(() => {
      searchPlaces(q, fix)
        .then((found) => {
          if (cancelled) return;
          // Driving: the business or place typed comes first, then stations, then suburbs.
          setResults(rankPlaces(found, q, fix, mode === 'drive' ? 'drive' : 'transit'));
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
    // The position ranks results: the search runs again once the phone first says where it is, not on every fix after.
  }, [query, fix !== null]);

  // Safari's own clear button in a search field fires "search", not a change React sees: the results must go too.
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const onSearch = () => setQuery(field.value);
    field.addEventListener('search', onSearch);
    return () => field.removeEventListener('search', onSearch);
  }, [stage]);

  // Searching starts the phone's location if it is not already being followed, so the nearest places rank first.
  useEffect(() => {
    if (stage === 'search') void startLocation();
  }, [stage]);

  /** Counts Enter presses: an answer counts only while nothing was typed, tapped or left since. */
  const submitAsk = useRef(0);
  useEffect(
    () => () => {
      submitAsk.current += 1;
    },
    [query, editing, stage],
  );

  const choose = (place: Place) => {
    submitAsk.current += 1;
    tap();
    if (editing === 'from') setFrom(place);
    else if (editing === 'stop') {
      setStops((current) => [...current, place].slice(0, MAX_STOPS));
      setEditing('to');
    } else setTo(place);
    setQuery('');
    setResults(null);
    setStage('preview');
  };

  // ── Routes ────────────────────────────────────────────────────────────
  const start = from?.location ?? (fix ? { lng: fix.lng, lat: fix.lat } : null);
  const haveStart = start !== null;
  const [retry, setRetry] = useState(0);
  /** Counts route requests: only the latest answer is used, and only while the routes are being chosen. */
  const routeAsk = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadRoutes = useCallback(
    async (begin: { lng: number; lat: number }, end: Place, travel: TravelMode, via: Place[] = []) => {
      routeAsk.current += 1;
      const ticket = routeAsk.current;
      const outOfDate = () => ticket !== routeAsk.current || stageRef.current !== 'preview';
      setLoading(true);
      setRouteNote(null);
      origin.current = begin;
      try {
        const ask = { from: begin, to: end.location, ...(via.length ? { via: via.map((stop) => stop.location) } : {}), mode: travel, alternatives: true, preference: travel === 'drive' ? preference : 'fastest', ...(travel === 'drive' ? { tolls } : {}), purpose: 'plan' as const };
        const fresh = freshRoute.current;
        freshRoute.current = false;
        let answer = await trackRefresh(api.directions(fresh ? { ...ask, fresh } : ask));
        if (outOfDate()) return;
        // A driving route through a reported road closure is asked for again, keeping away from the closure; the
        // clear routes come first, and the route through the closure stays listed last in case nothing else works.
        const closed = travel === 'drive' ? closuresOn(answer.data.routes[0]?.incidents ?? []) : [];
        if (closed.length) {
          try {
            const around = await trackRefresh(api.directions({ ...ask, avoid: closed, ...(fresh ? { fresh } : {}) }));
            const clear = around.data.routes.filter((route) => !closuresOn(route.incidents).length);
            if (clear.length) answer = { ...around, data: { routes: [...clear, ...answer.data.routes.filter((route) => closuresOn(route.incidents).length)].slice(0, 3) } };
          } catch {
            // The first answer stands; its closure is shown on the card and spoken on the way.
          }
        }
        if (outOfDate()) return;
        setRoutes(answer.data.routes);
        setRouteCredit(answer.meta.notices.find((notice) => notice.startsWith('Route and directions')) ?? null);
        // A Refresh keeps the route the traveller picked, when there still is one.
        setSelected((current) => (fresh && current < answer.data.routes.length ? current : 0));
        // Remembered on this device only, for the History tab.
        rememberTrip({ from: { name: from?.name ?? 'My location', location: from ? from.location : null }, to: { name: end.name, location: end.location }, at: Date.now(), kind: travel === 'drive' ? 'drive' : 'transit' });
      } catch (error) {
        if (outOfDate()) return;
        setRoutes(null);
        const status = error instanceof ApiRequestError ? error.status : -1;
        setRouteNote(
          status === 422 || status === 503
            ? (error as Error).message
            : status === 0
              ? 'Connecting to MoveAU. The server may take up to a minute to wake up; trying again…'
              : "Directions aren't available just now. Trying again…",
        );
        if (status !== 422) {
          if (status !== 0 && status !== 503) recordProblem('directions', (error as Error).message, { report: true });
          // Google refusing is a setting on the key: asked again once a minute, not every 20 seconds.
          retryTimer.current = setTimeout(() => setRetry((value) => value + 1), status === 0 ? 8_000 : status === 503 ? 60_000 : 20_000);
        }
      } finally {
        if (ticket === routeAsk.current) setLoading(false);
      }
    },
    [preference, tolls],
  );
  useEffect(() => {
    if (stage !== 'preview' || !to || !haveStart) return;
    void loadRoutes(start!, to, mode, stopsRef.current);
    return () => {
      routeAsk.current += 1;
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = null;
    };
    // A new position does not reload the preview; the route starts where the traveller was when it was asked for. Refresh does.
  }, [stage, to, from, mode, haveStart, retry, loadRoutes, stopKey, refreshed]);

  // Refresh (top bar): the preview's routes, traffic times and every way to go load again, from where the traveller is now;
  // while driving, incidents ahead are read and a better route looked for at once.
  const stageRef = useRef(stage);
  stageRef.current = stage;
  useEffect(
    () =>
      onRefresh(() => {
        if (stageRef.current === 'preview') {
          freshRoute.current = true;
          briefingKey.current = null;
          setRefreshed((value) => value + 1);
        } else if (stageRef.current === 'navigate') {
          void trackRefresh(Promise.allSettled([readIncidentsNow.current?.(), recheckNow.current?.()]));
        }
      }),
    [],
  );

  useEffect(() => {
    try {
      localStorage.setItem(TOLLS_KEY, tolls);
    } catch {
      // Remembered for this visit only.
    }
  }, [tolls]);

  // ── Every way to go, with its cost ────────────────────────────────────
  const startRef = useRef(start);
  // The fuel price for the cost on each route card, read straight from the stations near the start (quick), so the cards
  // do not wait for the whole trip briefing. Undefined while asking; null when no price is known.
  const [quickFuel, setQuickFuel] = useState<number | null | undefined>(undefined);
  const quickFuelKey = start ? `${start.lng.toFixed(2)},${start.lat.toFixed(2)}|${settings.fuelType}` : null;
  useEffect(() => {
    // Only the route cards use it: not asked while searching or driving.
    if (stage !== 'preview' || !quickFuelKey || !start) return;
    let cancelled = false;
    setQuickFuel(undefined);
    api
      .cheapest(start.lng, start.lat, settings.fuelType, settings.litres, settings.consumption, 5_000)
      .then((answer) => {
        if (!cancelled) setQuickFuel(answer.data.stations[0]?.centsPerLitre ?? null);
      })
      .catch(() => {
        if (!cancelled) setQuickFuel(null);
      });
    return () => {
      cancelled = true;
    };
    // Asked again only when the start moves about a kilometre or the fuel type changes.
  }, [stage, quickFuelKey]);
  startRef.current = start;
  useEffect(() => {
    const begin = startRef.current;
    if (stage !== 'preview' || !to || !begin) return;
    // One briefing per trip: a new position does not ask again, a new start or destination does.
    const key = `${from ? `${from.location.lng},${from.location.lat}` : 'here'}>${to.location.lng},${to.location.lat}|${settings.opalCard}`;
    if (briefingKey.current === key) return;
    // A Refresh of the same trip keeps the old figures on screen until the new ones arrive.
    const again = briefingRefresh.current === key;
    briefingKey.current = key;
    briefingRefresh.current = key;
    if (!again) setBriefing(null);
    let cancelled = false;
    let answered = false;
    const preferences = foodToSend(settings);
    trackRefresh(api
      .planTrip({
        from: { name: from?.name ?? 'Your location', location: begin },
        to: { name: to.name, location: to.location },
        vehicle: { fuelType: settings.fuelType, litres: settings.litres, consumption: settings.consumption },
        ...(preferences ? { food: preferences } : {}),
        suggestFood: settings.suggestFood,
        ...opalCardToSend(settings),
      }))
      .then((answer) => {
        if (cancelled) return;
        answered = true;
        setBriefing(answer.data);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        briefingKey.current = null;
        const status = error instanceof ApiRequestError ? error.status : -1;
        if (status > 0 && status !== 400) recordProblem('ways', (error as Error).message, { report: true });
      });
    return () => {
      cancelled = true;
      // Left before the answer: asked again on coming back.
      if (!answered && briefingKey.current === key) briefingKey.current = null;
    };
  }, [stage, to, from, haveStart, settings, refreshed]);

  // Food along the chosen driving route (the briefing's picks follow the straight line; these follow the road).
  useEffect(() => {
    if (stage !== 'preview' || mode !== 'drive' || !route || !to || !settings.suggestFood) return;
    const key = `${route.geometry.length}:${route.distanceMetres}:${route.geometry[0]?.join(',')}>${to.location.lng},${to.location.lat}`;
    if (foodKey.current === key) return;
    foodKey.current = key;
    setFood(null);
    let cancelled = false;
    let answered = false;
    const preferences = foodToSend(settings);
    api
      .foodSuggest({ along: thinPath(route.geometry), minutes: Math.max(1, Math.round(route.durationSeconds / 60)), ...(preferences ? { food: preferences } : {}) })
      .then((answer) => {
        if (cancelled) return;
        answered = true;
        setFood(answer.data);
      })
      .catch(() => {
        if (!cancelled) foodKey.current = null;
      });
    return () => {
      cancelled = true;
      if (!answered && foodKey.current === key) foodKey.current = null;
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

  // Stops on the map, lettered A, B… in the order they are made.
  useEffect(() => {
    stopMarkers.current.forEach((marker) => marker.remove());
    stopMarkers.current = [];
    if (!map) return;
    stops.forEach((stop, index) => {
      const element = document.createElement('div');
      element.className = 'stop-pin';
      element.textContent = stopLetter(index);
      element.setAttribute('role', 'img');
      element.setAttribute('aria-label', `Stop ${stopLetter(index)}: ${stop.name}`);
      stopMarkers.current.push(new Marker({ element }).setLngLat([stop.location.lng, stop.location.lat]).addTo(map));
    });
  }, [map, stopKey]);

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
      stopMarkers.current.forEach((marker) => marker.remove());
      if (map) {
        clearRoutes(map);
        map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, pitch: 0, bearing: 0, duration: 400 });
      }
    },
    [map],
  );

  // ── Navigation ────────────────────────────────────────────────────────
  /** Guidance starts on the route given (the card tapped), or the one shown. */
  const beginNavigation = (chosen: Route | null = route) => {
    if (!chosen) return;
    const route = chosen;
    // A route answer still on its way must not replace the route being followed.
    routeAsk.current += 1;
    tap();
    const along = cumulative(route.geometry);
    const picks = route.mode === 'drive' ? (food?.onTheWay ?? briefing?.food?.onTheWay ?? []) : [];
    const foodAlong = picks
      .map((pick) => ({ pick, ...alongRoute(pick.place.location, route.geometry, along) }))
      .filter((item) => item.metresOff <= 600)
      .sort((a, b) => a.metresAlong - b.metresAlong);
    nav.current = { tracker: track(route), announcer: announcer(), lastReroute: 0, heard: new Set(), warned: new Set(), along, cameras: route.cameras, cameraRoads: route.cameraRoads, checking: false, food: foodAlong, fed: new Set(), legStops: [...stopsRef.current], reached: 0, over: false, overSaidAt: 0 };
    setLiveIncidents(route.incidents);
    setCameraCard(null);
    setFoodCard(null);
    setOffer(null);
    setArrived(false);
    setPaused(false);
    // A practice drive on the simulator is not a trip.
    tripRecorder.current = getSimulator().on
      ? null
      : startRecording({
          mode: route.mode,
          plannedSeconds: route.durationSeconds,
          trafficDelaySeconds: route.trafficDelaySeconds ?? null,
          centsPerLitre: settings.vehicleKind === 'electric' ? null : fuelPriceRef.current,
          litresPer100km: settings.vehicleKind === 'electric' ? null : settings.consumption,
          tollCents: route.mode === 'drive' ? tollCentsOf(route.toll) : null,
        });
    if (fixRef.current && tripRecorder.current) addFix(tripRecorder.current, fixRef.current);
    setRoutes([route]);
    setSelected(0);
    setStage('navigate');
    setGuiding(true);
    navCourse.driving = route.mode === 'drive';
    navCourse.bearing = route.geometry.length > 1 ? bearing(route.geometry[0]!, route.geometry[1]!) : null;
    onNavigating(true);
    const first = route.steps[0];
    say(first ? (first.spokenBefore ?? first.instruction) : null);
  };

  const endNavigation = useCallback(() => {
    finishTrip(false);
    speech.cancel();
    nav.current = null;
    setProgress(null);
    setCameraCard(null);
    setOffer(null);
    setStage('preview');
    setGuiding(false);
    navCourse.driving = false;
    navCourse.bearing = null;
    if (map) drawTravelled(map, []);
    onNavigating(false);
    if (map) map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, pitch: 0, bearing: 0, duration: 500 });
  }, [map, onNavigating, speech.cancel, finishTrip]);

  // Leaving the map while navigating ends the guidance cleanly.
  useEffect(() => () => {
    setGuiding(false);
    navCourse.driving = false;
    navCourse.bearing = null;
    onNavigating(false);
  }, [onNavigating]);
  // Leaving mid-trip still logs what was travelled.
  useEffect(() => () => finishTrip(false), [finishTrip]);

  const reroute = useCallback(
    async (here: { lng: number; lat: number }, words = 'Rerouting.') => {
      if (!to || !nav.current) return;
      const trip = routeAsk.current;
      nav.current.lastReroute = Date.now();
      setRerouting(true);
      say(words);
      try {
        const travel = routeRef.current?.mode ?? 'drive';
        const via = stopsRef.current.map((stop) => stop.location);
        // Road closures reported ahead are kept away from, as on the first plan.
        const along = nav.current.along[nav.current.tracker.segment] ?? 0;
        const avoid = travel === 'drive' ? closuresAhead(liveIncidentsRef.current, along) : [];
        const answer = await api.directions({ from: here, to: to.location, ...(via.length ? { via } : {}), mode: travel, alternatives: false, preference: travel === 'drive' ? preference : 'fastest', ...(travel === 'drive' ? { tolls, ...movingHeading(fixRef.current) } : {}), ...(avoid.length ? { avoid } : {}), purpose: 'reroute' });
        const next = answer.data.routes[0];
        // An answer for a trip that has ended is not followed on the next one.
        if (!next || !nav.current || trip !== routeAsk.current) return;
        follow(next);
      } catch (error) {
        if (!(error instanceof ApiRequestError && error.status === 0)) recordProblem('reroute', (error as Error).message, { report: true });
      } finally {
        setRerouting(false);
      }
    },
    [to, preference, tolls, say],
  );

  /** Guidance continues on a new route (after a reroute, or when the driver takes a better route). Cameras already warned about stay warned. */
  const follow = (next: Route) => {
    if (!nav.current) return;
    const along = cumulative(next.geometry);
    nav.current = {
      ...nav.current, tracker: track(next), announcer: announcer(), along, cameras: next.cameras, cameraRoads: next.cameraRoads, legStops: [...stopsRef.current], reached: 0,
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
  const fuelPrice = briefing?.fuel?.centsPerLitre ?? quickFuel ?? null;
  fuelPriceRef.current = fuelPrice;
  const onTheWay = food?.onTheWay ?? briefing?.food?.onTheWay ?? [];
  /** Guidance starts by itself once routes have loaded, after "take me to…" or "switch to walking" while on the way. */
  const autoStart = useRef(false);
  const beginRef = useRef(beginNavigation);
  beginRef.current = beginNavigation;
  useEffect(() => {
    if (!autoStart.current || stage !== 'preview' || !routes?.length) return;
    autoStart.current = false;
    beginRef.current();
  }, [routes, stage, mode]);
  /**
   * "Find me an Indian restaurant on the way": searches near the road ahead, picks the match closest to the
   * route that the driver has not passed, and adds it as a stop. While driving the route changes at once.
   * With no destination yet, the nearest match becomes the destination.
   */
  const addAlong = useCallback(
    async (query: string): Promise<string> => {
      const words = spokenQuery(query);
      const current = routeRef.current;
      // The routes are still loading: a stop asked for now must not become the destination.
      if (to && !current) return 'Still finding the route. Ask me again in a moment.';
      if (!to || !current) {
        const found = await searchPlaces(query, fixRef.current);
        const place = rankPlaces(found, query, fixRef.current, mode === 'drive' ? 'drive' : 'transit')[0];
        if (!place) return `I couldn't find ${words} near you.`;
        setTo(place);
        setStage('preview');
        return `Directions to ${place.name}${place.address ? `, ${place.address}` : ''}.`;
      }
      if (stopsRef.current.length >= MAX_STOPS) return `This trip already has ${MAX_STOPS} stops. Remove one first.`;
      const driving = stage === 'navigate';
      const here = driving ? (progressRef.current?.snap.metresAlong ?? 0) : 0;
      // Asked near two points ahead, so a long drive finds places further on as well as close by.
      const probes = [pointAlong(current.geometry, here + 3_000), pointAlong(current.geometry, here + 15_000)].filter((point): point is { lng: number; lat: number } => point !== null);
      const answers = await Promise.all(probes.map((probe) => searchPlaces(query, probe).catch(() => [] as Place[])));
      const seen = new Set<string>();
      const candidates = answers.flat().filter((place) => {
        const key = `${place.name}|${place.location.lng.toFixed(4)},${place.location.lat.toFixed(4)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const best = bestStopAlong(candidates, current.geometry, here);
      if (!best) return `I couldn't find ${words} near your route.`;
      if (stopsRef.current.some((stop) => stop.name === best.place.name && Math.abs(stop.location.lat - best.place.location.lat) < 0.001)) return `${best.place.name} is already a stop.`;
      const next = insertByRoute(stopsRef.current, best.place, current.geometry);
      stopsRef.current = next;
      setStops(next);
      if (driving) {
        const position = fixRef.current;
        if (position) void reroute({ lng: position.lng, lat: position.lat });
      }
      const off = best.metresOff > 150 ? `, ${spokenDistance(best.metresOff)} off your route` : ', right on your route';
      const ahead = driving ? ` It's about ${spokenDistance(best.metresAlong - here)} ahead.` : '';
      return `Adding ${best.place.name} as a stop${off}.${ahead}`;
    },
    [to, stage, mode, reroute],
  );
  const foodWords = (picks: FoodPick[]) => picks.slice(0, 3).map((pick) => `${pick.place.name}${pick.why ? `, ${pick.why}` : ''}`).join('. ');
  useCommands(
    useCallback(
      (command: Command): CommandResult => {
        const navigating = stage === 'navigate';
        switch (command.type) {
          case 'navigate': {
            if (command.travel && command.travel !== 'drive') {
              if (navigating) return 'End this trip first, then ask again and I will open the Plan trip tab.';
              requestTrip(command.to);
              return TRIPS_TAB;
            }
            if (navigating) endNavigation();
            nav.current = null;
            setFrom(null);
            setStops([]);
            setTo(command.to);
            setQuery('');
            setResults(null);
            setStage('preview');
            // While driving, the next destination starts at once; from the map, the traveller sees the routes first.
            autoStart.current = navigating;
            return true;
          }
          case 'mode': {
            if (!to) return 'Tell me where to go first.';
            if (command.travel === 'drive') return 'This is the driving route.';
            if (navigating) return 'End this trip first, then ask again and I will open the Plan trip tab.';
            requestTrip(to);
            return TRIPS_TAB;
          }
          case 'preference': {
            if (mode !== 'drive') return 'Fastest or shortest only applies to driving.';
            setPreference(command.preference);
            return true;
          }
          case 'start': {
            if (navigating) return 'Guidance is already running.';
            if (!to) return 'Tell me where to go first.';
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
              if (!coming.length) return mode === 'drive' ? 'No places to eat are left on this route. Ask me for food when you stop.' : 'Places to eat are listed at your destination.';
              return `Coming up: ${coming.map((item) => `${item.pick.place.name} in ${shortDistance(item.metresAlong - along)}`).join('. ')}.`;
            }
            const picks = onTheWay;
            if (!picks.length) return food === null && briefing === null ? 'Still looking for places to eat.' : 'No places to eat were found for this trip.';
            return `${mode === 'drive' ? 'On the way' : 'Near your destination'}: ${foodWords(picks)}.`;
          }
          case 'along':
            return addAlong(command.query);
          case 'stop': {
            const current = routeRef.current;
            if (!to) return 'Tell me where to go first.';
            if (!current) return 'Still finding the route. Ask me again in a moment.';
            const place = command.place;
            if (stopsRef.current.some((stop) => stop.name === place.name && Math.abs(stop.location.lat - place.location.lat) < 0.001)) return `${place.name} is already a stop.`;
            if (stopsRef.current.length >= MAX_STOPS) return `You already have ${MAX_STOPS} stops.`;
            const next = insertByRoute(stopsRef.current, place, current.geometry);
            stopsRef.current = next;
            setStops(next);
            if (navigating) {
              const position = fixRef.current;
              if (position) void reroute({ lng: position.lng, lat: position.lat });
            }
            say(`Adding ${place.name} as a stop.`);
            return true;
          }
          case 'fuel':
            return fuelPrice !== null ? `Fuel is about ${(fuelPrice / 100).toFixed(2)} dollars a litre around here. Ask me for the cheapest fuel to see the stations around you.` : 'Ask me for the cheapest fuel to see the stations around you.';
          default:
            return 'I did not get that.';
        }
      },
      [stage, mode, to, endNavigation, onTheWay, food, briefing, fuelPrice, addAlong, reroute, say],
    ),
  );

  // The drive simulator drives the route being followed, and starts moving when guidance starts.
  useEffect(() => {
    if (!sim.on) return;
    simulatorRoute(stage === 'navigate' ? route : null);
  }, [sim.on, stage, route]);
  const wasNavigating = useRef(false);
  useEffect(() => {
    if (stage === 'navigate' && !wasNavigating.current && sim.on) playSimulator(true);
    wasNavigating.current = stage === 'navigate';
  }, [stage, sim.on]);

  // A closure placed from the simulator is routed around at once, as a reported closure ahead would be.
  useEffect(() => {
    if (!simIncident || stage !== 'navigate') return;
    const here = fixRef.current;
    if (here) void reroute({ lng: here.lng, lat: here.lat }, 'Road closure reported ahead. Finding a way around it.');
    // Only when the closure is placed, not on every route change.
  }, [simIncident?.incident.location.lng, simIncident?.incident.location.lat]);

  // Tolls or the route preference changed while driving: the route is planned again from here at once.
  const choices = useRef({ tolls, preference });
  useEffect(() => {
    const before = choices.current;
    choices.current = { tolls, preference };
    if (stage !== 'navigate' || (before.tolls === tolls && before.preference === preference)) return;
    const here = fixRef.current;
    if (here) void reroute({ lng: here.lng, lat: here.lat }, tolls !== before.tolls ? (tolls === 'avoid' ? 'Avoiding tolls. Rerouting.' : 'Tolls allowed. Rerouting.') : 'Rerouting.');
  }, [tolls, preference, stage, reroute]);

  // Every new position moves the guidance on.
  useEffect(() => {
    if (stage !== 'navigate' || !fix || !nav.current || !route || arrived) return;
    const state = nav.current;
    if (tripRecorder.current) {
      if (getSimulator().on) tripRecorder.current = null;
      else addFix(tripRecorder.current, fix);
    }
    // Driver fatigue: a break of 15 minutes every 2 hours at the wheel (not on a simulator drive).
    if (route.mode === 'drive' && !getSimulator().on) {
      const at = Date.now();
      const due = stepStint(driverStint, at, kmhOf(fix.speed));
      const recorder = tripRecorder.current;
      if (recorder) recorder.longestStintSeconds = Math.max(recorder.longestStintSeconds, stintLength(driverStint, at) / 1000);
      if (due) {
        if (recorder) recorder.breakReminders += 1;
        setBreakCard({ words: due, at });
        say(due);
      }
    }
    const now = advance(state.tracker, [fix.lng, fix.lat], fix.accuracy);
    setProgress(now);
    if (now.arrived) {
      finishTrip(true);
      setArrived(true);
      say(`You have arrived at ${to?.name ?? 'your destination'}.`);
      return;
    }
    // A stop is reached when the driver passes the end of its leg: it is named, and comes off the list.
    const reachedNow = stopsReached(route.legs, now.snap.metresAlong, route.mode === 'drive' ? 40 : 15);
    if (!now.offRoute && reachedNow > state.reached) {
      const stop = state.legStops[reachedNow - 1];
      state.reached = reachedNow;
      if (stop) {
        setStops((current) => current.filter((item) => item !== stop));
        const next = state.legStops[reachedNow];
        say(`You've reached ${stop.name}. ${next ? `Next stop, ${next.name}.` : `Then on to ${to?.name ?? 'your destination'}.`}`);
      }
    }
    if (now.offRoute) {
      if (Date.now() - state.lastReroute > 12_000) void reroute({ lng: fix.lng, lat: fix.lat });
    } else {
      say(announcement(state.announcer, now, fix.speed, route.mode));
      // 10 km/h or more over the posted limit: said once each time it happens (at most once a minute);
      // it re-arms once the driver is back within 5 km/h over the limit.
      if (route.mode === 'drive') {
        const limit = speedLimitAt(route.speedZones, now.snap.metresAlong);
        const kmh = kmhOf(fix.speed);
        if (overLimit(kmh, limit) && kmh !== null && limit !== null) {
          if (!state.over && Date.now() - state.overSaidAt > 60_000) {
            state.overSaidAt = Date.now();
            if (tripRecorder.current) tripRecorder.current.speedWarnings += 1;
            say(overLimitWords(kmh, limit));
          }
          state.over = true;
        } else if (kmh === null || limit === null || kmh < limit + 5) state.over = false;
      }
      // A live incident coming up is said once, when it is within 3 km.
      for (const item of incidentsAhead(liveIncidentsRef.current, now.snap.metresAlong, 3_000)) {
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
    if (!now.offRoute) {
      navCourse.bearing = now.routeBearing;
      if (map) drawTravelled(map, travelledLine(route.geometry, now.snap));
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
    readIncidentsNow.current = refresh;
    return () => {
      cancelled = true;
      clearInterval(timer);
      readIncidentsNow.current = null;
    };
  }, [stage, route]);

  // Every two minutes or so while driving, a fresh route from here is compared with the rest of this one. A route that
  // saves 90 s or more, or that gets around a closure ahead, is offered; the driver chooses. Without live traffic speeds
  // the estimates are the router's, so most checks find nothing new; a closure reported ahead is what changes them.
  useEffect(() => {
    if (stage !== 'navigate' || !route || route.mode !== 'drive' || !to || arrived) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** Set by Refresh: the next check asks the router again rather than reuse its last-minute answer. */
    let fresh = false;
    const check = async () => {
      const state = nav.current;
      const here = fixRef.current;
      const now = progressRef.current;
      if (!state || !here || !now || state.checking || offerRef.current || !canRecheck(now, here.accuracy)) return;
      state.checking = true;
      try {
        const avoid = closuresAhead(liveIncidentsRef.current, now.snap.metresAlong);
        const via = stopsRef.current.map((stop) => stop.location);
        const answer = await api.directions({ from: { lng: here.lng, lat: here.lat }, to: to.location, ...(via.length ? { via } : {}), mode: 'drive', alternatives: true, preference, tolls, avoid, ...movingHeading(here), ...(fresh ? { fresh } : {}), purpose: 'recheck' });
        fresh = false;
        if (cancelled || !nav.current) return;
        const current = routeRef.current;
        if (!current) return;
        const closuresNow = closuresAhead(liveIncidentsRef.current, now.snap.metresAlong).length;
        // The same roads, timed again with today's traffic: that is the real time left on this route, and how much
        // traffic is holding it up. The arrival time follows it from here, and offers are measured against it.
        const same = answer.data.routes.filter((candidate) => sameCourse(current.geometry, state.along, candidate.geometry, state.tracker.segment));
        const ahead = same.find((candidate) => !candidate.backStreets) ?? same[0];
        if (ahead) updateLive(state.tracker, ahead.durationSeconds, now.metresLeft);
        const secondsLeft = ahead?.durationSeconds ?? now.secondsLeft;
        const delay = ahead?.trafficDelaySeconds;
        let best: { route: Route; saving: number; avoidsClosure: boolean; keepMoving?: number } | null = null;
        for (const candidate of answer.data.routes) {
          if (same.includes(candidate)) continue;
          const saving = secondsLeft - candidate.durationSeconds;
          const avoidsClosure = closuresNow > 0 && candidate.incidents.filter((item) => item.incident.isClosure).length < closuresNow;
          const faster = worthOffering(secondsLeft, candidate.durationSeconds);
          // Most drivers would rather keep moving round a jam than sit in it, for about the same time.
          const moving = !faster && !avoidsClosure && keepsMoving(delay, secondsLeft, candidate);
          if (!avoidsClosure && !faster && !moving) continue;
          const pick = { route: candidate, saving, avoidsClosure, ...(moving && delay !== undefined ? { keepMoving: delay } : {}) };
          // A faster route or one round a closure wins over one that only keeps the car moving.
          if (!best || (best.keepMoving !== undefined && !moving) || ((best.keepMoving === undefined) === !moving && saving > best.saving)) best = pick;
        }
        if (best) {
          setOffer({ ...best, at: Date.now() });
          say(best.keepMoving !== undefined ? keepMovingWords(best.saving, best.keepMoving) : offerWords(best.saving, best.avoidsClosure));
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
    recheckNow.current = () => {
      fresh = true;
      return check();
    };
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      recheckNow.current = null;
    };
  }, [stage, route?.mode, to, arrived, preference, tolls, say]);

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
  // As soon as places to eat on the way arrive for a new destination, the best one in the traveller's first
  // choice of cuisine (else the next liked one) pops up; unanswered, it leaves by itself after 20 seconds.
  useEffect(() => {
    if (stage !== 'preview' || mode !== 'drive' || !to || !settings.suggestFood || !food) return;
    const key = `${to.location.lng.toFixed(5)},${to.location.lat.toFixed(5)}`;
    if (foodOffered.current === key) return;
    const offer = foodToOffer(food.onTheWay, stopsRef.current);
    if (!offer) return;
    foodOffered.current = key;
    setFoodOffer(offer);
  }, [stage, mode, to, food, settings.suggestFood]);
  useEffect(() => {
    if (!foodOffer) return;
    const timer = setTimeout(() => setFoodOffer(null), FOOD_OFFER_MS);
    return () => clearTimeout(timer);
  }, [foodOffer]);
  // The offer belongs to the route preview: it goes when guidance starts or the trip is closed.
  useEffect(() => {
    if (stage !== 'preview') setFoodOffer(null);
  }, [stage]);
  const acceptFoodOffer = () => {
    const current = routeRef.current;
    if (!foodOffer) return;
    tap();
    if (stopsRef.current.length < MAX_STOPS) {
      // While the routes load again there is no line to place it by, so it goes last.
      const next = current ? insertByRoute(stopsRef.current, placeOfPick(foodOffer), current.geometry) : [...stopsRef.current, placeOfPick(foodOffer)];
      stopsRef.current = next;
      setStops(next);
    }
    setFoodOffer(null);
  };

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
  // The arrival times under each route are for leaving now: the clock moves on at each new minute.
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setClockNow(Date.now());
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    return () => clearTimeout(timer);
  }, []);
  const incidentsOnRoute = useMemo(() => (stage === 'navigate' ? incidentsNow : (route?.incidents ?? [])), [stage, incidentsNow, route]);

  // A driving route that came without its speed limits (the server could not read them all in time) asks for them
  // once more when guidance starts, so the limit sign is not missing for the whole drive.
  const limitsAsked = useRef<WeakSet<object>>(new WeakSet());
  useEffect(() => {
    if (stage !== 'navigate' || !route || route.mode !== 'drive' || route.speedZones?.length || limitsAsked.current.has(route.geometry)) return;
    const geometry = route.geometry;
    limitsAsked.current.add(geometry);
    api
      .speedLimits(geometry)
      .then((answer) => {
        if (!answer.data.speedZones.length) return;
        setRoutes((current) => current?.map((item) => (item.geometry === geometry ? { ...item, speedZones: answer.data.speedZones } : item)) ?? current);
      })
      .catch(() => undefined);
  }, [stage, route]);

  // Road signs on the route: the squares under the next 3 km are asked for as the car goes (every 500 m), and the
  // signs that lie on the route are kept with how far along it each is. Each sign shows once, as the car nears it.
  const [routeSigns, setRouteSigns] = useState<SignOnRoute[]>([]);
  const signLoad = useRef<{ geometry: Array<[number, number]> | null; along: number[]; cells: Set<string>; signs: Map<string, RoadSign> }>({ geometry: null, along: [], cells: new Set(), signs: new Map() });
  const signBucket = stage === 'navigate' && route?.mode === 'drive' && progress ? Math.floor(progress.snap.metresAlong / 500) : -1;
  useEffect(() => {
    if (signBucket < 0 || !route) return;
    const state = signLoad.current;
    const line = route.geometry;
    if (state.geometry !== line) {
      state.geometry = line;
      state.along = cumulative(line);
      setRouteSigns(signsOnRoute([...state.signs.values()], line, state.along));
    }
    const from = signBucket * 500;
    for (const cell of cellsAlong(line, state.along, from, from + 3_000)) {
      const key = cellKey(cell.x, cell.y);
      if (state.cells.has(key)) continue;
      state.cells.add(key);
      void signsInCell(cell.x, cell.y).then((signs) => {
        if (!signs) {
          state.cells.delete(key);
          return;
        }
        for (const sign of signs) state.signs.set(sign.id, sign);
        if (state.geometry === line) setRouteSigns(signsOnRoute([...state.signs.values()], line, state.along));
      });
    }
  }, [signBucket, route]);
  // The map shows only those signs while the drive is guided, and drops each a little after it is passed.
  const signsPassed = signBucket >= 0 && progress ? Math.floor(progress.snap.metresAlong / 40) : -1;
  useEffect(() => {
    if (signsPassed < 0) return;
    setGuidedSigns(signsStillAhead(routeSigns, signsPassed * 40));
  }, [signsPassed, routeSigns]);
  useEffect(() => {
    if (signBucket >= 0) return;
    setGuidedSigns(null);
  }, [signBucket]);
  useEffect(() => () => setGuidedSigns(null), []);

  // ── Views ─────────────────────────────────────────────────────────────
  if (stage === 'navigate' && route) {
    const next = progress?.next ?? route.steps[1] ?? null;
    const ahead = progress ? incidentsAhead(incidentsOnRoute, progress.snap.metresAlong, 5_000) : incidentsOnRoute.slice(0, 1);
    const secondsLeft = progress?.secondsLeft ?? route.durationSeconds;
    const cameraRoad = progress ? cameraRoadHere(nav.current?.cameraRoads ?? route.cameraRoads, progress.snap.metresAlong) : null;
    // The posted limit here and the phone's speed; a warning sign at 10 km/h or more over, never under.
    const driving = route.mode === 'drive' && !arrived;
    const limitHere = driving && progress && !progress.offRoute ? speedLimitAt(route.speedZones, progress.snap.metresAlong) : null;
    const kmhNow = driving ? kmhOf(fix?.speed ?? null) : null;
    const speeding = overLimit(kmhNow, limitHere);
    const signAhead = driving && progress && !progress.offRoute ? nextSign(routeSigns, progress.snap.metresAlong, signWarnDistance(fix?.speed ?? null)) : null;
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
          {!arrived && !rerouting && driving && next?.lanes && progress && !progress.offRoute && progress.metresToNext <= LANES_FROM_METRES ? <LaneStrip lanes={next.lanes} /> : null}
          {speeding && kmhNow !== null && limitHere !== null ? (
            <div className="nav-speeding" role="alert">
              <Icon name="alert" />
              <span>
                <strong>{kmhNow - limitHere} km/h over the limit</strong> · slow down to {limitHere}
              </span>
            </div>
          ) : null}
          {!arrived && breakCard && Date.now() - breakCard.at < 60_000 ? (
            <div className="nav-camera nav-break" role="alert">
              <Icon name="alert" />
              <span>
                <strong>Time for a break</strong> · 2 hours at the wheel. Pull over somewhere safe and rest for 15 minutes.
              </span>
            </div>
          ) : null}
          {!arrived && cameraCard && progress ? (
            <div className="nav-camera" role="alert">
              <Icon name="camera" />
              <span>
                <strong>{cameraName(cameraCard.item.camera)}</strong> · {shortDistance(Math.max(0, cameraCard.item.metresAlongRoute - progress.snap.metresAlong))} ahead
                {cameraCard.item.camera.schoolZone ? ' · school zone' : ''}
              </span>
            </div>
          ) : null}
          {signAhead && progress && !cameraCard ? (
            <div className={`nav-sign ${signAhead.sign.kind}`} role="status" aria-live="polite" key={signAhead.sign.id}>
              <img src={signImageUrl(signAhead.sign.kind)} alt="" />
              <span>
                <strong>{SIGN_NAMES[signAhead.sign.kind]}</strong>
                <span className="nav-sign-distance">{Math.max(0, signAhead.metresAlong - progress.snap.metresAlong) < 30 ? 'now' : `in ${shortDistance(Math.max(0, signAhead.metresAlong - progress.snap.metresAlong))}`}</span>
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
                <strong>{offer.avoidsClosure ? 'Route around the closure' : offer.keepMoving !== undefined ? 'Way around the traffic' : 'Faster route'}</strong>
                <span className="faint">
                  {offer.saving >= 60 ? `Saves ${minutes(offer.saving)}` : offer.avoidsClosure ? 'Avoids the reported road closure' : offer.keepMoving !== undefined ? `Keeps you moving · traffic adds ${minutes(offer.keepMoving)} on this road` : 'A little quicker'} · {minutes(offer.route.durationSeconds)} · {shortDistance(offer.route.distanceMetres)}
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
        {driving && (limitHere !== null || kmhNow !== null) ? (
          <div className={`nav-speed${speeding ? ' over' : ''}`} aria-label={`${kmhNow !== null ? `Your speed ${kmhNow} km/h. ` : ''}${limitHere !== null ? `Speed limit ${limitHere}.` : 'Speed limit not known here.'}`}>
            {limitHere !== null ? (
              <span className="speed-sign" title="Speed limit (OpenStreetMap)">{limitHere}</span>
            ) : null}
            {kmhNow !== null ? (
              <span className="speed-now">
                <strong>{kmhNow}</strong>
                <small>km/h</small>
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="nav-bottom glass">
          <div className="nav-eta">
            <strong>{arrived ? 'You have arrived' : arrivalTime(secondsLeft)}</strong>
            {!arrived ? (
              <span className="faint">
                {minutes(secondsLeft)} · {shortDistance(progress?.metresLeft ?? route.distanceMetres)}
              </span>
            ) : null}
            {!arrived && stops[0] ? <span className="faint nav-next-stop">Next stop: {stops[0].name}</span> : null}
          </div>
          <button type="button" className="btn-danger" onClick={endNavigation}>
            {arrived ? 'Done' : 'End'}
          </button>
          <div className="nav-tiles">
            {route.mode === 'drive' ? (
              <button type="button" className="nav-tile" aria-pressed={tolls !== 'avoid'} title="Take or avoid toll roads; the route is planned again from here" onClick={() => { tap(); setTolls((value) => (value === 'avoid' ? 'allow' : 'avoid')); }}>
                <Icon name="extras" /> <span>{tolls === 'avoid' ? 'No tolls' : 'Tolls'}</span>
              </button>
            ) : null}
            <button type="button" className="nav-tile" aria-pressed={!voiceOn} aria-label={voiceOn ? 'Mute directions' : 'Speak directions'} onClick={() => { setVoiceOn((on) => !on); speech.cancel(); }}>
              <Icon name={voiceOn ? 'mute' : 'volume'} /> <span>{voiceOn ? 'Mute' : 'Unmute'}</span>
            </button>
            {paused ? (
              <button type="button" className="nav-tile" onClick={() => setPaused(false)}>
                <Icon name="locate" /> <span>Re-centre</span>
              </button>
            ) : null}
          </div>
        </div>
      </>
    );
  }

  // The stops and the destination are one list to arrange: whatever is put last becomes the destination.
  const points = to ? [...stops, to] : stops;
  const reorder = (fromIndex: number, toIndex: number) => {
    const next = movePoint(points, fromIndex, toIndex);
    if (next === points || !to) return;
    tap();
    setStops(next.slice(0, -1));
    setTo(next[next.length - 1]!);
  };

  const fields = (
    <div className="dir-fields">
      <button type="button" className={`dir-field${stage === 'search' && editing === 'from' ? ' active' : ''}`} onClick={() => { setEditing('from'); setStage('search'); }}>
        <span className="dir-dot from" aria-hidden="true" />
        <span className="dir-label">{from ? from.name : 'Your location'}</span>
      </button>
      {to && stops.length ? (
        points.map((point, index) => {
          const last = index === points.length - 1;
          const dragged = drag?.index === index;
          // The other rows make room where the dragged row would land.
          const shift = drag && !dragged ? (drag.index < index && index <= drag.over ? -1 : drag.over <= index && index < drag.index ? 1 : 0) : 0;
          return (
            <div
              key={`${point.name}|${point.location.lng},${point.location.lat}`}
              className={`dir-field dir-stop${dragged ? ' dragging' : ''}`}
              style={dragged ? { transform: `translateY(${drag.dy}px)` } : shift ? { transform: `translateY(${shift * drag!.row}px)` } : undefined}
            >
              <span
                className="dir-grip"
                role="button"
                tabIndex={0}
                aria-label={`Drag ${point.name} to reorder. Arrow up and arrow down also move it`}
                onPointerDown={(event) => {
                  const row = event.currentTarget.parentElement;
                  if (!row) return;
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  tap();
                  setDrag({ index, over: index, dy: 0, startY: event.clientY, row: row.getBoundingClientRect().height + 6 });
                }}
                onPointerMove={(event) => {
                  if (!drag || drag.index !== index) return;
                  const dy = event.clientY - drag.startY;
                  setDrag({ ...drag, dy, over: dragTarget(index, dy, drag.row, points.length) });
                }}
                onPointerUp={() => {
                  if (!drag || drag.index !== index) return;
                  setDrag(null);
                  reorder(index, drag.over);
                }}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                  event.preventDefault();
                  reorder(index, index + (event.key === 'ArrowUp' ? -1 : 1));
                }}
              >
                <span aria-hidden="true" />
              </span>
              {last ? <span className="dir-dot to" aria-hidden="true" /> : <span className="stop-letter" aria-hidden="true">{stopLetter(index)}</span>}
              <button type="button" className="dir-label dir-point-name" onClick={() => { if (last) { setEditing('to'); setStage('search'); } }} aria-label={last ? `Destination: ${point.name}. Change` : `Stop ${stopLetter(index)}: ${point.name}`}>
                {point.name}
              </button>
              <button type="button" className="icon-btn small up" aria-label={`Move ${point.name} earlier`} disabled={index === 0} onClick={() => reorder(index, index - 1)}>
                <Icon name="chevron" />
              </button>
              <button type="button" className="icon-btn small down" aria-label={`Move ${point.name} later`} disabled={last} onClick={() => reorder(index, index + 1)}>
                <Icon name="chevron" />
              </button>
              {last ? null : (
                <button type="button" className="icon-btn small" aria-label={`Remove stop ${point.name}`} onClick={() => { tap(); setStops((current) => current.filter((_, at) => at !== index)); }}>
                  <Icon name="close" />
                </button>
              )}
            </div>
          );
        })
      ) : (
        <button type="button" className={`dir-field${stage === 'search' && editing === 'to' ? ' active' : ''}`} onClick={() => { setEditing('to'); setStage('search'); }}>
          <span className="dir-dot to" aria-hidden="true" />
          <span className={`dir-label${to ? '' : ' faint'}`}>{to ? to.name : 'Choose a destination'}</span>
        </button>
      )}
      {to && mode === 'drive' && stops.length < MAX_STOPS ? (
        <button type="button" className={`dir-add-stop${stage === 'search' && editing === 'stop' ? ' active' : ''}`} onClick={() => { tap(); setEditing('stop'); setStage('search'); }}>
          <span aria-hidden="true">+</span> Add stop
        </button>
      ) : null}
    </div>
  );

  if (stage === 'search') {
    // Enter takes the best place for exactly what is typed: it waits for the full search
    // rather than taking a suburb shown instantly, or a result left over from fewer letters.
    const submit = (event: FormEvent) => {
      event.preventDefault();
      const q = query.trim();
      if (q.length < 2) return;
      submitAsk.current += 1;
      const ask = submitAsk.current;
      searchPlaces(q, fixRef.current)
        .then((found) => {
          if (ask !== submitAsk.current) return;
          const best = rankPlaces(found, q, fixRef.current, mode === 'drive' ? 'drive' : 'transit')[0];
          if (best) choose(best);
          else setSearchNote('No places found in Australia. Try a street address, suburb or the name of a place.');
        })
        .catch(() => {
          if (ask !== submitAsk.current) return;
          const best = rankPlaces(results ?? [], q, fixRef.current, mode === 'drive' ? 'drive' : 'transit')[0];
          if (best) choose(best);
          else setSearchNote("Place search isn't answering just now. Try again in a moment.");
        });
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
              placeholder={editing === 'from' ? 'Start from…' : editing === 'stop' ? 'Place, address or "petrol"' : 'Search place or address'}
              aria-label={editing === 'from' ? 'Where to start from' : editing === 'stop' ? 'Add a stop' : 'Where to'}
              onChange={(event) => setQuery(event.target.value)}
            />
          </form>
        </div>
        {to || from ? fields : null}
        {editing === 'stop' && !query ? (
          <div className="map-chips dir-categories" role="group" aria-label="Kinds of stop">
            {STOP_KINDS.map((kind) => (
              <button key={kind.query} type="button" className="chip glass small" onClick={() => { tap(); setQuery(kind.query); }}>
                <Icon name={kind.icon} /> {kind.label}
              </button>
            ))}
          </div>
        ) : null}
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
          {(query.trim().length >= 2 ? (results ?? []) : []).map((place) => (
            <button key={`${place.name}|${place.location.lng},${place.location.lat}`} type="button" className="dir-result" onClick={() => choose(place)}>
              <PlaceIcon place={place} />
              <span>
                <span className="place-line"><strong>{place.name}</strong>{place.address ? `, ${place.address}` : ''}</span>
                <span className="faint">{[placeKind(place), farWords(place, fix)].filter(Boolean).join(' · ')}</span>
                {ratingWord(place) ? <span className={`rating-badge ${ratingWord(place)!.toLowerCase()}`}>{ratingLine(place)}</span> : null}
              </span>
            </button>
          ))}
          {searchNote ? <p className="faint dir-note">{searchNote}</p> : null}
          {!results && !searchNote ? <p className="faint dir-note">Search for an address, suburb, station or place in Australia.</p> : null}
        </div>
        <p className="dir-credit faint">{placesCredit(results)}</p>
      </div>
    );
  }

  // Preview
  const offerCard = foodOffer ? (
    <div className="food-offer glass" role="dialog" aria-label="Something to eat on the way">
      <div className="food-offer-head">
        <span className="cell-icon good"><Icon name="food" /></span>
        <div className="food-offer-text">
          <strong>{foodOffer.place.name}</strong>
          <span className="faint">
            {[foodOffer.why[0], foodOffer.passAt ? `you pass about ${clock(foodOffer.passAt)}` : null, foodOffer.open === 'open' ? (foodOffer.closesAt ? `open until ${foodOffer.closesAt}` : 'open') : 'hours unknown'].filter(Boolean).join(' · ')}
          </span>
        </div>
      </div>
      <div className="food-offer-actions">
        <button type="button" className="btn-outline small" onClick={() => { tap(); setFoodOffer(null); }}>No thanks</button>
        <button type="button" className="btn-primary small" onClick={acceptFoodOffer}>Add as a stop</button>
      </div>
      <span className="food-offer-timer" style={{ animationDuration: `${FOOD_OFFER_MS}ms` }} aria-hidden="true" />
    </div>
  ) : null;

  return (
    <>
    {offerCard}
    <div className="dir-panel preview glass" role="dialog" aria-label="Route options" ref={panel}>
      <div className="dir-head">
        <button type="button" className="icon-btn" aria-label="Back" onClick={() => (initialDestination ? onClose() : setStage('search'))}>
          <Icon name="close" />
        </button>
        {fields}
      </div>
      {mode === 'drive' ? (
        <div className="segmented dir-modes dir-pref" role="radiogroup" aria-label="Toll roads">
          {TOLL_CHOICES.map((item) => (
            <button key={item.id} type="button" role="radio" aria-checked={tolls === item.id} title={item.hint} onClick={() => { tap(); setTolls(item.id); }}>
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      <OpeningNotice googleId={to?.googleId ?? null} name={to?.name} arriveAt={routes?.[selected] ? Date.now() + routes[selected]!.durationSeconds * 1000 : null} />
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
      ) : loading && !routes ? (
        <div className="empty" aria-busy="true">Finding routes…</div>
      ) : routeNote ? (
        <div className="notice calm" role="status">{routeNote}</div>
      ) : routes ? (
        <>
          {stops.length && route ? (
            <p className="dir-total">
              Total trip: <strong>{minutes(route.durationSeconds)}</strong> ({shortDistance(route.distanceMetres)}) with {stops.length === 1 ? '1 stop' : `${stops.length} stops`}
            </p>
          ) : null}
          <div className="dir-routes" role="listbox" aria-label="Routes">
            {routes.map((item, index) => {
              const road = via(item);
              const count = item.incidents.length;
              const cameras = item.cameras.length;
              return (
                <div
                  key={index}
                  role="option"
                  tabIndex={0}
                  aria-selected={index === selected}
                  aria-label={`${minutes(item.durationSeconds)}, arrive ${arrivalTime(item.durationSeconds, clockNow)}${from ? '' : '. Tap to start'}`}
                  className={`dir-route${from ? '' : ' startable'}`}
                  onClick={() => {
                    tap();
                    setSelected(index);
                    // Tapping a route starts it; planned from somewhere else, it only shows it.
                    if (!from) beginNavigation(item);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    setSelected(index);
                    if (!from) beginNavigation(item);
                  }}
                >
                  <span className="dir-route-when">
                    <span className="dir-route-time">{minutes(item.durationSeconds)}</span>
                    <span className="dir-route-eta">Arrive {arrivalTime(item.durationSeconds, clockNow)}</span>
                  </span>
                  <span className="dir-route-info">
                    {shortDistance(item.distanceMetres)}
                    {road ? ` · via ${road}` : ''}
                    {labels.get(index)?.length ? <span className="dir-route-labels">{labels.get(index)!.join(' · ')}</span> : null}
                    {trafficText(item) ? <span className="dir-route-traffic">{trafficText(item)}</span> : null}
                    <span className="dir-route-cost">{mode === 'drive' ? (briefing || quickFuel !== undefined ? driveCostText(item.distanceMetres / 1000, settings.consumption, fuelPrice, tollText(item.toll)) : 'Working out the fuel cost…') : 'Free'}</span>
                    <span className="dir-route-tags">
                      {count ? <span className="tag bad">{count} incident{count === 1 ? '' : 's'}</span> : item.incidentsChecked === true ? <span className="tag good">No incidents</span> : item.incidentsChecked === false ? <span className="tag neutral">Incidents not checked</span> : null}
                      {mode === 'drive' && cameras ? <span className="tag camera">{cameras} camera{cameras === 1 ? '' : 's'}</span> : null}
                    </span>
                  </span>
                  {from ? null : (
                    <button
                      type="button"
                      className="btn-primary dir-route-go"
                      aria-label={`Start the ${minutes(item.durationSeconds)} route`}
                      onClick={(event) => {
                        event.stopPropagation();
                        tap();
                        setSelected(index);
                        beginNavigation(item);
                      }}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <Icon name="directions" /> Start
                    </button>
                  )}
                </div>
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
          {settings.suggestFood && (onTheWay.length || food || briefing) ? (
            <div className="dir-food">
              <h3 className="group-title">Something to eat on the way</h3>
              {onTheWay.length ? (
                <ul className="cells">
                  {onTheWay.slice(0, 3).map((pick) => (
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
            {(routeCredit?.includes('Google') && !routeCredit.includes('not include live traffic')) || routeCredit?.includes('TomTom') ? 'Times include live traffic for leaving now; arrival times move on with the clock.' : 'Times are the route’s estimates without live traffic.'} {from ? '' : 'Tap a route, or its Start button, to go. '}Incidents are live from the traffic authority. While you drive, MoveAU checks for a better route every two minutes and warns before each camera on TfNSW’s list. Police
            sightings aren’t available: Waze and Google don’t share theirs. {routeCredit?.includes('Google') ? 'Route: Powered by Google.' : routeCredit?.includes('TomTom') ? 'Route and live traffic: © TomTom. Slow stretches show amber to red on the route.' : 'Route: © OpenStreetMap contributors.'}
          </p>
          {from ? (
            <button type="button" className="btn-outline dir-start" onClick={() => setFrom(null)}>
              Guidance starts from where you are: use your location
            </button>
          ) : null}
        </>
      ) : null}
    </div>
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
