/**
 * TomTom: driving routes on live traffic, and live traffic incidents, kept inside
 * TomTom's free allowance (issue #8; the owner approved free use).
 *
 * - Routing (Calculate Route v1) answers drivers when Google's directions are off
 *   or refused, before the free OpenStreetMap routers. Its times include live
 *   traffic, and its traffic sections say which stretches are slow and by how much.
 * - Incident Details (Traffic API v5) adds crashes, closures, roadworks and
 *   hazards for every state, merged with Transport for NSW's (whose wording wins).
 *
 * TomTom's free allowances are monthly, per API (checked 7 Dec 2026, see
 * docs/financials/PRICING.md): routing 20,000 a month, incident details 2,500.
 * Each API has its own monthly cap below that, spread evenly over the days of the
 * month so it never runs out early, and one daily cap covers both as a backstop.
 * Counts are seeded from the usage table, so restarts do not reset them. Answers are cached. Only the points of the trip, or a
 * map box, go to TomTom: never who asked. Data shown from it is credited "© TomTom".
 */
import type { LngLat, TrafficIncident, IncidentCategory } from '@moveau/shared-types';
import type { Route, RouteLeg, RouteOptions, RouteStep, RouteTrafficSection } from './routing';

export type TomTomRoute = Omit<Route, 'incidents' | 'cameras' | 'cameraRoads' | 'speedZones'>;

export const TOMTOM_PROVIDER_ID = 'tomtom-traffic';
export const TOMTOM_ATTRIBUTION = '© TomTom';
export const TOMTOM_ROUTING_SKU = 'tomtom-routing';
export const TOMTOM_INCIDENTS_SKU = 'tomtom-traffic-incidents';
export const TOMTOM_SEARCH_SKU = 'tomtom-search';
/** TomTom answers incidents for boxes up to 10,000 km²; bigger boxes are not asked. */
export const MAX_INCIDENT_KM2 = 10_000;
/** How long one box's incidents are reused. */
export const INCIDENT_TTL_MS = 5 * 60_000;
/** How old a box's incidents may be when they stand in for an answer TomTom can't give (cap reached, or a failed call). */
export const INCIDENT_STALE_MS = 15 * 60_000;
/** After a failed incidents call, TomTom is not asked again for this long, so requests don't each wait for it. */
export const INCIDENT_FAILURE_MS = 60_000;
/** Incident boxes are snapped to this grid (degrees), so panning nearby reuses the same answer. */
export const INCIDENT_GRID = 0.05;

/**
 * TomTom's manoeuvres as the Valhalla manoeuvre numbers the app's arrows and guidance understand
 * (1 start, 4 destination, 8 continue, 9–11 right, 12/13 U-turn, 14–16 left, 20/21 exit, 23/24 keep, 25 merge, 26 roundabout, 28 ferry).
 */
const MANEUVER_TYPE: Record<string, number> = {
  DEPART: 1,
  ARRIVE: 4,
  ARRIVE_LEFT: 4,
  ARRIVE_RIGHT: 4,
  WAYPOINT_REACHED: 4,
  WAYPOINT_LEFT: 4,
  WAYPOINT_RIGHT: 4,
  STRAIGHT: 8,
  FOLLOW: 8,
  SWITCH_PARALLEL_ROAD: 8,
  SWITCH_MAIN_ROAD: 8,
  BEAR_RIGHT: 9,
  TURN_RIGHT: 10,
  SHARP_RIGHT: 11,
  // Australians drive on the left, so a U-turn swings right.
  MAKE_UTURN: 12,
  TRY_MAKE_UTURN: 12,
  SHARP_LEFT: 14,
  TURN_LEFT: 15,
  BEAR_LEFT: 16,
  MOTORWAY_EXIT_RIGHT: 20,
  MOTORWAY_EXIT_LEFT: 21,
  TAKE_EXIT: 21,
  KEEP_RIGHT: 23,
  KEEP_LEFT: 24,
  ENTER_MOTORWAY: 25,
  ENTER_FREEWAY: 25,
  ENTER_HIGHWAY: 25,
  ENTRANCE_RAMP: 25,
  ROUNDABOUT_CROSS: 26,
  ROUNDABOUT_RIGHT: 26,
  ROUNDABOUT_LEFT: 26,
  ROUNDABOUT_BACK: 26,
  TAKE_FERRY: 28,
};

