import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource, type MapMouseEvent, type StyleSpecification } from 'maplibre-gl';
// MapLibre v6 finds its worker next to its own module; once bundled it must be told where Vite put it.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { FeatureCollection } from 'geojson';
import { api, type AccessibleSpot, type CongestionLevel, type EvCharger, type FuelItem, type ParkingItem, type Place, type RankedStation, type TrafficIncident } from '../api';
import { sendCommand } from '../commands';
import { Icon } from '../components';
import { useNow } from '../clock';
import { agoWords, STARTED_AT, useDataMode } from '../dataMode';
import { refreshAll, useRefresh } from '../refresh';
import { addCheck, recordProblem } from '../diagnostics';
import { retryLocation, useLocation } from '../location';
import { SimulatorPanel } from './SimulatorPanel';
import { setSimulatorOn, useSimulator } from '../simulator';
import { useDirectionsRequest, useMapFocus } from '../mapFocus';
import { basemapChoices } from '../mapStyle';
import { AERIAL_LAYER, AERIAL_SOURCE, aerialCovers, aerialLayer, aerialSource, buildingSource, CAR_PARK_3D, CAR_PARK_3D_CAMERA, CAR_PARK_MAX_ZOOM, carParkBuildings, MAP_MAX_ZOOM } from '../parking3d';
import { circle, metresBetween } from '../nav';
import { onBack, tap } from '../native';
import { onRefresh } from '../refresh';
import type { Settings } from '../settings';
import { useApi } from '../settings';
import { MAP_MODES, modeColour, modeName, vehicleKey } from '../transitLines';
import { addVehicleIcons, vehicleImage } from '../vehicleIcons';
import { addSignIcons, cellKey, cellsInView, GUIDED_SIGNS_EVENT, guidedSigns, signImageUrl, signsInCell, SIGNS_MIN_ZOOM } from '../roadSigns';
import { BODY, bodyRing, stepDrawn, type LngLat as Point } from '../liveVehicles';
import { headFor, LEVEL_LABEL_LAYER, LEVEL_LABEL_SOURCE, LEVEL_STACK_LAYER, LEVEL_STACK_SOURCE, levelLabelLayer, levelLabels, levelStack, levelStackLayer, styleFont } from '../parkingLevels';
import { vehicleKeyOf, type OnBoard } from '../onboard';
import { applySatellite, SATELLITE_LAYER, satelliteNote } from '../satellite';
import { CAR_LAYER, carColourHex, carScale, carShown, isDriving, navCourse } from '../carBody';
import type { CarLayer } from '../carLayer3d';
import { Directions } from './Directions';
import { ShareSheet } from './ShareSheet';
import { useLiveShare } from '../liveShare';
import { LAYER_ICONS, LAYER_KEYS, LAYER_LABELS, setLayers as saveLayers, toggleLayer, useMapLayers, type LayerKey } from '../mapLayers';
import { VoiceCommand } from '../VoiceCommand';
import { cheapestFirst, energyLabel, evPinPrice, FAST_KW, priceIsStale, priceTiers, showsChargers, showsFuel, suitsCar } from '../ev';
import { AccessibleSheet, EvSheet, FacilitySheet, FuelSheet, IncidentSheet, Levels, MeSheet, SegmentSheet, VehicleSheet } from './Sheets';

type Selection =
  | { kind: 'parking'; id: string }
  | { kind: 'accessible'; spot: AccessibleSpot }
  | { kind: 'fuel'; item: FuelItem }
  | { kind: 'ev'; item: EvCharger }
  | { kind: 'incident'; item: TrafficIncident }
  | { kind: 'vehicle'; key: string }
  | { kind: 'segment'; id: string }
  | { kind: 'me' }
  | { kind: 'share' }
  | null;
/** Off: the map stays where it is put. Follow: it keeps the blue dot in the middle. Compass: it also turns with the direction of travel. */
type Follow = 'off' | 'follow' | 'compass';

setWorkerUrl(workerUrl);

const SYDNEY = { lng: 151.2093, lat: -33.8688 };
const VIEW_KEY = 'moveau.mapView.v1';
/** How long "Show on map" waits for the place's details to arrive before giving up. */
const FOCUS_WAIT_MS = 30_000;
const LEVELS: CongestionLevel[] = ['FREE_FLOW', 'MODERATE', 'SLOW', 'HEAVY', 'SEVERE', 'UNKNOWN'];
const INCIDENT_SYMBOL: Record<string, string> = { crash: '!', breakdown: '!', hazard: '!', roadworks: 'RW', closure: 'X', flooding: '~', fire: 'F', major_event: 'E', weather: 'W', other: '?' };

/** The part of the map on screen, as the API asks for it. Kept within Australia and the API's 2° limit. */
interface Area {
  lng: number;
  lat: number;
  radius: number;
  bbox: string;
  key: string;
}

function areaOf(map: MapLibreMap, driving = false): Area {
  const centre = map.getCenter();
  const bounds = map.getBounds();
  const half = 0.99;
  const west = Math.max(100, bounds.getWest(), centre.lng - half);
  const east = Math.min(170, bounds.getEast(), centre.lng + half);
  const south = Math.max(-50, bounds.getSouth(), centre.lat - half);
  const north = Math.min(0, bounds.getNorth(), centre.lat + half);
  // While driving the view follows the car: a wider circle (at least 8 km) asked for less often, about every 5 km.
  const radius = Math.round(Math.min(25_000, Math.max(driving ? 8_000 : 1_500, metresBetween([centre.lng, centre.lat], [bounds.getEast(), bounds.getNorth()]))));
  const round = (value: number) => Number(value.toFixed(3));
  const bbox = [west, south, east, north].map(round).join(',');
  // Small pans reuse the answer; the key changes when the view moves about a fifth of its size.
  const step = Math.max(driving ? 0.05 : 0.005, (north - south) / 5);
  const key = `${Math.round(centre.lng / step)},${Math.round(centre.lat / step)},${Math.round(Math.log2(radius))}`;
  return { lng: round(centre.lng), lat: round(centre.lat), radius, bbox, key };
}

function savedView(): { centre: { lng: number; lat: number }; zoom: number } | null {
  try {
    const view = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null') as { centre: { lng: number; lat: number }; zoom: number } | null;
    return view && Number.isFinite(view.centre?.lng) && Number.isFinite(view.zoom) ? view : null;
  } catch {
    return null;
  }
}

function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = `marker-btn ${className}`;
  element.setAttribute('aria-label', label);
  element.title = label;
  element.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return element;
}

const ease = (t: number) => t * (2 - t);

/**
 * Tries the street maps in order: if one does not load (no network, the tile
 * server is down), the next is used, ending with the schematic map, which needs
 * nothing from the network. A failure is recorded for "Send report".
 */
class StyleSwitcher {
  private choices: Array<string | StyleSpecification> = [];
  private index = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  loaded = false;

  constructor(private readonly map: MapLibreMap) {}

  use(choices: Array<string | StyleSpecification>): void {
    this.choices = choices;
    this.apply(0);
  }

  private apply(index: number): void {
    this.index = index;
    this.loaded = false;
    this.clear();
    if (index < this.choices.length - 1) this.timer = setTimeout(() => this.fallBack('timed out'), 12_000);
    this.map.setStyle(this.choices[index]!, { diff: false });
  }

  fallBack(why: string): void {
    if (this.loaded || this.index >= this.choices.length - 1) return;
    recordProblem('basemap', `${this.describe()}: ${why}`, { report: true });
    this.apply(this.index + 1);
  }

  styleLoaded(): void {
    this.loaded = true;
    this.clear();
  }