export const tomtomManeuver = (maneuver: string | undefined): number => (maneuver ? (MANEUVER_TYPE[maneuver] ?? 8) : 8);

interface TomTomPoint {
  latitude?: number;
  longitude?: number;
}

interface TomTomInstruction {
  routeOffsetInMeters?: number;
  travelTimeInSeconds?: number;
  pointIndex?: number;
  maneuver?: string;
  message?: string;
  street?: string;
}

interface TomTomSection {
  startPointIndex?: number;
  endPointIndex?: number;
  sectionType?: string;
  simpleCategory?: string;
  effectiveSpeedInKmh?: number;
  delayInSeconds?: number;
  magnitudeOfDelay?: number;
}

interface TomTomSummary {
  lengthInMeters?: number;
  travelTimeInSeconds?: number;
  trafficDelayInSeconds?: number;
  noTrafficTravelTimeInSeconds?: number;
}

export interface TomTomRouteBody {
  summary?: TomTomSummary;
  legs?: Array<{ summary?: TomTomSummary; points?: TomTomPoint[] }>;
  guidance?: { instructions?: TomTomInstruction[] };
  sections?: TomTomSection[];
}

export interface TomTomRoutesResponse {
  routes?: TomTomRouteBody[];
}

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** A sentence, ending in a full stop. */
const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

/** The Calculate Route address: the points as lat,lng joined by colons, and the query. */
export function tomtomRouteUrl(apiKey: string, points: LngLat[], alternates: number, options: RouteOptions = {}, now = Date.now()): string {
  const path = points.map((point) => `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`).join(':');
  const query = new URLSearchParams({
    key: apiKey.trim(),
    traffic: 'true',
    travelMode: 'car',
    routeType: options.preference === 'shortest' ? 'shortest' : 'fastest',
    instructionsType: 'text',
    language: 'en-GB',
    computeTravelTimeFor: 'all',
    sectionType: 'traffic',
  });
  // TomTom gives alternatives only between two points.
  if (alternates > 0 && points.length === 2) query.set('maxAlternatives', String(Math.min(alternates, 2)));
  if (options.tolls === 'avoid') query.append('avoid', 'tollRoads');
  if (options.avoidHighways) query.append('avoid', 'motorways');
  if (options.heading !== undefined && Number.isFinite(options.heading)) query.set('vehicleHeading', String(Math.round(((options.heading % 360) + 360) % 360) % 360));
  if (options.departAt && options.departAt.getTime() > now + 60_000) query.set('departAt', options.departAt.toISOString().replace(/\.\d{3}Z$/, 'Z'));
  return `https://api.tomtom.com/routing/1/calculateRoute/${path}/json?${query.toString()}`;
}

/** The POST body: a small box around each point the route must keep away from (a reported closure), at most 10. */
export function tomtomRouteBody(avoid: LngLat[] = [], metres = 75): Record<string, unknown> {
  if (!avoid.length) return {};
  const rectangles = avoid.slice(0, 10).map((point) => {
    const dLat = metres / 111_320;
    const dLng = metres / (111_320 * Math.max(0.2, Math.cos((point.lat * Math.PI) / 180)));
    return {
      southWestCorner: { latitude: point.lat - dLat, longitude: point.lng - dLng },
      northEastCorner: { latitude: point.lat + dLat, longitude: point.lng + dLng },
    };
  });
  return { avoidAreas: { rectangles } };
}

const SECTION_KIND: Record<string, RouteTrafficSection['kind']> = { JAM: 'jam', ROAD_WORK: 'roadworks', ROAD_CLOSURE: 'closure' };

/** One TomTom route as the app's route: the legs' points joined, one step per instruction, the slow stretches marked. */
export function routeFromTomTom(body: TomTomRouteBody): TomTomRoute | null {
  // The legs' points are joined as they come: TomTom's instruction and section indexes count along exactly this list.
  const geometry: Array<[number, number]> = [];
  for (const leg of body.legs ?? []) {
    for (const point of leg.points ?? []) {
      const lat = finite(point.latitude);
      const lng = finite(point.longitude);
      if (lat !== null && lng !== null) geometry.push([lng, lat]);
    }
  }
  if (geometry.length < 2) return null;
  const last = geometry.length - 1;
  const clamp = (index: number | null) => Math.max(0, Math.min(last, index ?? 0));
  const instructions = (body.guidance?.instructions ?? []).filter((item) => finite(item.pointIndex) !== null);
  const steps: RouteStep[] = instructions.map((item, index) => {
    const next = instructions[index + 1];
    const type = tomtomManeuver(item.maneuver);
    const arrive = type === 4;
    const final = arrive && !item.maneuver?.startsWith('WAYPOINT');
    const text = arrive ? (final ? 'You have arrived at your destination.' : 'Arrive at your stop.') : sentence((item.message ?? '').trim() || 'Continue');
    const startIndex = clamp(finite(item.pointIndex));
    const distance = next ? (finite(next.routeOffsetInMeters) ?? 0) - (finite(item.routeOffsetInMeters) ?? 0) : 0;
    const duration = next ? (finite(next.travelTimeInSeconds) ?? 0) - (finite(item.travelTimeInSeconds) ?? 0) : 0;
    return {
      instruction: text,
      spokenBefore: arrive ? (final ? 'You have arrived at your destination.' : 'You have reached your stop.') : text,
      spokenAlert: arrive ? null : text,
      spokenAfter: null,
      type,
      streetNames: item.street ? [item.street] : [],
      distanceMetres: Math.max(0, Math.round(distance)),
      durationSeconds: Math.max(0, Math.round(duration)),
      startIndex,
      endIndex: next ? Math.max(startIndex, clamp(finite(next.pointIndex))) : startIndex,
    };
  });
  // No guidance at all: one step to the end, so the route still draws and arrives.
  if (!steps.length) {
    steps.push({ instruction: 'Head to your destination.', spokenBefore: null, spokenAlert: null, spokenAfter: null, type: 1, streetNames: [], distanceMetres: Math.round(finite(body.summary?.lengthInMeters) ?? 0), durationSeconds: Math.round(finite(body.summary?.travelTimeInSeconds) ?? 0), startIndex: 0, endIndex: last });
    steps.push({ instruction: 'You have arrived at your destination.', spokenBefore: 'You have arrived at your destination.', spokenAlert: null, spokenAfter: null, type: 4, streetNames: [], distanceMetres: 0, durationSeconds: 0, startIndex: last, endIndex: last });
  }
  const legBodies = body.legs ?? [];
  let travelled = 0;
  const legs: RouteLeg[] = legBodies.map((leg) => {
    const distanceMetres = Math.round(finite(leg.summary?.lengthInMeters) ?? 0);
    travelled += distanceMetres;
    return { distanceMetres, durationSeconds: Math.round(finite(leg.summary?.travelTimeInSeconds) ?? 0), endMetres: travelled };
  });
  const trafficSections: RouteTrafficSection[] = (body.sections ?? [])
    .filter((section) => section.sectionType === 'TRAFFIC' && finite(section.startPointIndex) !== null && finite(section.endPointIndex) !== null)
    .map((section) => {
      const magnitude = finite(section.magnitudeOfDelay);
      const speed = finite(section.effectiveSpeedInKmh);
      const delay = finite(section.delayInSeconds);
      return {
        startIndex: clamp(finite(section.startPointIndex)),
        endIndex: clamp(finite(section.endPointIndex)),
        kind: SECTION_KIND[section.simpleCategory ?? ''] ?? 'other',
        magnitude: magnitude !== null && magnitude >= 1 && magnitude <= 3 ? magnitude : magnitude === 4 ? 3 : 0,
        speedKmh: speed !== null ? Math.round(speed) : null,
        delaySeconds: delay !== null ? Math.round(delay) : null,
      };
    })
    .filter((section) => section.endIndex > section.startIndex);
  const summary = body.summary ?? {};
  const durationSeconds = Math.round(finite(summary.travelTimeInSeconds) ?? legs.reduce((sum, leg) => sum + leg.durationSeconds, 0));
  const delay = finite(summary.trafficDelayInSeconds);
  const clear = finite(summary.noTrafficTravelTimeInSeconds);
  const trafficDelaySeconds = delay !== null ? Math.max(0, Math.round(delay)) : clear !== null ? Math.max(0, durationSeconds - Math.round(clear)) : undefined;
  return {
    mode: 'drive',
    distanceMetres: Math.round(finite(summary.lengthInMeters) ?? travelled),
    durationSeconds,
    geometry,
    steps,
    ...(trafficDelaySeconds !== undefined ? { trafficDelaySeconds } : {}),
    trafficSections,
    ...(legs.length > 1 ? { legs } : {}),
  };
}