  describe(): string {
    const current = this.choices[this.index];
    return typeof current === 'string' ? current.replace(/^https?:\/\//, '') : 'schematic';
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export function LiveMap({ settings, onSettings, theme, savedToggle, isSaved, onBoard = null }: { settings: Settings; onSettings: (patch: Partial<Settings>) => void; theme: 'dark' | 'light'; onBoard?: OnBoard | null; savedToggle: (item: { id: string; kind: 'car_park' | 'fuel_station'; name: string; location?: { lng: number; lat: number } }) => void; isSaved: (id: string) => boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const styles = useRef<StyleSwitcher | null>(null);
  const markers = useRef<Record<'parking' | 'accessible' | 'fuel' | 'ev' | 'incidents', Marker[]>>({ parking: [], accessible: [], fuel: [], ev: [], incidents: [] });
  const [ready, setReady] = useState(0);
  const [area, setArea] = useState<Area | null>(null);
  // What the map shows besides the road is chosen on the Dashboard tab; the kind of bay follows Profile until chosen there.
  const layers = useMapLayers();
  const setLayers = (change: (current: Record<LayerKey, boolean>) => Record<LayerKey, boolean>) => saveLayers((current) => change(current));
  const bays = layers.bays ?? (settings.accessibleParking ? 'accessible' : 'standard');
  const [selected, setSelected] = useState<Selection>(null);
  const selectedVehicleKey = selected?.kind === 'vehicle' ? selected.key : null;
  const [followVehicle, setFollowVehicle] = useState(false);
  /** Ride along: the camera stays on the service the traveller is on board, with no sheet in the way. */
  const [riding, setRiding] = useState(false);
  const ridingWantedRef = useRef(false);
  ridingWantedRef.current = riding;
  const [mapUnavailable, setMapUnavailable] = useState(false);
  /** Counts attempts to start the map: a refused graphics context is often free again a moment later. */
  const [mapAttempt, setMapAttempt] = useState(0);
  const [legendOpen, setLegendOpen] = useState(false);
  // Map tools: share, satellite, simulator and my location, behind one button at the bottom right.
  const [toolsOpen, setToolsOpen] = useState(false);
  const dataMode = useDataMode();
  const refreshState = useRefresh();
  const nowTick = useNow(5_000);
  const [follow, setFollow] = useState<Follow>('follow');
  const followRef = useRef<Follow>('follow');
  followRef.current = follow;
  const [bearing, setBearing] = useState(0);
  const [directionsOpen, setDirectionsOpen] = useState(false);
  const directionsOpenRef = useRef(false);
  directionsOpenRef.current = directionsOpen;
  const [destination, setDestination] = useState<Place | null>(null);
  const [navigating, setNavigating] = useState(false);
  const navigatingRef = useRef(false);
  navigatingRef.current = navigating;
  const { status: locationStatus, fix } = useLocation();
  const simOn = useSimulator().on;
  // While a live location share runs, each new fix goes to the people it was shared with.
  const share = useLiveShare(fix);

  // Live data for the part of the map on screen. Layers that are off are not fetched.
  const parking = useApi(() => (layers.parking && bays === 'standard' && area ? api.parkingNearby(area.lng, area.lat, area.radius) : Promise.resolve(null)), [layers.parking, bays, area?.key], 30_000);
  // Accessible bays change slowly and have no live count, so they are asked for far less often.
  const accessible = useApi(() => (layers.parking && bays === 'accessible' && area ? api.accessibleParking(area.lng, area.lat, area.radius) : Promise.resolve(null)), [layers.parking, bays, area?.key], 600_000);
  // Every fuel each station sells, so the station card lists them all; the pins show the fuel chosen in Profile.
  // The energy layer follows the car chosen in Profile: fuel for petrol and diesel, chargers for electric, both for a plug-in hybrid.
  const wantFuel = layers.fuel && showsFuel(settings.vehicleKind);
  const wantChargers = layers.fuel && showsChargers(settings.vehicleKind);
  const fuelStations = useApi(() => (wantFuel && area ? api.fuelStations(area.lng, area.lat, area.radius) : Promise.resolve(null)), [wantFuel, area?.key], 300_000);
  const fuel = useApi(
    () => (wantFuel && area ? api.cheapest(area.lng, area.lat, settings.fuelType, settings.litres, settings.consumption, area.radius) : Promise.resolve(null)),
    [wantFuel, area?.key, settings.fuelType, settings.litres, settings.consumption],
    300_000,
  );
  // Chargers barely change: asked for every 15 minutes. Which suit the car is worked out here on the phone.
  const evChargers = useApi(() => (wantChargers && area ? api.evChargers(area.lng, area.lat, Math.max(area.radius, 5_000)) : Promise.resolve(null)), [wantChargers, area?.key], 900_000);
  const suitedChargers = useMemo(() => cheapestFirst((evChargers.data?.data.chargers ?? []).filter((charger) => suitsCar(charger, settings.ev))), [evChargers.data, settings.ev]);
  const chargerTiers = useMemo(() => priceTiers(suitedChargers), [suitedChargers]);
  const incidents = useApi(() => (layers.traffic && area ? api.incidents(area.bbox) : Promise.resolve(null)), [layers.traffic, area?.key], 60_000);
  const flow = useApi(() => (layers.traffic && area ? api.flow(area.bbox) : Promise.resolve(null)), [layers.traffic, area?.key], 60_000);
  // Replacement buses go with coaches in the filter.
  const shownModes = settings.transitModes.includes('coach') ? [...new Set([...settings.transitModes, 'replacement_bus' as const])] : settings.transitModes.filter((mode) => mode !== 'replacement_bus');
  const modesKey = [...shownModes].sort().join(',');
  const vehicles = useApi(
    () => (layers.transport && area && shownModes.length ? api.vehicles(area.bbox, shownModes.length >= MAP_MODES.length + 1 ? undefined : shownModes) : Promise.resolve(null)),
    [layers.transport, area?.key, modesKey],
    15_000,
  );
  const toggleMode = (mode: (typeof MAP_MODES)[number]['mode']) => {
    tap();
    const on = settings.transitModes.includes(mode);
    onSettings({ transitModes: on ? settings.transitModes.filter((entry) => entry !== mode) : [...settings.transitModes, mode] });
  };
  const vehicleNote = vehicles.data?.meta.notices.find((notice) => notice.startsWith('Showing the nearest')) ?? null;

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    const start = savedView();
    const known = fix;
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: container.current,
        style: { version: 8, sources: {}, layers: [] },
        center: known ? [known.lng, known.lat] : start ? [start.centre.lng, start.centre.lat] : [SYDNEY.lng, SYDNEY.lat],
        zoom: known ? 15 : (start?.zoom ?? 11),
        minZoom: 3,
        maxZoom: 19,
        maxPitch: 65,
        renderWorldCopies: false,
        fadeDuration: 150,
        attributionControl: false,
      });
    } catch (error) {
      // The phone can refuse the map's graphics context for a moment (the opening still holding one, memory
      // pressure): try again twice, a second and a half apart, before saying the map cannot be drawn.
      if (mapAttempt < 2) {
        const retry = setTimeout(() => setMapAttempt((value) => value + 1), 1500);
        return () => clearTimeout(retry);
      }
      recordProblem('map', `Map could not start: ${(error as Error).message}`, { report: true });
      setMapUnavailable(true);
      return;
    }
    const wide = matchMedia('(min-width: 900px)').matches;
    if (wide) map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    // No credits box on the map: the street map's credit (OpenFreeMap, OpenStreetMap data) is in Profile, About.
    const switcher = new StyleSwitcher(map);
    styles.current = switcher;
    map.on('style.load', () => {
      switcher.styleLoaded();
      setReady((value) => value + 1);
    });
    map.on('error', (event) => {
      const error = (event as { error?: { message?: string; status?: number } }).error;
      // Before the style has loaded, an error means the street map itself failed; later ones are single tiles, which MapLibre retries.
      if (!switcher.loaded) switcher.fallBack(error?.status ? `HTTP ${error.status}` : (error?.message ?? 'failed'));
    });
    switcher.use(basemapChoices(theme));
    map.on('dragstart', (event) => {
      if ((event as { originalEvent?: Event }).originalEvent && !navigatingRef.current) {
        setFollow('off');
        setFollowVehicle(false);
        setRiding(false);
      }
    });
    // Once a turn ends, not on every frame of it: this only turns the compass.
    map.on('rotateend', () => setBearing(map.getBearing()));
    let moveTimer: ReturnType<typeof setTimeout> | null = null;
    const onMove = () => {
      if (moveTimer) clearTimeout(moveTimer);
      moveTimer = setTimeout(() => {
        setArea(areaOf(map, navigatingRef.current));
        const centre = map.getCenter();
        try {
          localStorage.setItem(VIEW_KEY, JSON.stringify({ centre: { lng: centre.lng, lat: centre.lat }, zoom: map.getZoom() }));
        } catch {
          // Not kept between visits; nothing else depends on it.
        }
      }, 350);
    };
    map.on('moveend', onMove);
    map.once('load', onMove);
    addCheck('map style', () => `${switcher.describe()}${switcher.loaded ? '' : ' (not loaded)'}`);
    mapRef.current = map;
    // In development only: lets a browser check read the map's layers.
    if (import.meta.env.DEV) (window as unknown as { __moveauMap?: MapLibreMap }).__moveauMap = map;
    return () => {
      if (moveTimer) clearTimeout(moveTimer);
      switcher.clear();
      map.remove();
      mapRef.current = null;
      styles.current = null;
      dot.current = null;
    };
    // The map is created once (again only if the phone refused it at first); theme changes swap the style below.
  }, [mapAttempt]);

  const styledTheme = useRef(theme);
  useEffect(() => {
    if (!styles.current || styledTheme.current === theme) return;
    styledTheme.current = theme;
    styles.current.use(basemapChoices(theme));
  }, [theme]);

  // ── The blue dot ────────────────────────────────────────────────────────
  const dot = useRef<{ marker: Marker; element: HTMLDivElement; shown: [number, number] | null; frame: number; heading?: number; travelled: number; lastDrivenAt?: number } | null>(null);
  /** The 3D car drawn into the map while driving; one instance, re-added when the style changes. */
  const carRef = useRef<CarLayer | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** True while the blue dot rides a live service (set by the vehicle animation). */
  const ridingRef = useRef(false);
  const placeAccuracy = useCallback((map: MapLibreMap, at: [number, number], accuracy: number) => {
    const source = map.getSource('me-accuracy') as GeoJSONSource | undefined;
    source?.setData({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circle(at, Math.max(accuracy, 5))] } }] });
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fix) return;
    if (!dot.current) {
      const element = document.createElement('div');
      element.className = 'me-dot';
      element.setAttribute('role', 'button');
      element.setAttribute('tabindex', '0');
      element.setAttribute('aria-label', 'Your location. Tap for details');
      element.innerHTML = '<span class="me-heading"></span><span class="me-core"></span>';
      const open = (event: Event) => {
        event.stopPropagation();
        if (navigatingRef.current) return;
        tap();
        setSelected({ kind: 'me' });
      };
      element.addEventListener('click', open);
      element.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open(event);
        }
      });
      const marker = new Marker({ element, rotationAlignment: 'map', pitchAlignment: 'viewport' }).setLngLat([fix.lng, fix.lat]).addTo(map);
      dot.current = { marker, element, shown: [fix.lng, fix.lat], frame: 0, travelled: 0 };
    }
    const current = dot.current;
    current.element.classList.toggle('has-heading', fix.heading !== null);
    if (fix.heading !== null) current.marker.setRotation(fix.heading);
    // On board: the dot is placed on the service by the vehicle animation, so the phone's own fix does not pull it off the train.
    if (ridingRef.current) {
      placeAccuracy(map, [fix.lng, fix.lat], fix.accuracy);
      return;
    }
    // Glides from the last position to the new one, so the dot moves smoothly rather than jumping.
    const from = current.shown ?? [fix.lng, fix.lat];
    const to: [number, number] = [fix.lng, fix.lat];
    cancelAnimationFrame(current.frame);
    const started = performance.now();
    const duration = metresBetween(from, to) > 500 ? 0 : 900;
    // Driving: the dot gives way to the car, which turns to the heading and glides with the same motion.
    // The car stays through stops: a red light must not turn it back into a dot.
    if (isDriving(fix, ridingRef.current)) current.lastDrivenAt = Date.now();
    const driving = carShown(isDriving(fix, ridingRef.current), ridingRef.current, navigatingRef.current, current.lastDrivenAt ?? null, Date.now(), navCourse.driving);
    current.element.classList.toggle('driving', driving);
    const colour = carColourHex(settingsRef.current.carColour);
    // Without a heading from the phone, a guided drive points the car along its route.
    const course = navigatingRef.current && navCourse.driving ? navCourse.bearing : null;
    const fromHeading = current.heading ?? fix.heading ?? course ?? 0;
    const toHeading = fix.heading ?? course ?? fromHeading;
    // Turn the short way round.
    const turn = ((toHeading - fromHeading + 540) % 360) - 180;
    const step = (now: number) => {
      const t = duration === 0 ? 1 : Math.min(1, (now - started) / duration);
      const at: [number, number] = [from[0] + (to[0] - from[0]) * ease(t), from[1] + (to[1] - from[1]) * ease(t)];
      const wasShown = current.shown ?? at;
      current.travelled += metresBetween(wasShown, at);
      current.marker.setLngLat(at);
      current.shown = at;
      const heading = (fromHeading + turn * ease(t) + 360) % 360;
      current.heading = heading;
      carRef.current?.set({ lng: at[0], lat: at[1], heading, colour, scale: carScale(map.getZoom()), visible: driving, travelled: current.travelled });
      if (t < 1) current.frame = requestAnimationFrame(step);
      else placeAccuracy(map, to, fix.accuracy);
    };
    current.frame = requestAnimationFrame(step);
    // The camera follows the same glide.
    if (!navigatingRef.current && followRef.current !== 'off' && centred.current) {
      const compass = followRef.current === 'compass';
      map.easeTo({ center: to, duration, easing: ease, ...(compass ? { bearing: fix.heading ?? map.getBearing(), pitch: 50 } : {}), essential: true });
    }
  }, [fix, placeAccuracy, navigating]);

  // The first position found: go there, unless something else was asked for.
  const centred = useRef(false);
  const [focus, clearFocus] = useMapFocus();
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fix || centred.current) return;
    centred.current = true;
    if (focus || followRef.current === 'off') return;
    map.flyTo({ center: [fix.lng, fix.lat], zoom: Math.max(map.getZoom(), 15), duration: 1200, essential: true });
  }, [fix, focus]);

  // "Follow on the map": the camera goes with the chosen vehicle each time its position updates.
  const selectedVehicle = selectedVehicleKey ? ((vehicles.data?.data ?? []).find((vehicle, index) => vehicleKey(vehicle, index) === selectedVehicleKey) ?? null) : null;
  useEffect(() => {
    if (!followVehicle) return;
    const map = mapRef.current;
    if (!map || !selectedVehicle || navigatingRef.current) return;
    const at = drawnRef.current.get(selectedVehicleKey ?? '') ?? selectedVehicle.location;
    map.easeTo({ center: [at.lng, at.lat], zoom: Math.max(map.getZoom(), 14), duration: 600, essential: true });
    // From here the animation keeps the camera on the moving body (see the live-motion effect).
  }, [followVehicle]);
  useEffect(() => {
    if (selected?.kind !== 'vehicle') setFollowVehicle(false);
  }, [selected]);
  // Turning a layer off closes the details of what it drew.
  useEffect(() => {
    if ((selected?.kind === 'vehicle' && !layers.transport) || (selected?.kind === 'segment' && !layers.traffic)) setSelected(null);
  }, [selected, layers.transport, layers.traffic]);
  const followThisVehicle = () => {
    tap();
    if (followVehicle) {
      setFollowVehicle(false);
      return;
    }
    setFollow('off');
    setFollowVehicle(true);
  };

  // Refresh (top bar): back to where the traveller is now, following again. Navigation follows by itself.
  useEffect(
    () =>
      onRefresh((fresh) => {
        const map = mapRef.current;
        if (!map || !fresh || navigatingRef.current) return;
        setFollow('follow');
        map.easeTo({ center: [fresh.lng, fresh.lat], zoom: Math.max(map.getZoom(), 15), bearing: 0, pitch: 0, duration: 700, essential: true });
      }),
    [],
  );

  const locate = () => {
    tap();
    const map = mapRef.current;
    if (locationStatus !== 'on' && locationStatus !== 'starting') void retryLocation();
    if (!map || !fix) return;
    const next: Follow = follow === 'off' ? 'follow' : follow === 'follow' ? 'compass' : 'follow';
    setFollowVehicle(false);
    setRiding(false);
    setFollow(next);
    map.easeTo({ center: [fix.lng, fix.lat], zoom: Math.max(map.getZoom(), next === 'compass' ? 16.5 : 15), bearing: next === 'compass' ? (fix.heading ?? map.getBearing()) : 0, pitch: next === 'compass' ? 50 : 0, duration: 700, essential: true });
  };

  // ── Satellite: the photo under the names, when chosen and where there is one ──
  const satellite = settings.mapStyle === 'satellite';
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready === 0) return;
    try {
      applySatellite(map, satellite);
    } catch {
      // the style is still changing; the next load applies it
    }
  }, [ready, satellite]);
  const satelliteWords = satellite ? satelliteNote(fix ? { lng: fix.lng, lat: fix.lat } : null) : null;

  // ── 3D view of a car park: the map tilts and the buildings around it rise ──
  const [view3D, setView3D] = useState<ParkingItem | null>(null);
  const [flatBasemap, setFlatBasemap] = useState(false);
  const show3D = (item: ParkingItem) => {
    tap();
    const map = mapRef.current;
    setSelected(null);
    setFollow('off');
    setFollowVehicle(false);
    setRiding(false);
    setView3D(item);
    if (map) {
      // Closer than the map usually allows, so the bays in the photo can be read and pinched into.
      map.setMaxZoom(CAR_PARK_MAX_ZOOM);
      map.flyTo({ center: [item.facility.location.lng, item.facility.location.lat], ...CAR_PARK_3D_CAMERA, duration: 1400, essential: true });
    }
  };
  const flatten = useCallback(() => {
    const map = mapRef.current;
    const was = view3D;
    setView3D(null);
    if (map) {
      map.easeTo({ pitch: 0, bearing: 0, zoom: Math.min(map.getZoom(), 16.5), duration: 700, essential: true });
      map.setMaxZoom(MAP_MAX_ZOOM);
    }
    if (was) setSelected({ kind: 'parking', id: was.facility.id });
  }, [view3D]);
  const aerial = view3D ? aerialCovers(view3D.facility.location) : false;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready === 0) return;
    try {
      if (map.getLayer(CAR_PARK_3D)) map.removeLayer(CAR_PARK_3D);
      if (map.getLayer(AERIAL_LAYER)) map.removeLayer(AERIAL_LAYER);
      void SATELLITE_LAYER; // the satellite photo is its own layer and stays
      if (map.getLayer(LEVEL_LABEL_LAYER)) map.removeLayer(LEVEL_LABEL_LAYER);
      if (map.getLayer(LEVEL_STACK_LAYER)) map.removeLayer(LEVEL_STACK_LAYER);
      if (!view3D) return;
      // Where the car park reports its levels, a stack of slabs over the pin, each coloured and labelled by its free count: the level to head for.
      const zones = view3D.occupancy?.zones ?? [];
      if (zones.length >= 2) {
        const stack = levelStack(view3D.facility.location, zones, view3D.occupancy?.approximate ?? false);
        const labels = levelLabels(view3D.facility.location, zones, view3D.occupancy?.approximate ?? false);
        const stackSource = map.getSource(LEVEL_STACK_SOURCE) as GeoJSONSource | undefined;
        if (stackSource) stackSource.setData(stack);
        else map.addSource(LEVEL_STACK_SOURCE, { type: 'geojson', data: stack });
        const labelSource = map.getSource(LEVEL_LABEL_SOURCE) as GeoJSONSource | undefined;
        if (labelSource) labelSource.setData(labels);
        else map.addSource(LEVEL_LABEL_SOURCE, { type: 'geojson', data: labels });
        map.addLayer(levelStackLayer());
        const font = styleFont(map.getStyle().layers as Array<{ type: string; layout?: Record<string, unknown> }>);
        if (font) map.addLayer(levelLabelLayer(font));
      }
      // Under the street names, so the labels stay readable on top of the photo and the buildings.
      const beforeLabels = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
      if (aerialCovers(view3D.facility.location)) {
        if (!map.getSource(AERIAL_SOURCE)) map.addSource(AERIAL_SOURCE, aerialSource());
        map.addLayer(aerialLayer(), beforeLabels);
      }
      const source = buildingSource(map.getStyle());
      setFlatBasemap(!source);
      if (!source) return;
      map.addLayer(carParkBuildings(view3D.facility.location, source), beforeLabels);
    } catch {
      // The style is changing; `ready` moves on when it has loaded and this runs again.
    }
  }, [ready, view3D]);
  // Directions, navigation and the phone's back button leave the 3D view.
  useEffect(() => {
    if (view3D && (navigating || directionsOpen)) setView3D(null);
  }, [view3D, navigating, directionsOpen]);
  useEffect(() => (view3D ? onBack(flatten) : undefined), [view3D, flatten]);

  // ── Map layers (re-added after every style load) ─────────────────────────
  // The latest position, read when the accuracy circle is first added; a new position must not draw the layers again.
  const fixRef = useRef(fix);
  fixRef.current = fix;
  /** The traffic answer already on the map, so the same one is not sent again. */
  const drawnFlow = useRef<typeof flow.data>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready === 0) return;
    try {
      drawLayers(map);
    } catch {
      // The map style is changing; `ready` changes when it has loaded and this runs again.
    }
    function drawLayers(map: MapLibreMap) {
    const ensure = (id: string, data: FeatureCollection) => {
      const source = map.getSource(id) as GeoJSONSource | undefined;
      if (source) source.setData(data);
      else map.addSource(id, { type: 'geojson', data });
    };
    // Below the street names, so labels stay readable over traffic colours.
    const beforeLabels = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
    if (!map.getSource('flow') || drawnFlow.current !== flow.data) ensure('flow', {
      type: 'FeatureCollection',
      features: (flow.data?.data.segments ?? []).map((segment) => ({ type: 'Feature', properties: { id: segment.id, level: segment.level, road: segment.roadName }, geometry: { type: 'LineString', coordinates: segment.geometry.map((p) => [p.lng, p.lat]) } })),
    });
    drawnFlow.current = flow.data;
    // The sources exist from the first draw; the animation below keeps their positions moving between reports.
    if (!map.getSource('vehicles')) ensure('vehicles', { type: 'FeatureCollection', features: [] });
    if (!map.getSource('vehicle-bodies')) ensure('vehicle-bodies', { type: 'FeatureCollection', features: [] });
    if (!map.getSource('me-accuracy')) {
      map.addSource('me-accuracy', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'me-accuracy', type: 'fill', source: 'me-accuracy', paint: { 'fill-color': '#2f7cf6', 'fill-opacity': 0.12, 'fill-outline-color': 'rgba(47,124,246,0.45)' } });
      const at = fixRef.current;
      if (at) placeAccuracy(map, [at.lng, at.lat], at.accuracy);
    }
    // The traveller's car, drawn in 3D while driving (see the location effect).
    // Its 3D code is fetched apart from the map's, so the map is up first; the car joins it a moment later.
    if (!map.getLayer(CAR_LAYER)) {
      void import('../carLayer3d').then(({ carLayer3d }) => {
        try {
          if (mapRef.current === map && !map.getLayer(CAR_LAYER)) map.addLayer((carRef.current ??= carLayer3d()));
        } catch {
          // The map was closed or its style changed while the car was fetched: the next draw adds it.
        }
      }, () => undefined);
    }
    const legend = flow.data?.data.legend;
    if (legend && !map.getLayer('flow-FREE_FLOW')) {
      for (const level of LEVELS) {
        const style = legend[level];
        map.addLayer(
          {
            id: `flow-${level}`, type: 'line', source: 'flow', filter: ['==', ['get', 'level'], level],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': style.colour, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 15, 6], ...(style.dash.length ? { 'line-dasharray': style.dash } : {}) },
          },
          beforeLabels,
        );
      }
    }
    // Each service is its kind's icon in its colour (train, metro, bus, ferry, light rail, coach); a faded one is estimated or out of date.
    addVehicleIcons(map);
    // Close up, the service's body: a train 160 m long, a bus 12.5 m, lifted a few metres so it stands up when the map is tilted.
    if (!map.getLayer('vehicle-bodies')) {
      map.addLayer({
        id: 'vehicle-bodies', type: 'fill-extrusion', source: 'vehicle-bodies', minzoom: 13.5,
        paint: { 'fill-extrusion-color': ['get', 'colour'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': 0.3, 'fill-extrusion-opacity': ['case', ['get', 'estimated'], 0.4, 0.92] },
      }, beforeLabels);
    }
    if (!map.getLayer('vehicles')) {
      map.addLayer({
        id: 'vehicles', type: 'symbol', source: 'vehicles',
        layout: {
          'icon-image': ['case', ['get', 'estimated'], ['concat', ['get', 'image'], '-faded'], ['get', 'image']],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 13, 0.8, 16, 1.1],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }
    // The tapped vehicle gets a ring, so it can be told apart from the others.
    if (!map.getLayer('vehicle-selected')) {
      map.addLayer({
        id: 'vehicle-selected', type: 'circle', source: 'vehicles', filter: ['==', ['get', 'key'], ''],
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 9, 15, 14], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#2f7cf6', 'circle-stroke-width': 3 },
      });
    }
    map.setFilter('vehicle-selected', ['==', ['get', 'key'], selectedVehicleKey ?? '']);
    const visible = (on: boolean) => (on ? 'visible' : 'none');
    for (const level of LEVELS) if (map.getLayer(`flow-${level}`)) map.setLayoutProperty(`flow-${level}`, 'visibility', visible(layers.traffic));
    map.setLayoutProperty('vehicles', 'visibility', visible(layers.transport));
    map.setLayoutProperty('vehicle-bodies', 'visibility', visible(layers.transport));
    map.setLayoutProperty('vehicle-selected', 'visibility', visible(layers.transport));
    }
  }, [ready, flow.data, vehicles.data, layers.traffic, layers.transport, placeAccuracy, selectedVehicleKey, modesKey]);

  // ── Road signs close up: traffic lights (official in NSW), stop and give way signs, crossings, roundabouts, humps ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready === 0) return;
    let shownKey = '';
    const draw = async () => {
      if (map.getZoom() < SIGNS_MIN_ZOOM - 0.5) return;
      const bounds = map.getBounds();
      const cells = cellsInView(bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth());
      // On a guided drive only the driver's own signs show: those on the route and still ahead.
      const own = guidedSigns.list;
      if (!own && !cells.length) return;
      const answers = own ? [own] : await Promise.all(cells.map((cell) => signsInCell(cell.x, cell.y)));
      const key = own ? `own:${own.map((sign) => sign.id).join(',')}` : cells.map((cell, index) => `${cellKey(cell.x, cell.y)}:${answers[index]?.length ?? '-'}`).join('|');
      if (key === shownKey && map.getSource('road-signs')) return;
      shownKey = key;
      const data: FeatureCollection = {
        type: 'FeatureCollection',
        features: answers.flatMap((signs) => signs ?? []).map((sign) => ({ type: 'Feature', properties: { kind: sign.kind }, geometry: { type: 'Point', coordinates: [sign.lng, sign.lat] } })),
      };
      try {
        addSignIcons(map);
        const source = map.getSource('road-signs') as GeoJSONSource | undefined;
        if (source) source.setData(data);
        else map.addSource('road-signs', { type: 'geojson', data });
        if (!map.getLayer('road-signs')) {
          map.addLayer({
            id: 'road-signs', type: 'symbol', source: 'road-signs', minzoom: SIGNS_MIN_ZOOM,
            layout: {
              'icon-image': ['concat', 'road-sign-', ['get', 'kind']],
              'icon-size': ['interpolate', ['linear'], ['zoom'], SIGNS_MIN_ZOOM, 0.85, 17, 1.15, 19, 1.4],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
          });
        }
      } catch {
        // The style is changing; this runs again when it has loaded.
      }
    };
    const onMove = () => void draw();
    map.on('moveend', onMove);
    addEventListener(GUIDED_SIGNS_EVENT, onMove);
    void draw();
    return () => {
      map.off('moveend', onMove);
      removeEventListener(GUIDED_SIGNS_EVENT, onMove);
    };
  }, [ready]);

  // ── Live motion: between reports each service is moved on at its reported speed and heading, about 12 times a second ──
  const drawnRef = useRef<Map<string, Point>>(new Map());
  const onBoardKey = onBoard?.vehicleKey ?? null;
  const followVehicleRef = useRef(followVehicle);
  followVehicleRef.current = followVehicle;
  const selectedVehicleKeyRef = useRef(selectedVehicleKey);
  selectedVehicleKeyRef.current = selectedVehicleKey;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready === 0) return;
    const list = (layers.transport ? (vehicles.data?.data ?? []).filter((vehicle) => shownModes.includes(vehicle.mode)) : []).map((vehicle, index) => ({ key: vehicleKey(vehicle, index), vehicle }));
    if (!list.length) {
      drawnRef.current = new Map();
      ridingRef.current = false;
      dot.current?.element.classList.remove('riding');
      try {
        (map.getSource('vehicles') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
        (map.getSource('vehicle-bodies') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
      } catch {
        // style changing
      }
      return;
    }
    let frame = 0;
    let last = performance.now();
    const draw = (at: number) => {
      frame = requestAnimationFrame(draw);
      // About 12 frames a second is smooth enough and easy on the battery.
      if (at - last < 80 || document.visibilityState === 'hidden') return;
      const elapsed = at - last;
      last = at;
      const now = Date.now();
      const drawn = stepDrawn(drawnRef.current, list, now, elapsed);
      drawnRef.current = drawn;
      const points: FeatureCollection = { type: 'FeatureCollection', features: [] };
      const bodies: FeatureCollection = { type: 'FeatureCollection', features: [] };
      let riding: Point | null = null;
      let ridingKey: string | null = null;
      for (const { key, vehicle } of list) {
        const here = drawn.get(key)!;
        const estimated = vehicle.positionSource === 'ESTIMATED' || vehicle.state !== 'LIVE';
        points.features.push({ type: 'Feature', properties: { key, colour: modeColour(vehicle.mode), mode: vehicle.mode, image: vehicleImage(vehicle.mode), estimated, label: vehicle.label }, geometry: { type: 'Point', coordinates: [here.lng, here.lat] } });
        bodies.features.push({ type: 'Feature', properties: { key, colour: modeColour(vehicle.mode), height: BODY[vehicle.mode].height, estimated }, geometry: { type: 'Polygon', coordinates: [bodyRing(here, vehicle.bearing, vehicle.mode)] } });
        if (onBoardKey && vehicleKeyOf(vehicle) === onBoardKey) {
          riding = here;
          ridingKey = key;
        }
      }
      try {
        (map.getSource('vehicles') as GeoJSONSource | undefined)?.setData(points);
        (map.getSource('vehicle-bodies') as GeoJSONSource | undefined)?.setData(bodies);
      } catch {
        return; // the style is changing; the next frame tries again
      }
      // The traveller on board rides the service: the blue dot sits on its drawn body.
      ridingRef.current = riding !== null;
      if (riding && dot.current) {
        dot.current.marker.setLngLat([riding.lng, riding.lat]);
        dot.current.shown = [riding.lng, riding.lat];
        dot.current.element.classList.add('riding');
      } else dot.current?.element.classList.remove('riding');
      // Following a service keeps the camera on its moving body, not on its last report.
      const followed = followVehicleRef.current ? selectedVehicleKeyRef.current : ridingWantedRef.current ? ridingKey : null;
      if (followed && drawn.has(followed) && !navigatingRef.current) {
        const centre = drawn.get(followed)!;
        map.jumpTo({ center: [centre.lng, centre.lat] });
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [ready, vehicles.data, layers.transport, modesKey, onBoardKey]);

  /** Follow the service the traveller is on board, from behind and above, the way a ride feels; again to stop. */
  const rideAlong = () => {
    const map = mapRef.current;
    if (!map || !onBoardKey) return;
    tap();
    if (riding) {
      setRiding(false);
      return;
    }
    const entry = (vehicles.data?.data ?? []).map((vehicle, index) => ({ key: vehicleKey(vehicle, index), vehicle })).find(({ vehicle }) => vehicleKeyOf(vehicle) === onBoardKey);
    if (!entry) return;
    if (!layers.transport) setLayers((current) => ({ ...current, transport: true }));
    setFollow('off');
    setFollowVehicle(false);
    setSelected(null);
    setRiding(true);
    const at = drawnRef.current.get(entry.key) ?? entry.vehicle.location;
    map.easeTo({ center: [at.lng, at.lat], zoom: 16.5, pitch: 58, bearing: entry.vehicle.bearing ?? map.getBearing(), duration: 900, essential: true });
  };
  // The ride ends with the trip, or when the Transport layer goes off.
  useEffect(() => {
    if (!onBoardKey || !layers.transport) setRiding(false);
  }, [onBoardKey, layers.transport]);

  // ── Taps on what MoveAU draws in the map itself: vehicles and traffic speeds ──
  // Markers (parking, fuel, incidents, you) are buttons with their own taps. A tap on empty map closes the details.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready === 0) return;
    const tappable = () => ['vehicles', ...LEVELS.map((level) => `flow-${level}`)].filter((id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
    const onClick = (event: MapMouseEvent) => {
      // Directions has its own taps (choosing another route); navigation keeps the map clear.
      if (navigatingRef.current || directionsOpenRef.current) return;
      if ((event.originalEvent?.target as Element | null)?.closest?.('.maplibregl-marker')) return;
      const { x, y } = event.point;
      // A finger is wider than a dot: look 16 px around the tap and take the nearest.
      const pad = 16;
      const layerIds = tappable();
      const hits = layerIds.length ? map.queryRenderedFeatures([[x - pad, y - pad], [x + pad, y + pad]], { layers: layerIds }) : [];
      const distance = (feature: (typeof hits)[number]) => {
        if (feature.geometry.type !== 'Point') return pad * 2;
        const at = map.project(feature.geometry.coordinates as [number, number]);
        return Math.hypot(at.x - x, at.y - y);
      };
      const vehicle = hits.filter((feature) => feature.layer.id === 'vehicles').sort((a, b) => distance(a) - distance(b))[0];
      if (vehicle) {
        tap();
        setFollowVehicle(false);
        setSelected({ kind: 'vehicle', key: String(vehicle.properties?.key ?? '') });
        return;
      }
      const segment = hits.find((feature) => feature.layer.id.startsWith('flow-'));
      if (segment) {
        tap();
        setSelected({ kind: 'segment', id: String(segment.properties?.id ?? '') });
        return;
      }
      setSelected(null);
    };
    // A pointer over something tappable, on a computer.
    const onMove = (event: MapMouseEvent) => {
      const layerIds = tappable();
      const over = layerIds.length ? map.queryRenderedFeatures([[event.point.x - 4, event.point.y - 4], [event.point.x + 4, event.point.y + 4]], { layers: layerIds }).length > 0 : false;
      map.getCanvas().style.cursor = over ? 'pointer' : '';
    };
    map.on('click', onClick);
    map.on('mousemove', onMove);
    return () => {
      map.off('click', onClick);
      map.off('mousemove', onMove);
    };
  }, [ready]);

  // ── Markers: accessible buttons, with text and pattern as well as colour ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of markers.current.parking) marker.remove();
    markers.current.parking = [];
    if (!layers.parking || bays !== 'standard' || navigating) return;
    for (const item of parking.data?.data ?? []) {
      const element = button(`pin ${item.indicator.tone} ${item.indicator.pattern}${item.facility.totalSpaces === 1 ? ' bay' : ''}`, `${item.facility.name}: ${item.indicator.description}`, () => setSelected({ kind: 'parking', id: item.facility.id }));
      // A single sensed bay (Melbourne's street sensors) reads as a bay, free or taken, not as a car park with one space.
      element.textContent = item.facility.totalSpaces === 1 ? (item.indicator.tone === 'available' ? 'free' : item.indicator.tone === 'full' ? 'taken' : '?') : item.indicator.label;
      markers.current.parking.push(new Marker({ element, anchor: 'bottom' }).setLngLat([item.facility.location.lng, item.facility.location.lat]).addTo(map));
    }
  }, [parking.data, layers.parking, bays, navigating, ready]);

  // Accessible bays: a blue pin with the wheelchair symbol and the number of bays mapped ("?" when not mapped). Never a free count.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of markers.current.accessible) marker.remove();
    markers.current.accessible = [];
    if (!layers.parking || bays !== 'accessible' || navigating) return;
    for (const spot of accessible.data?.data ?? []) {
      const count = spot.bays === null ? 'some' : String(spot.bays);
      const element = button('pin accessible solid', `${spot.name}: ${count} accessible ${spot.bays === 1 ? 'bay' : 'bays'} mapped, no live count`, () => setSelected({ kind: 'accessible', spot }));
      element.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM10.5 8v6h6l3 5M10.5 10.5h5M9 11.5a5 5 0 1 0 6.5 6.5"/></svg>`;
      element.append(spot.bays === null ? '?' : String(spot.bays));
      markers.current.accessible.push(new Marker({ element, anchor: 'bottom' }).setLngLat([spot.location.lng, spot.location.lat]).addTo(map));
    }
  }, [accessible.data, layers.parking, bays, navigating, ready]);

  // While driving with fuel shown: the cheapest station around (after the detour) is suggested once, for 15 seconds,
  // each time a different one becomes the cheapest. Nothing is said aloud; it is there to glance at.
  const [fuelTip, setFuelTip] = useState<RankedStation | null>(null);
  const tipShown = useRef<string | null>(null);
  useEffect(() => {
    if (!navigating || !wantFuel) {
      setFuelTip(null);
      if (!navigating) tipShown.current = null;
      return;
    }
    const best = fuel.data?.data.stations[0];
    if (!best || best.stationId === tipShown.current) return;
    tipShown.current = best.stationId;
    setFuelTip(best);
  }, [navigating, wantFuel, fuel.data]);
  useEffect(() => {
    if (!fuelTip) return;
    const timer = setTimeout(() => setFuelTip(null), 15_000);
    return () => clearTimeout(timer);
  }, [fuelTip]);
  const addFuelStop = (station: { name: string; location: { lng: number; lat: number } }) => {
    sendCommand({ type: 'stop', place: { name: station.name, address: '', location: station.location, kind: 'fuel' } });
  };
  const addChargerStop = (charger: EvCharger) => {
    sendCommand({ type: 'stop', place: { name: charger.name, address: charger.address, location: charger.location, kind: 'ev' } });
  };
  const cheapestIds = useMemo(() => new Set((fuel.data?.data.stations ?? []).slice(0, 3).map((station) => station.stationId)), [fuel.data]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of markers.current.fuel) marker.remove();
    markers.current.fuel = [];
    // Fuel stays on the map while driving, so the cheapest around can be seen by zooming out.
    if (!wantFuel) return;
    for (const item of fuelStations.data?.data ?? []) {
      const price = item.prices.find((entry) => entry.fuelType === settings.fuelType)?.current;
      if (!price) continue;
      const cheap = cheapestIds.has(item.station.id);
      const element = button(`fuel-pin${cheap ? ' cheap' : ''}`, `${item.station.name}: ${settings.fuelType} ${price.centsPerLitre} cents per litre${cheap ? ', among the cheapest after detour' : ''}`, () => setSelected({ kind: 'fuel', item }));
      const small = document.createElement('small');
      small.textContent = cheap ? `${settings.fuelType} ★` : settings.fuelType;
      element.append(small, document.createTextNode(price.centsPerLitre.toFixed(1)));
      markers.current.fuel.push(new Marker({ element, anchor: 'bottom' }).setLngLat([item.station.location.lng, item.station.location.lat]).addTo(map));
    }
  }, [fuelStations.data, wantFuel, settings.fuelType, cheapestIds, ready]);

  // EV chargers that suit the car, coloured by price: green the cheapest, amber middling, red the dearest, grey not listed.
  // Each pin shows the most power (a bolt from 50 kW, fast DC) and the price per kWh.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of markers.current.ev) marker.remove();
    markers.current.ev = [];
    if (!wantChargers) return;
    // Cheapest last, so the cheapest are drawn on top.
    for (const charger of [...suitedChargers].reverse()) {
      const tier = chargerTiers.get(charger.id) ?? 'unknown';
      const kw = charger.maxKw !== null ? `${Math.round(charger.maxKw)} kW` : 'kW ?';
      const fast = charger.maxKw !== null && charger.maxKw >= FAST_KW;
      // A price too old to rely on is not put on the map as if it were today's.
      const old = priceIsStale(charger);
      const price = old ? '$ ?' : evPinPrice(charger.price);
      const words = `${charger.name}: ${charger.maxKw !== null ? `up to ${Math.round(charger.maxKw)} kilowatts${fast ? ', fast charging' : ''}` : 'power not listed'}, ${old ? 'price not confirmed' : price === '—' ? 'price not listed' : price}`;
      const element = button(`ev-pin ${tier}`, words, () => setSelected({ kind: 'ev', item: charger }));
      const small = document.createElement('small');
      small.textContent = fast ? `⚡ ${kw}` : kw;
      element.append(small, document.createTextNode(price));
      markers.current.ev.push(new Marker({ element, anchor: 'bottom' }).setLngLat([charger.location.lng, charger.location.lat]).addTo(map));
    }
  }, [suitedChargers, chargerTiers, wantChargers, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of markers.current.incidents) marker.remove();
    markers.current.incidents = [];
    if (!layers.traffic) return;
    for (const incident of incidents.data?.data ?? []) {
      if (incident.ended) continue;
      const kind = incident.isClosure ? 'closure' : incident.category === 'roadworks' ? 'roadworks' : '';
      const element = button(`incident-pin ${kind}`, incident.title, () => setSelected({ kind: 'incident', item: incident }));
      const span = document.createElement('span');
      span.textContent = incident.isClosure ? 'X' : (INCIDENT_SYMBOL[incident.category] ?? '!');
      element.append(span);
      markers.current.incidents.push(new Marker({ element }).setLngLat([incident.location.lng, incident.location.lat]).addTo(map));
    }
  }, [incidents.data, layers.traffic, ready]);

  // Switching the kind of bay on the Dashboard tab closes the details of the other kind.
  useEffect(() => {
    setSelected((current) => ((bays === 'standard' && current?.kind === 'accessible') || (bays === 'accessible' && current?.kind === 'parking') ? null : current));
  }, [bays]);

  // A place picked in Ask MoveAU or Saved: fly there, make sure its layer is on, and open its details once the data is in.
  // The first data in is often still for the old part of the map, so the place is looked for until it is found, the
  // traveller opens something else, or FOCUS_WAIT_MS has passed (it may be gone).
  const flownTo = useRef<typeof focus>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    if (!focus) return;
    const timer = setTimeout(clearFocus, FOCUS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [focus, clearFocus]);
  useEffect(() => {
    if (!focus) return;
    const map = mapRef.current;
    if (flownTo.current !== focus) {
      // Once for each place: data arriving while it waits must not pull the map back.
      const layer: LayerKey = focus.kind === 'incident' ? 'traffic' : focus.kind === 'ev' ? 'fuel' : focus.kind;
      if (!layers[layer]) setLayers((current) => ({ ...current, [layer]: true }));
      setFollow('off');
      setSelected(null);
      map?.flyTo({ center: [focus.location.lng, focus.location.lat], zoom: Math.max(map.getZoom(), 14.5), essential: true });
      if (map) flownTo.current = focus;
    } else if (selectedRef.current || directionsOpenRef.current) {
      clearFocus();
      return;
    }
    if (focus.kind === 'parking') {
      setSelected({ kind: 'parking', id: focus.id });
    } else if (focus.kind === 'ev') {
      const item = evChargers.data?.data.chargers.find((entry) => entry.id === focus.id);
      if (!item) return;
      setSelected({ kind: 'ev', item });
    } else if (focus.kind === 'fuel') {
      const item = fuelStations.data?.data.find((entry) => entry.station.id === focus.id);
      if (!item) return;
      setSelected({ kind: 'fuel', item });
    } else {
      const item = incidents.data?.data.find((entry) => entry.id === focus.id);
      if (!item) return;
      setSelected({ kind: 'incident', item });
    }
    clearFocus();
  }, [focus, ready, fuelStations.data, evChargers.data, incidents.data, layers, clearFocus]);

  // "Where to?" on another screen opens Directions here.
  const [directionsWanted, clearDirectionsWanted] = useDirectionsRequest();
  useEffect(() => {
    if (!directionsWanted) return;
    clearDirectionsWanted();
    setSelected(null);
    setDestination(directionsWanted.to);
    setDirectionsOpen(true);
  }, [directionsWanted, clearDirectionsWanted]);

  // The Android back button closes the details sheet first.
  useEffect(() => (selected ? onBack(() => setSelected(null)) : undefined), [selected]);

  const directionsTo = (place: Place) => {
    setSelected(null);
    setDestination(place);
    setDirectionsOpen(true);
  };
  const openDirections = () => {
    tap();
    setSelected(null);
    setDestination(null);
    setDirectionsOpen(true);
  };

  const onNavigating = useCallback((on: boolean) => {
    setNavigating(on);
    // While navigating, the map has the whole screen: the Ask bar and tabs step aside (styles.css).
    document.documentElement.classList.toggle('navigating', on);
    if (!on) setFollow('follow');
  }, []);
  const onPreview = useCallback(() => setFollow('off'), []);
  const closeDirections = useCallback(() => {
    setDirectionsOpen(false);
    setDestination(null);
  }, []);

  // Data that has not arrived yet is said calmly; it is retried by itself and recorded for "Send report".
  const waiting = [parking, accessible, fuelStations, evChargers, incidents, vehicles].some((query) => query.error && !query.data);
  const accessibleNote = layers.parking && bays === 'accessible' && !navigating
    ? accessible.error && !accessible.data
      ? accessible.error
      : accessible.data && accessible.data.data.length === 0
        ? 'No accessible bays are mapped in this part of the map. Zoom out or move the map.'
        : accessible.data
          ? 'Accessible bays from OpenStreetMap: where they are, not whether one is free.'
          : null
    : null;
  const legend = flow.data?.data.legend;
  const hasFlow = (flow.data?.data.segments.length ?? 0) > 0;
  const selectedSegment = selected?.kind === 'segment' ? ((flow.data?.data.segments ?? []).find((segment) => segment.id === selected.id) ?? null) : null;
  const followLabel = follow === 'off' ? 'Show my location' : follow === 'follow' ? 'Turn the map with me' : 'Keep north up';

  return (
    <div className={`map-page${navigating ? ' navigating' : ''}`}>
      <div ref={container} className="map" role="region" aria-label="Map with your location, parking, fuel, traffic and transport" />
      {mapUnavailable ? (
        <div className="map-unavailable">
          <div className="card" role="status">
            <p className="section-label">Map</p>
            <h2 style={{ fontSize: 19, margin: '4px 0 8px' }}>The map could not start</h2>
            <p className="muted">The phone did not give the map its graphics (WebGL2) just now. This is often brief: try again, or close and reopen MoveAU. Public transport trips and your history still work.</p>
            <button type="button" className="btn-primary" style={{ marginTop: 12, marginRight: 8 }} onClick={() => { setMapUnavailable(false); setMapAttempt((value) => value + 1); }}>
              Try again
            </button>
            <a className="btn-outline" href="#trips" style={{ display: 'inline-block', marginTop: 12 }}>
              Plan by public transport
            </a>
          </div>
        </div>
      ) : null}

      {!navigating && !directionsOpen ? (
        <div className="map-top">
          <div className="map-search-row">
            <button type="button" className="map-search glass" onClick={openDirections}>
              <Icon name="search" />
              <span>Where to?</span>
            </button>
            <VoiceCommand settings={settings} update={onSettings} navigating={false} />
          </div>
          <div className="map-chips" role="toolbar" aria-label="Show on the map">
            {LAYER_KEYS.map((key) => (
              <button key={key} type="button" className="chip glass" aria-pressed={layers[key]} onClick={() => { tap(); toggleLayer(key); }}>
                <Icon name={key === 'fuel' && settings.vehicleKind === 'electric' ? 'ev' : LAYER_ICONS[key]} />
                {key === 'fuel' ? energyLabel(settings.vehicleKind) : LAYER_LABELS[key]}
              </button>
            ))}
            {waiting ? <span className="chip glass calm" role="status">Updating live data…</span> : null}
          </div>
          {satelliteWords ? <div className="map-note-inline glass" role="status">{satelliteWords}</div> : null}
          {share ? (
            <div className="map-note-inline glass onboard-note sharing-note" role="status">
              <span className="live-dot" aria-hidden="true" />
              <span>Sharing your live location until {new Date(share.endsAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}</span>
              <button type="button" className="link-btn" onClick={() => { tap(); setSelected({ kind: 'share' }); }}>Manage</button>
            </div>
          ) : null}
          {onBoard ? (
            <div className="map-note-inline glass onboard-note" role="status">
              <Icon name={onBoard.mode === 'replacement_bus' ? 'bus' : onBoard.mode} />
              <span>You're on board {onBoard.label ?? modeName(onBoard.mode)}{onBoard.speedKmh !== null ? ` · ${onBoard.speedKmh} km/h` : ''}</span>
              <button type="button" className="link-btn" onClick={rideAlong} aria-pressed={riding}>{riding ? 'Riding along · stop' : 'Ride along'}</button>
            </div>
          ) : null}
          {layers.parking ? (
            <div className="map-chips mode-chips" role="radiogroup" aria-label="Which parking bays to show">
              <button type="button" className="chip glass small" role="radio" aria-checked={bays === 'standard'} aria-pressed={bays === 'standard'} onClick={() => { tap(); saveLayers({ bays: 'standard' }); }}>
                <Icon name="parking" /> Standard bays
              </button>
              <button type="button" className="chip glass small" role="radio" aria-checked={bays === 'accessible'} aria-pressed={bays === 'accessible'} onClick={() => { tap(); saveLayers({ bays: 'accessible' }); }}>
                <Icon name="accessible" /> Accessible bays
              </button>
            </div>
          ) : null}
          {accessibleNote ? <div className="map-note-inline glass" role="status">{accessibleNote}</div> : null}
          {layers.transport ? (
            <div className="map-chips mode-chips" role="toolbar" aria-label="Kinds of transport to show">
              {MAP_MODES.map((entry) => (
                <button key={entry.mode} type="button" className="chip glass small" aria-pressed={settings.transitModes.includes(entry.mode)} onClick={() => toggleMode(entry.mode)}>
                  <span className="mode-dot" style={{ background: entry.colour }} aria-hidden="true" />
                  {entry.label}
                </button>
              ))}
            </div>
          ) : null}
          {layers.transport && vehicleNote ? <div className="map-note-inline glass" role="status">{vehicleNote}</div> : null}
          {layers.transport && !shownModes.length ? <div className="map-note-inline glass" role="status">Choose at least one kind of transport to show.</div> : null}
        </div>
      ) : null}

      {!navigating ? (
        <div className={`map-fabs${directionsOpen ? ' raised' : ''}${toolsOpen ? ' open' : ''}`}>
          {/* With Directions open the panel covers the lower map: the microphone goes first so it is never hidden. */}
          {directionsOpen ? <VoiceCommand settings={settings} update={onSettings} navigating={false} /> : null}
          {Math.abs(bearing) > 1 ? (
            <button type="button" className="fab glass" aria-label="Point the map north" onClick={() => mapRef.current?.easeTo({ bearing: 0, pitch: 0, duration: 500 })}>
              <span className="compass-needle" style={{ transform: `rotate(${-bearing}deg)` }} aria-hidden="true">▲</span>
            </button>
          ) : null}
          {toolsOpen ? (
            <div className="map-tools-menu glass" role="menu" aria-label="Map tools">
              {!directionsOpen ? <button type="button" role="menuitem" className={`map-tool${share ? ' on' : ''}`} aria-pressed={share !== null} onClick={() => { tap(); setToolsOpen(false); setSelected({ kind: 'share' }); }}>
                <Icon name="share" /> <span>Share live location</span>
              </button> : null}
              <button type="button" role="menuitem" className={`map-tool${satellite ? ' on' : ''}`} aria-pressed={satellite} onClick={() => { tap(); onSettings({ mapStyle: satellite ? 'light' : 'satellite' }); }}>
                <Icon name="layers" /> <span>{satellite ? 'Street map' : 'Satellite'}</span>
              </button>
              <button type="button" role="menuitem" className={`map-tool${simOn ? ' on' : ''}`} aria-pressed={simOn} title={simOn ? 'Simulator on: tap to go live' : 'Simulator off: tap to test'} onClick={() => { tap(); if (!simOn) setLegendOpen(false); setSimulatorOn(!simOn); }}>
                <span className="sim-fab-text">SIM</span> <span>{simOn ? 'Simulator on' : 'Drive simulator'}</span>
              </button>
              <button type="button" role="menuitem" className={`map-tool locate ${follow}`} aria-pressed={follow !== 'off'} onClick={() => { setToolsOpen(false); locate(); }}>
                <Icon name={follow === 'compass' ? 'compass' : 'locate'} /> <span>{followLabel}</span>
              </button>
            </div>
          ) : null}
          <button type="button" className="map-tools-btn glass" aria-expanded={toolsOpen} aria-haspopup="menu" onClick={() => { tap(); setToolsOpen((open) => !open); }}>
            <Icon name="menu" /> Map tools
          </button>
        </div>
      ) : (
        <>
          <VoiceCommand settings={settings} update={onSettings} navigating />
          <button
            type="button"
            className={`fab nav-fuel${layers.fuel ? ' on' : ''}`}
            aria-pressed={layers.fuel}
            aria-label={`${layers.fuel ? 'Hide' : 'Show'} ${settings.vehicleKind === 'electric' ? 'chargers' : settings.vehicleKind === 'hybrid' ? 'fuel and chargers' : 'fuel prices'} on the map`}
            onClick={() => {
              tap();
              setLayers((current) => ({ ...current, fuel: !current.fuel }));
              setFuelTip(null);
            }}
          >
            <Icon name={settings.vehicleKind === 'electric' ? 'ev' : 'fuel'} />
          </button>
          {fuelTip ? (
            <div className="nav-fuel-tip glass" role="status" aria-live="polite">
              <div className="nav-fuel-tip-main">
                <strong>Cheapest {settings.fuelType}</strong>
                <span className="nav-fuel-tip-price">
                  {fuelTip.centsPerLitre.toFixed(1)}¢ · {fuelTip.detourKm < 0.1 ? 'on your way' : `${fuelTip.detourKm.toFixed(1)} km off`}
                </span>
                <span>{fuelTip.name}</span>
              </div>
              <button type="button" className="btn-primary" onClick={() => { tap(); addFuelStop({ name: fuelTip.name, location: fuelTip.location }); setFuelTip(null); }}>
                Add stop
              </button>
              <button type="button" className="btn-outline" aria-label="Dismiss" onClick={() => { tap(); setFuelTip(null); }}>
                <Icon name="close" />
              </button>
            </div>
          ) : null}
        </>
      )}

      {view3D && !navigating && !directionsOpen ? (
        <section className="map-3d-panel glass" aria-label="Aerial view of the car park">
          <div className="card-title" style={{ marginBottom: 2 }}>
            <div>
              <p className="section-label">{aerial ? 'Aerial view' : '3D view'}</p>
              <h2 style={{ fontSize: 16 }}>{view3D.facility.name}</h2>
            </div>
            <button type="button" className="btn-outline small" onClick={() => { tap(); flatten(); }}>
              Flat view
            </button>
          </div>
          {view3D.occupancy?.zones?.length && headFor(view3D.occupancy.zones, view3D.occupancy.approximate) ? (
            <p className="head-for"><Icon name="parking" /> {headFor(view3D.occupancy.zones, view3D.occupancy.approximate)}</p>
          ) : null}
          {view3D.occupancy?.zones?.length ? (
            <Levels zones={view3D.occupancy.zones} compact />
          ) : view3D.occupancy && view3D.occupancy.available !== null ? (
            <p className="muted"><strong>{view3D.occupancy.approximate ? '~' : ''}{view3D.occupancy.available} free</strong> of {view3D.occupancy.capacity ?? '?'} right now, for the whole car park.</p>
          ) : null}
          <p className="faint">
            {aerial
              ? 'Pinch to zoom in on the bays. The stack over the pin is each level with its free count (the greenest is the one to head for). The photo is NSW Spatial Services aerial imagery (not live): it shows the layout and the bays, not which bay is free right now, because no source counts single bays here.'
              : flatBasemap
                ? 'No aerial photo is available for this area yet, and this map style has no building shapes to lift.'
                : 'No aerial photo is available for this area yet; the buildings around the pin are lifted from the map data instead.'}
          </p>
        </section>
      ) : null}

      {locationStatus === 'denied' && !simOn && !navigating && !directionsOpen ? (
        <div className="map-note glass" role="status">
          Location is off for MoveAU, so the map can't show where you are.{' '}
          <button type="button" className="link-btn" onClick={() => void retryLocation()}>
            Try again
          </button>{' '}
          or allow it in the phone's Settings.
        </div>
      ) : null}

      {!navigating && !directionsOpen ? (
        <button type="button" className={`map-live glass${refreshState.refreshing ? ' spinning' : ''}`} onClick={() => { tap(); void refreshAll(); }} aria-busy={refreshState.refreshing} aria-label="Refresh the map's live data">
          <span>{dataMode === null ? 'Connecting to live data…' : refreshState.refreshing ? 'Updating…' : `${dataMode === 'live' ? 'Live' : 'Sample data'}. Updated ${agoWords(refreshState.doneAt ?? STARTED_AT, nowTick)}`}</span>
          <Icon name="refresh" />
        </button>
      ) : null}
      {!navigating && !directionsOpen ? (
        <aside className={`legend glass${legendOpen ? ' open' : ''}`} aria-label="Map key">
          <button type="button" className="legend-toggle" onClick={() => { tap(); setLegendOpen((open) => !open); }} aria-expanded={legendOpen}>
            Map key{legendOpen ? ' −' : ''}
          </button>
          {legendOpen ? (
            <div className="legend-body">
              <p className="legend-hint">Tap anything on the map for details.</p>
              <div className="legend-row"><span className="pin available solid">P 124</span> spaces reported free</div>
              <div className="legend-row"><span className="pin limited solid">P ~20</span> almost full (under 10%)</div>
              <div className="legend-row"><span className="pin full solid">P FULL</span> reported full</div>
              <div className="legend-row"><span className="pin unknown outline">P ?</span> unknown <span className="pin unknown dotted">P ?</span> out of date</div>
              <div className="legend-row"><span className="pin accessible solid"><Icon name="accessible" /> 6</span> accessible bays mapped (no live count)</div>
              <div className="legend-row"><span className="pin available solid bay">free</span> <span className="pin full solid bay">taken</span> one sensed street bay (Melbourne)</div>
              <div className="legend-row"><span className="fuel-pin legend-sample"><small>fuel</small>¢/L</span> price, cents a litre <span className="fuel-pin legend-sample cheap"><small>★</small>¢/L</span> cheapest after the detour</div>
              <div className="legend-row legend-ev"><span className="legend-pair"><span className="ev-pin legend-sample cheap"><small>⚡ 75 kW</small>39¢</span> cheapest charging</span> <span className="legend-pair"><span className="ev-pin legend-sample mid"><small>kW</small>¢</span> <span className="ev-pin legend-sample dear"><small>kW</small>¢</span> dearer</span> <span className="legend-pair"><span className="ev-pin legend-sample unknown"><small>kW</small>—</span> price not listed</span></div>
              <div className="legend-row legend-signs"><span className="legend-pair"><img src={signImageUrl('signals')} alt="" /> lights</span> <span className="legend-pair"><img src={signImageUrl('stop')} alt="" /> stop</span> <span className="legend-pair"><img src={signImageUrl('give_way')} alt="" /> give way</span> <span className="legend-pair"><img src={signImageUrl('crossing')} alt="" /> <span>crossing (zoom in; lights in NSW from Transport for NSW, other signs from OpenStreetMap)</span></span></div>
              <div className="legend-row"><span className="incident-pin small"><span>!</span></span> crash or hazard <span className="incident-pin small roadworks"><span>RW</span></span> roadworks</div>
              <div className="legend-row legend-modes">
                {MAP_MODES.map((entry) => (
                  <span key={entry.mode}><span className="vehicle-dot" style={{ background: entry.colour, color: entry.mode === 'train' ? '#1a1200' : '#fff' }} aria-hidden="true"><Icon name={entry.mode} /></span> {entry.label}</span>
                ))}
              </div>
              <div className="legend-row"><span className="vehicle-dot" aria-hidden="true"><Icon name="train" /></span> live position <span className="vehicle-dot faded" aria-hidden="true"><Icon name="train" /></span> estimated or out of date</div>
              {legend && hasFlow
                ? LEVELS.map((level) => (
                    <div className="legend-row" key={level}>
                      <span className="swatch" style={{ borderColor: legend[level].colour, borderTopStyle: legend[level].dash.length ? 'dashed' : 'solid' }} />
                      <span aria-hidden="true">{legend[level].symbol}</span> {legend[level].label}
                    </div>
                  ))
                : null}
              <div className="legend-row"><span className="me-dot static" aria-hidden="true"><span className="me-core" /></span> you, with how sure the phone is of it</div>
            </div>
          ) : null}
        </aside>
      ) : null}

      {selected && ((!navigating && !directionsOpen) || selected.kind === 'fuel' || selected.kind === 'ev') ? (
        // A fuel station's card also opens over a trip: planning one, or driving it (the trip panel counts as open then too).
        <div className={`sheet glass${navigating || directionsOpen ? ' over-trip' : ''}`} role="dialog" aria-label="Details">
          <span className="grabber" aria-hidden="true" />
          {selected.kind === 'parking' ? (
            <FacilitySheet
              id={selected.id}
              onClose={() => setSelected(null)}
              saved={isSaved(selected.id)}
              onToggleSave={(item: ParkingItem) => savedToggle({ id: item.facility.id, kind: 'car_park', name: item.facility.name, location: item.facility.location })}
              onDirections={(item: ParkingItem) => directionsTo({ name: item.facility.name, address: item.facility.address ?? '', location: item.facility.location, kind: 'parking' })}
              on3D={show3D}
            />
          ) : selected.kind === 'accessible' ? (
            <AccessibleSheet
              spot={selected.spot}
              onClose={() => setSelected(null)}
              onDirections={() => directionsTo({ name: selected.spot.name, address: '', location: selected.spot.location, kind: 'parking' })}
            />
          ) : selected.kind === 'fuel' ? (
            <FuelSheet
              item={selected.item}
              fuelType={settings.fuelType}
              onClose={() => setSelected(null)}
              saved={isSaved(selected.item.station.id)}
              onToggleSave={() => savedToggle({ id: selected.item.station.id, kind: 'fuel_station', name: selected.item.station.name, location: selected.item.station.location })}
              {...(navigating || directionsOpen
                ? { onDirections: () => { addFuelStop(selected.item.station); setSelected(null); }, directionsLabel: 'Add as a stop' }
                : { onDirections: () => directionsTo({ name: selected.item.station.name, address: selected.item.station.address ?? '', location: selected.item.station.location, kind: 'fuel' }) })}
            />
          ) : selected.kind === 'ev' ? (
            <EvSheet
              item={selected.item}
              needs={settings.ev}
              tier={chargerTiers.get(selected.item.id) ?? 'unknown'}
              onClose={() => setSelected(null)}
              {...(navigating || directionsOpen
                ? { onDirections: () => { addChargerStop(selected.item); setSelected(null); }, directionsLabel: 'Add as a stop' }
                : { onDirections: () => directionsTo({ name: selected.item.name, address: selected.item.address, location: selected.item.location, kind: 'ev' }) })}
            />
          ) : selected.kind === 'incident' ? (
            <IncidentSheet incident={selected.item} onClose={() => setSelected(null)} />
          ) : selected.kind === 'vehicle' ? (
            <VehicleSheet vehicle={selectedVehicle} following={followVehicle} onFollow={followThisVehicle} onClose={() => setSelected(null)} />
          ) : selected.kind === 'segment' ? (
            <SegmentSheet segment={selectedSegment} legendLabel={selectedSegment && legend ? legend[selectedSegment.level].label : null} onClose={() => setSelected(null)} />
          ) : selected.kind === 'share' ? (
            <ShareSheet share={share} fix={fix} onClose={() => setSelected(null)} />
          ) : (
            <MeSheet
              fix={fix}
              onShare={() => setSelected({ kind: 'share' })}
              onClose={() => setSelected(null)}
              onNearby={() => {
                setSelected(null);
                location.hash = 'go';
              }}
            />
          )}
        </div>
      ) : null}

      {/* The open map key and the simulator panel never draw over each other. */}
      <SimulatorPanel low={!navigating && !directionsOpen} hidden={legendOpen && !navigating && !directionsOpen} />
      {directionsOpen ? <Directions key={destination ? `${destination.location.lng},${destination.location.lat}` : 'search'} map={mapRef.current} ready={ready} settings={settings} initialDestination={destination} onClose={closeDirections} onNavigating={onNavigating} onPreview={onPreview} /> : null}
    </div>
  );
}