/** TomTom's routes as the app's, shortest first when asked for, at most three. */
export function routesFromTomTom(response: TomTomRoutesResponse, preference: RouteOptions['preference'] = 'fastest'): TomTomRoute[] {
  const routes = (response.routes ?? []).map(routeFromTomTom).filter((route): route is TomTomRoute => route !== null);
  if (preference === 'shortest') routes.sort((a, b) => a.distanceMetres - b.distanceMetres);
  return routes.slice(0, 3);
}

interface TomTomIncidentFeature {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: {
    id?: string;
    iconCategory?: number;
    magnitudeOfDelay?: number;
    events?: Array<{ description?: string }>;
    startTime?: string | null;
    endTime?: string | null;
    from?: string | null;
    to?: string | null;
    roadNumbers?: string[];
  };
}

export interface TomTomIncidentsResponse {
  incidents?: TomTomIncidentFeature[];
}

/** TomTom's icon categories as the app's. Jams (6) are left out: they show on routes as slow stretches instead. */
const ICON_CATEGORY: Record<number, IncidentCategory | null> = {
  0: 'other',
  1: 'crash',
  2: 'weather',
  3: 'hazard',
  4: 'weather',
  5: 'weather',
  6: null,
  7: 'hazard',
  8: 'closure',
  9: 'roadworks',
  10: 'weather',
  11: 'flooding',
  14: 'breakdown',
};

const ICON_TITLE: Record<number, string> = {
  0: 'Incident', 1: 'Crash', 2: 'Fog', 3: 'Dangerous conditions', 4: 'Rain', 5: 'Ice', 7: 'Lane closed', 8: 'Road closed', 9: 'Roadworks', 10: 'Strong wind', 11: 'Flooding', 14: 'Broken-down vehicle',
};

/** A point for the incident: the point itself, or the middle of its line. */
function incidentPoint(geometry: TomTomIncidentFeature['geometry']): LngLat | null {
  const pair = (value: unknown): LngLat | null =>
    Array.isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'number' && Number.isFinite(value[0]) && Number.isFinite(value[1]) ? { lng: value[0], lat: value[1] } : null;
  if (!geometry) return null;
  if (geometry.type === 'Point') return pair(geometry.coordinates);
  if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates) && geometry.coordinates.length) return pair(geometry.coordinates[Math.floor(geometry.coordinates.length / 2)]);
  return null;
}

const iso = (value: string | null | undefined): string | null => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);

/** TomTom's incidents as the app's. Unknown values stay unknown: no clearance time unless TomTom gives one. */
export function incidentsFromTomTom(response: TomTomIncidentsResponse, now: number): TrafficIncident[] {
  const ingestedAt = new Date(now).toISOString();
  const out: TrafficIncident[] = [];
  for (const feature of response.incidents ?? []) {
    const props = feature.properties ?? {};
    const icon = finite(props.iconCategory) ?? 0;
    const category = icon in ICON_CATEGORY ? ICON_CATEGORY[icon] : 'other';
    if (!category || !props.id) continue;
    const location = incidentPoint(feature.geometry);
    if (!location) continue;
    const magnitude = finite(props.magnitudeOfDelay);
    const event = props.events?.find((item) => typeof item.description === 'string' && item.description.trim())?.description?.trim();
    const stretch = props.from && props.to ? `${props.from} to ${props.to}` : (props.from ?? props.to ?? null);
    const endsAt = iso(props.endTime);
    out.push({
      id: `tomtom:${props.id}`,
      category,
      severity: magnitude === 1 ? 'minor' : magnitude === 2 ? 'moderate' : magnitude === 3 || magnitude === 4 ? 'major' : 'unknown',
      title: event ?? ICON_TITLE[icon] ?? 'Incident',
      description: stretch,
      location,
      roads: (props.roadNumbers ?? []).filter((road) => typeof road === 'string'),
      direction: null,
      isClosure: icon === 8,
      startedAt: iso(props.startTime),
      lastUpdatedAt: null,
      expectedClearanceAt: endsAt,
      ended: endsAt !== null && Date.parse(endsAt) < now,
      sourceRecordIds: [`tomtom:${props.id}`],
      sources: [{ providerId: TOMTOM_PROVIDER_ID, providerName: 'TomTom', synthetic: false, observedAt: null, ingestedAt, attribution: TOMTOM_ATTRIBUTION }],
    });
  }
  return out;
}

const INCIDENT_FIELDS = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},startTime,endTime,from,to,roadNumbers}}}';

/** The box snapped outward to the grid, so nearby views share one answer. */
export function snapBox(box: [number, number, number, number], grid = INCIDENT_GRID): [number, number, number, number] {
  // A hair of slack, so a value already on the grid (151.0 / 0.05 = 3019.9999…) stays where it is.
  const down = (value: number) => Math.floor(value / grid + 1e-9) * grid;
  const up = (value: number) => Math.ceil(value / grid - 1e-9) * grid;
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return [round(down(box[0])), round(down(box[1])), round(up(box[2])), round(up(box[3]))];
}

/** A box's area in km², roughly (good enough for TomTom's 10,000 km² limit). */
export function boxKm2(box: [number, number, number, number]): number {
  const midLat = ((box[1] + box[3]) / 2) * (Math.PI / 180);
  return Math.abs(box[2] - box[0]) * 111.32 * Math.cos(midLat) * Math.abs(box[3] - box[1]) * 110.57;
}

export class TomTomError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface TomTomHealth {
  status: 'CONNECTED' | 'ERROR';
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
}

export interface TomTomOptions {
  apiKey: string;
  /** Requests per UTC day, routing and incidents together; 0 stops them. A backstop over the monthly caps. */
  dailyRequests: number;
  /** Routing requests per calendar month (UTC), spread evenly over its days. TomTom's free allowance is 20,000. */
  monthlyRouting?: number;
  /** Incident requests per calendar month (UTC), spread evenly over its days. TomTom's free allowance is 2,500. */
  monthlyIncidents?: number;
  /** Place searches per calendar month; absent or 0 switches the search off. */
  monthlySearch?: number;
  fetch: typeof fetch;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
  /** Counts each request in the usage table (and so across restarts). */
  recordUsage?: (sku: string, date: string, ok: boolean) => Promise<void>;
  /** This month's requests already made, per API and day, read from the usage table after a start and each new month. */
  usedSince?: (date: string) => Promise<Array<{ sku: string; date: string; requests: number }>>;
  /** Records CONNECTED or ERROR for the providers page. */
  saveHealth?: (health: TomTomHealth) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Search: the backup place search
// ---------------------------------------------------------------------------

const SEARCH_TTL_MS = 10 * 60_000;
/** TomTom's categories for places to eat and drink: restaurant, café/pub, and fast food is a restaurant kind. */
const EAT_CATEGORIES = '7315,9376';

export interface TomTomSearchResponse {
  results?: Array<{
    type?: string;
    id?: string;
    poi?: { name?: string; categories?: string[]; classifications?: Array<{ code?: string }> };
    address?: { freeformAddress?: string; countryCode?: string; municipality?: string; countrySubdivision?: string };
    position?: { lat?: number; lon?: number };
  }>;
}

/** One place from TomTom's search, in MoveAU's terms. */
export interface TomTomFound {
  /** "tt:" and TomTom's id, stable across searches. */
  id: string;
  name: string;
  address: string;
  location: LngLat;
  /** What it is, in plain lower-case words ("restaurant", "street", "suburb"). */
  kind: string;
}

/** The search address: a business search for places to eat, a general search otherwise; Australia only, nearest first when a position is given. */
export function tomtomSearchUrl(apiKey: string, q: string, near: LngLat | null, eat: boolean): string {
  const query = new URLSearchParams({ key: apiKey.trim(), countrySet: 'AU', limit: '12', language: 'en-AU' });
  if (eat) query.set('categorySet', EAT_CATEGORIES);
  else query.set('typeahead', 'true');
  if (near) {
    query.set('lat', String(near.lat));
    query.set('lon', String(near.lng));
  }
  return `https://api.tomtom.com/search/2/${eat ? 'poiSearch' : 'search'}/${encodeURIComponent(q)}.json?${query.toString()}`;
}

const KIND_WORDS: Record<string, string> = { 'Point Address': 'address', 'Address Range': 'address', Street: 'street', 'Cross Street': 'street', Geography: 'suburb' };

/** TomTom's answer as places: Australian ones with a name and a position; with `eat`, businesses only. */
export function foundFromTomTom(response: TomTomSearchResponse, eat: boolean): TomTomFound[] {
  const found: TomTomFound[] = [];
  for (const result of response.results ?? []) {
    const lat = result.position?.lat;
    const lng = result.position?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (result.address?.countryCode && result.address.countryCode !== 'AU') continue;
    const business = result.type === 'POI' && typeof result.poi?.name === 'string' && result.poi.name.trim() !== '';
    if (eat && !business) continue;
    const address = (result.address?.freeformAddress ?? '').replace(/,?\s*Australia$/i, '').trim();
    const name = business ? result.poi!.name!.trim() : (address.split(',')[0] ?? '').trim();
    if (!name || typeof result.id !== 'string') continue;
    const category = result.poi?.classifications?.[0]?.code ?? result.poi?.categories?.[0];
    const kind = business ? (category ?? 'place').toLowerCase().replace(/[_/]+/g, ' ') : (KIND_WORDS[result.type ?? ''] ?? 'place');
    found.push({ id: `tt:${result.id}`, name, address: business ? address : address.split(',').slice(1).join(',').trim() || address, location: { lng, lat }, kind });
  }
  return found;
}

/** The share of a monthly cap that may be used by the end of a given day: the month spread evenly, so it lasts. */
export function allowedByDay(monthly: number, dayOfMonth: number, daysInMonth: number): number {
  return Math.floor((monthly * dayOfMonth) / daysInMonth);
}

const ANY_BOX = 'any';

export class TomTom {
  private month = '';
  private day = '';
  private requestsToday = 0;
  private readonly monthCount = new Map<string, number>();
  private seeded: Promise<void> | null = null;
  private lastSuccessAt: string | null = null;
  private readonly incidentCache = new Map<string, { at: number; incidents: TrafficIncident[] }>();
  private readonly pending = new Map<string, Promise<TrafficIncident[]>>();
  /** When the last incidents call failed: for one box when TomTom refused that request (HTTP 400), under ANY_BOX otherwise. */
  private readonly incidentFailures = new Map<string, number>();

  constructor(private readonly options: TomTomOptions) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** Rolls the counts over at UTC midnight and each new month, and reads what was already used once after a start. */
  private async roll(): Promise<void> {
    const stamp = new Date(this.now()).toISOString();
    const day = stamp.slice(0, 10);
    const month = stamp.slice(0, 7);
    if (month !== this.month) {
      this.month = month;
      this.monthCount.clear();
      this.seeded = null;
    }
    if (day !== this.day) {
      this.day = day;
      this.requestsToday = 0;
      // A new day after a start re-reads today's count, which the month's rows hold.
      this.seeded = null;
    }
    if (!this.seeded && this.options.usedSince) {
      const since = `${month}-01`;
      this.seeded = this.options.usedSince(since).then(
        (rows) => {
          if (this.month !== month || this.day !== day) return;
          const months = new Map<string, number>();
          let today = 0;
          for (const row of rows) {
            if (row.sku !== TOMTOM_ROUTING_SKU && row.sku !== TOMTOM_INCIDENTS_SKU && row.sku !== TOMTOM_SEARCH_SKU) continue;
            if (!row.date.startsWith(month)) continue;
            months.set(row.sku, (months.get(row.sku) ?? 0) + row.requests);
            if (row.date === day) today += row.requests;
          }
          for (const [sku, count] of months) this.monthCount.set(sku, Math.max(this.monthCount.get(sku) ?? 0, count));
          this.requestsToday = Math.max(this.requestsToday, today);
        },
        () => undefined,
      );
    }
    await this.seeded;
  }

  /** True when this API may make one more request now: under the daily backstop and its month's share so far. */
  private allowed(sku: string): boolean {
    if (this.requestsToday >= this.options.dailyRequests) return false;
    const monthly = sku === TOMTOM_ROUTING_SKU ? this.options.monthlyRouting : sku === TOMTOM_SEARCH_SKU ? (this.options.monthlySearch ?? 0) : this.options.monthlyIncidents;
    if (monthly === undefined) return true;
    const date = new Date(this.now());
    const daysInMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    return (this.monthCount.get(sku) ?? 0) < allowedByDay(monthly, date.getUTCDate(), daysInMonth);
  }

  async usage(): Promise<{ day: string; requests: number; limit: number; routingThisMonth: number; incidentsThisMonth: number }> {
    await this.roll();
    return { day: this.day, requests: this.requestsToday, limit: this.options.dailyRequests, routingThisMonth: this.monthCount.get(TOMTOM_ROUTING_SKU) ?? 0, incidentsThisMonth: this.monthCount.get(TOMTOM_INCIDENTS_SKU) ?? 0 };
  }

  private async record(sku: string, ok: boolean, failure: string | null): Promise<void> {
    const at = new Date(this.now()).toISOString();
    if (ok) this.lastSuccessAt = at;
    try {
      await this.options.recordUsage?.(sku, this.day, ok);
      await this.options.saveHealth?.(ok ? { status: 'CONNECTED', lastSuccessAt: at, lastErrorAt: null, lastError: null } : { status: 'ERROR', lastSuccessAt: this.lastSuccessAt, lastErrorAt: at, lastError: failure });
    } catch {
      // Counting must never break the answer.
    }
  }

  /** One request to TomTom, counted whatever it answers. */
  private async request<T>(sku: string, label: string, url: string, init: RequestInit): Promise<T> {
    const started = this.now();
    let response: Response;
    try {
      response = await this.options.fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    } catch (error) {
      const code = error instanceof Error && error.name === 'TimeoutError' ? 'Timeout' : 'Unreachable';
      this.options.log?.({ event: 'tomtom', api: label, ok: false, code, ms: this.now() - started });
      // A request that never reached TomTom is not counted against the allowance, but the failure is recorded.
      await this.record(sku, false, code).catch(() => undefined);
      throw new TomTomError(502, code, 'TomTom did not answer.');
    }
    this.requestsToday += 1;
    this.monthCount.set(sku, (this.monthCount.get(sku) ?? 0) + 1);
    if (!response.ok) {
      // TomTom's own reason, safe to log: never the key (it is in the address, which is not logged), never the places.
      let detail: string | undefined;
      let reason: string | undefined;
      try {
        const text = await response.text();
        const parsed = JSON.parse(text) as { detailedError?: { code?: string; message?: string; details?: Array<{ code?: string; message?: string; target?: string }> }; error?: { description?: string } | string; errorText?: string };
        detail = parsed.detailedError?.code ?? (typeof parsed.error === 'string' ? parsed.error : parsed.error?.description) ?? parsed.errorText;
        // Which parameter TomTom objects to, by name: numbers are removed, so no place or key can reach the log.
        const first = parsed.detailedError?.details?.[0];
        const words = [first?.target, first?.code, first?.message ?? parsed.detailedError?.message].filter((part): part is string => typeof part === 'string' && part.length > 0).join(' | ');
        reason = words ? words.replace(/-?[0-9][0-9.,:\-]*/g, '#').slice(0, 200) : undefined;
      } catch {
        // No readable reason.
      }
      const code = detail ? detail.slice(0, 80) : `HTTP ${response.status}`;
      this.options.log?.({ event: 'tomtom', api: label, ok: false, status: response.status, code, ...(reason ? { reason } : {}), ms: this.now() - started, today: this.requestsToday });
      await this.record(sku, false, code);
      throw new TomTomError(response.status, response.status === 400 ? 'BadRequest' : response.status === 403 || response.status === 401 ? 'Refused' : response.status === 429 ? 'OverLimit' : 'HttpError', `TomTom answered HTTP ${response.status}.`);
    }
    let body: T;
    try {
      body = (await response.json()) as T;
    } catch {
      this.options.log?.({ event: 'tomtom', api: label, ok: false, code: 'BadJson', ms: this.now() - started });
      await this.record(sku, false, 'BadJson');
      throw new TomTomError(502, 'BadJson', 'TomTom sent an answer that could not be read.');
    }
    await this.record(sku, true, null);
    this.options.log?.({ event: 'tomtom', api: label, ok: true, ms: this.now() - started, today: this.requestsToday });
    return body;
  }

  /** Driving routes on live traffic from A to B through any stops. */
  async routes(from: LngLat, to: LngLat, alternates: number, options: RouteOptions = {}): Promise<TomTomRoute[]> {
    await this.roll();
    if (!this.allowed(TOMTOM_ROUTING_SKU)) throw new TomTomError(503, 'CapReached', 'Today’s share of the TomTom allowance is used up.');
    const points = [from, ...(options.via ?? []).slice(0, 20), to];
    const url = tomtomRouteUrl(this.options.apiKey, points, alternates, options, this.now());
    // A plain GET, unless there are closures to keep away from: only then a POST with the boxes (TomTom refused an empty body).
    const avoidBody = tomtomRouteBody(options.avoid);
    const init: RequestInit = Object.keys(avoidBody).length ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(avoidBody) } : { method: 'GET' };
    const body = await this.request<TomTomRoutesResponse>(TOMTOM_ROUTING_SKU, 'routing', url, init);
    return routesFromTomTom(body, options.preference);
  }

  private readonly searchCache = new Map<string, { at: number; found: TomTomFound[] }>();

  /** True when the place search may be used at all (it has an allowance). */
  get searches(): boolean {
    return (this.options.monthlySearch ?? 0) > 0;
  }

  /**
   * Places in Australia matching the words typed: places to eat only (`eat`), or anything. The backup for when Google
   * Places and the free OpenStreetMap search cannot answer. An answer is reused for ten minutes; the words are never logged.
   */
  async search(q: string, near: LngLat | null, eat: boolean): Promise<TomTomFound[]> {
    const key = `${eat ? 'eat' : 'any'}|${q.toLowerCase()}|${near ? `${near.lng},${near.lat}` : ''}`;
    const hit = this.searchCache.get(key);
    if (hit && this.now() - hit.at < SEARCH_TTL_MS) return hit.found;
    await this.roll();
    if (!this.searches || !this.allowed(TOMTOM_SEARCH_SKU)) throw new TomTomError(503, 'CapReached', 'Today’s share of the TomTom search allowance is used up.');
    const body = await this.request<TomTomSearchResponse>(TOMTOM_SEARCH_SKU, 'search', tomtomSearchUrl(this.options.apiKey, q, near, eat), { method: 'GET' });
    const found = foundFromTomTom(body, eat);
    if (this.searchCache.size > 500) this.searchCache.delete(this.searchCache.keys().next().value!);
    this.searchCache.set(key, { at: this.now(), found });
    return found;
  }

  /** Kept incidents no older than `maxAge`, without those past their expected clearance time. */
  private keptIncidents(entry: { at: number; incidents: TrafficIncident[] } | undefined, maxAge: number): TrafficIncident[] {
    const now = this.now();
    if (!entry || now - entry.at > maxAge) return [];
    return entry.incidents.filter((incident) => !incident.expectedClearanceAt || Date.parse(incident.expectedClearanceAt) > now);
  }

  private incidentsFailedLately(key: string): boolean {
    return [key, ANY_BOX].some((box) => this.now() - (this.incidentFailures.get(box) ?? -Infinity) < INCIDENT_FAILURE_MS);
  }

  /**
   * Live incidents in a box ([west, south, east, north]). Cached per snapped box; empty (never an error) when the box
   * is too big, today's share of the incident allowance is used, or TomTom could not answer: the NSW feed still stands.
   * In the last two cases incidents read up to 15 minutes ago stand in.
   */
  async incidents(box: [number, number, number, number]): Promise<TrafficIncident[]> {
    const snapped = snapBox(box);
    if (boxKm2(snapped) > MAX_INCIDENT_KM2) return [];
    const key = snapped.join(',');
    const now = this.now();
    const hit = this.incidentCache.get(key);
    if (hit && now - hit.at < INCIDENT_TTL_MS) return this.keptIncidents(hit, INCIDENT_TTL_MS);
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    if (this.incidentsFailedLately(key)) return this.keptIncidents(hit, INCIDENT_STALE_MS);
    const run = (async () => {
      await this.roll();
      if (!this.allowed(TOMTOM_INCIDENTS_SKU)) return this.keptIncidents(hit, INCIDENT_STALE_MS);
      const query = new URLSearchParams({ key: this.options.apiKey.trim(), bbox: key, fields: INCIDENT_FIELDS, language: 'en-GB', timeValidityFilter: 'present' });
      try {
        const body = await this.request<TomTomIncidentsResponse>(TOMTOM_INCIDENTS_SKU, 'incidents', `https://api.tomtom.com/traffic/services/5/incidentDetails?${query.toString()}`, { method: 'GET' });
        const entry = { at: this.now(), incidents: incidentsFromTomTom(body, this.now()) };
        this.incidentCache.set(key, entry);
        if (this.incidentCache.size > 300) this.incidentCache.delete(this.incidentCache.keys().next().value!);
        return this.keptIncidents(entry, INCIDENT_TTL_MS);
      } catch (error) {
        if (this.incidentFailures.size > 300) this.incidentFailures.clear();
        this.incidentFailures.set(error instanceof TomTomError && error.status === 400 ? key : ANY_BOX, this.now());
        return this.keptIncidents(hit, INCIDENT_STALE_MS);
      }
    })();
    this.pending.set(key, run);
    try {
      return await run;
    } finally {
      this.pending.delete(key);
    }
  }
}
