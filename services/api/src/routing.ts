import { bearingBetween, exitNumber, ordinal } from './sign-geometry';
import type { LngLat, TrafficIncident } from '@moveau/shared-types';
import type { RouteCamera, RouteCameraRoad } from './cameras';

/**
 * Routes and turn-by-turn directions from a Valhalla routing server, and place
 * search from a Photon geocoder. Both use OpenStreetMap data. The app never
 * calls them directly: the MoveAU server does, so the providers can be changed
 * without an app update and usage can be limited in one place.
 */

export type TravelMode = 'drive' | 'walk' | 'cycle';
/** What the router optimises: the quickest route by its own estimate, or the fewest kilometres. */
export type RoutePreference = 'fastest' | 'shortest';
export const ROUTE_PREFERENCES: RoutePreference[] = ['fastest', 'shortest'];
/** Tolls on a driving route: 'allow' takes toll roads when they are quicker, 'avoid' keeps off them. */
export type TollChoice = 'allow' | 'avoid';
export const TOLL_CHOICES: TollChoice[] = ['allow', 'avoid'];
/**
 * What a route costs in tolls: Google's estimate in Australian dollars for a car with a toll tag,
 * 'none' when the route was priced and has no toll, or 'tolled' when it uses a toll road but no
 * price is known (the free router reads OpenStreetMap's toll tags, which carry no prices). Absent
 * when nothing is known: unknown is never shown as free.
 */
export type RouteToll = { kind: 'none' } | { kind: 'estimated'; aud: number } | { kind: 'tolled' };

/** Identifies the app to the routing and geocoding servers, as their usage policies ask. */
export const USER_AGENT = 'MoveAU/0.2 (travel app; test build)';

export const COSTING: Record<TravelMode, string> = { drive: 'auto', walk: 'pedestrian', cycle: 'bicycle' };

export interface RouteStep {
  /** Written instruction, e.g. "Turn right onto George Street." */
  instruction: string;
  /** Spoken shortly before the manoeuvre, e.g. "Turn right onto George Street." */
  spokenBefore: string | null;
  /** Spoken well ahead of the manoeuvre, e.g. "In 400 metres, turn right." Valhalla's "alert". */
  spokenAlert: string | null;
  /** Spoken just after, e.g. "Continue for 2 kilometres." */
  spokenAfter: string | null;
  /** Valhalla manoeuvre type (1 start, 4 destination, 10 right, 15 left, ...). */
  type: number;
  streetNames: string[];
  distanceMetres: number;
  durationSeconds: number;
  /** Index in the route geometry where this step starts and ends. */
  startIndex: number;
  endIndex: number;
  /** The lanes of the road arriving at this manoeuvre, left to right, when OpenStreetMap has them marked. Driving only. */
  lanes?: RouteLane[];
}

/** Where a lane's painted arrow points. */
export type LaneArrow = 'through' | 'sharp_left' | 'left' | 'slight_left' | 'slight_right' | 'right' | 'sharp_right' | 'reverse' | 'merge_left' | 'merge_right';

export interface RouteLane {
  /** Every arrow marked on the lane; empty for a lane with no marking. */
  arrows: LaneArrow[];
  /** 'take' is the lane to be in for this manoeuvre, 'ok' also gets there, 'no' does not. */
  use: 'take' | 'ok' | 'no';
  /** The arrow to follow in a lane that can be used; null otherwise. */
  go: LaneArrow | null;
}

export interface RouteIncident {
  incident: TrafficIncident;
  /** Distance from the start of the route to the point of the route nearest the incident. */
  metresAlongRoute: number;
  /** How far the incident is from the route line. */
  metresFromRoute: number;
}

export interface Route {
  mode: TravelMode;
  distanceMetres: number;
  /** The routing server's estimate. It does not include live traffic. */
  durationSeconds: number;
  /** [lng, lat] pairs. */
  geometry: Array<[number, number]>;
  steps: RouteStep[];
  /** Live incidents (crashes, closures, roadworks, hazards) on or next to this route. */
  incidents: RouteIncident[];
  /** False when the incidents could not be read just now: an empty list then means "not checked", never "none". */
  incidentsChecked?: boolean;
  /** Fixed speed and red-light speed cameras on this route (TfNSW list), in the order they are reached. Empty for walking and cycling. */
  cameras: RouteCamera[];
  /** Stretches of this route on roads where TfNSW says mobile speed cameras operate. */
  cameraRoads: RouteCameraRoad[];
  /**
   * The legal speed limit along the route, as stretches with one limit each (drivers only).
   * From OpenStreetMap's maxspeed tags through Valhalla; a road with no tag leaves a gap, and the
   * list is empty when the lookup failed. A gap or an empty list means unknown, never a limit.
   */
  speedZones: SpeedZone[];
  /** Tolls on the route (drivers only); absent when unknown. */
  toll?: RouteToll;
  /**
   * How much longer live traffic makes this route than the same roads when clear, in seconds (Google with live
   * traffic only). Absent when not known, which never means no traffic.
   */
  trafficDelaySeconds?: number;
  /**
   * The stretches of this route where live traffic is slower than usual, with how slow and how much time each costs
   * (TomTom with live traffic only). Absent when not known, which never means the road is clear.
   */
  trafficSections?: RouteTrafficSection[];
  /**
   * True for the route the app found by keeping off motorways when the main roads are jammed: what a local
   * does to keep moving. Only offered when it costs little or no time over the fastest.
   */
  backStreets?: boolean;
  /**
   * One entry per leg when the route goes through stops (from → stop A → stop B → to):
   * each leg's length and time, and how far along the whole route it ends. Absent for a route with no stops.
   */
  legs?: RouteLeg[];
}

/** A slow stretch of a route, from the router's live traffic. Indexes are into the route geometry. */
export interface RouteTrafficSection {
  startIndex: number;
  endIndex: number;
  /** 'jam', 'roadworks', 'closure' or 'other', as the router gives it. */
  kind: 'jam' | 'roadworks' | 'closure' | 'other';
  /** 1 minor, 2 moderate, 3 major; 0 when the router did not say. */
  magnitude: number;
  /** The speed traffic is moving at here, when the router gives it. */
  speedKmh: number | null;
  /** The time this stretch adds over clear roads, when the router gives it. */
  delaySeconds: number | null;
}

/** A stretch of a route with one legal speed limit, from OpenStreetMap's maxspeed through Valhalla. */
export interface SpeedZone {
  /** Distance from the start of the route where the limit begins and ends. */
  startMetres: number;
  endMetres: number;
  /** The posted limit, km/h. */
  kmh: number;
}

export interface RouteLeg {
  distanceMetres: number;
  durationSeconds: number;
  /** Distance from the start of the route to the end of this leg (the stop). */
  endMetres: number;
}

export interface Place {
  name: string;
  /** Street, suburb, state: whatever the geocoder knows. */
  address: string;
  location: LngLat;
  kind: string | null;
  /** Transport for NSW's id for a station or stop, so a trip can be planned to the stop itself, not to a point near it. */
  stopId?: string;
  /** What stops at a station or stop ('train', 'metro', 'light_rail', 'ferry', 'bus', 'coach'), when Transport for NSW says. */
  modes?: string[];
  /** 'google' for a place from Google Places, so the app can show "Powered by Google" as Google's terms require. */
  source?: 'google';
  /** Google's place id, so the app can ask when the place is open. */
  googleId?: string;
  /** Google's average rating (1 to 5) and how many people gave one; only when Google was asked for them. */
  rating?: number;
  ratings?: number;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** Decodes an encoded polyline (Valhalla uses 6 decimal places) into [lng, lat] pairs. */
export function decodePolyline(encoded: string, precision = 6): Array<[number, number]> {
  const factor = 10 ** precision;
  const points: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) throw new Error('Truncated polyline');
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lng += next();
    points.push([lng / factor, lat / factor]);
  }
  return points;
}

const EARTH = 6_371_008.8;
const RAD = Math.PI / 180;

export function metresBetween(a: [number, number], b: [number, number]): number {
  const h = Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Where a point meets a line: its distance from the line, how far along the
 * line that nearest point is, and which segment it is on. Uses a local flat
 * projection, which is accurate to well under a metre at street scale.
 */
export function nearestOnLine(line: Array<[number, number]>, point: [number, number]): { metresFromLine: number; metresAlong: number; segment: number } {
  let best = { metresFromLine: Infinity, metresAlong: 0, segment: 0 };
  let along = 0;
  const kx = Math.cos(point[1] * RAD) * RAD * EARTH;
  const ky = RAD * EARTH;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const ax = (a[0] - point[0]) * kx;
    const ay = (a[1] - point[1]) * ky;
    const bx = (b[0] - point[0]) * kx;
    const by = (b[1] - point[1]) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
    const x = ax + t * dx;
    const y = ay + t * dy;
    const distance = Math.hypot(x, y);
    const segmentLength = Math.sqrt(length2);
    if (distance < best.metresFromLine) best = { metresFromLine: distance, metresAlong: along + t * segmentLength, segment: i };
    along += segmentLength;
  }
  if (line.length === 1) best = { metresFromLine: metresBetween(line[0]!, point), metresAlong: 0, segment: 0 };
  return best;
}

export function boundsOf(line: Array<[number, number]>, padDegrees = 0): { west: number; south: number; east: number; north: number } {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of line) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return { west: west - padDegrees, south: south - padDegrees, east: east + padDegrees, north: north + padDegrees };
}

/** Live incidents within `withinMetres` of the route line, in the order you reach them. Ended incidents are left out. */
export function incidentsAlong(line: Array<[number, number]>, incidents: TrafficIncident[], withinMetres = 150): RouteIncident[] {
  return incidents
    .filter((incident) => !incident.ended)
    .map((incident) => {
      const nearest = nearestOnLine(line, [incident.location.lng, incident.location.lat]);
      return { incident, metresAlongRoute: Math.round(nearest.metresAlong), metresFromRoute: Math.round(nearest.metresFromLine) };
    })
    .filter((item) => item.metresFromRoute <= withinMetres)
    .sort((a, b) => a.metresAlongRoute - b.metresAlongRoute);
}

// ---------------------------------------------------------------------------
// Valhalla
// ---------------------------------------------------------------------------

interface ValhallaManeuver {
  type: number;
  instruction: string;
  verbal_transition_alert_instruction?: string;
  verbal_pre_transition_instruction?: string;
  verbal_post_transition_instruction?: string;
  street_names?: string[];
  time: number;
  length: number;
  begin_shape_index: number;
  end_shape_index: number;
  /** True when this stretch is on a toll road (OpenStreetMap's toll tag). */
  toll?: boolean;
  /** The lanes arriving at the manoeuvre, left to right, when asked for with turn_lanes. */
  lanes?: ValhallaLane[];
}

/** One lane as Valhalla reports it: its arrows as a bit mask, and the arrow to follow when the lane can be used. */
export interface ValhallaLane {
  directions: number;
  /** Set on a lane that reaches the manoeuvre. */
  valid?: number;
  /** Set on the lane (or lanes) best to be in. */
  active?: number;
}

/** Valhalla's turn-lane bits (baldr/turnlanes.h), in the order the arrows are listed. Bit 0 is "none": a lane with no marking. */
const LANE_BITS: Array<[number, LaneArrow]> = [
  [1 << 8, 'reverse'],
  [1 << 2, 'sharp_left'],
  [1 << 3, 'left'],
  [1 << 4, 'slight_left'],
  [1 << 9, 'merge_left'],
  [1 << 1, 'through'],
  [1 << 10, 'merge_right'],
  [1 << 5, 'slight_right'],
  [1 << 6, 'right'],
  [1 << 7, 'sharp_right'],
];
const arrowsOf = (mask: number): LaneArrow[] => LANE_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, arrow]) => arrow);

/**
 * The lanes for a manoeuvre, or null when they say nothing useful: no lanes,
 * a single lane, no lane marked as usable, or every lane usable.
 */
export function lanesFromValhalla(lanes: ValhallaLane[] | undefined): RouteLane[] | null {
  if (!Array.isArray(lanes) || lanes.length < 2 || lanes.length > 12) return null;
  const out: RouteLane[] = lanes.map((lane) => {
    const follow = typeof lane.active === 'number' ? lane.active : typeof lane.valid === 'number' ? lane.valid : null;
    const use: RouteLane['use'] = typeof lane.active === 'number' ? 'take' : typeof lane.valid === 'number' ? 'ok' : 'no';
    return { arrows: arrowsOf(Number(lane.directions) || 0), use, go: follow === null ? null : (arrowsOf(follow)[0] ?? null) };
  });
  const usable = out.filter((lane) => lane.use !== 'no').length;
  return usable === 0 || usable === out.length ? null : out;
}

interface ValhallaTrip {
  legs: Array<{ maneuvers: ValhallaManeuver[]; shape: string; summary?: { length: number; time: number } }>;
  summary: { length: number; time: number };
  units?: string;
}

export interface ValhallaResponse {
  trip?: ValhallaTrip;
  alternates?: Array<{ trip: ValhallaTrip }>;
  error?: string;
  error_code?: number;
}

/** One road segment of a matched trace, as Valhalla's trace_attributes reports it. */
interface ValhallaTraceEdge {
  /** The posted limit in the requested units (km/h here); "unlimited" on a derestricted road; absent when OpenStreetMap has none. */
  speed_limit?: number | string;
  /** Kilometres. */
  length: number;
}

export interface ValhallaTraceResponse {
  edges?: ValhallaTraceEdge[];
  error?: string;
  error_code?: number;
}

/** At most this many points are sent to the trace; a longer line is thinned, which map matching tolerates. */
export const TRACE_POINTS_MAX = 2000;

/**
 * The Valhalla trace_attributes request that reads the speed limits along a
 * route: the route's own line is matched back to the roads, and each road
 * segment comes back with its length and posted limit.
 */
export function traceRequest(geometry: Array<[number, number]>): Record<string, unknown> {
  const every = Math.max(1, Math.ceil(geometry.length / TRACE_POINTS_MAX));
  const shape = geometry.filter((_, index) => index % every === 0 || index === geometry.length - 1).map(([lon, lat]) => ({ lat, lon }));
  return {
    shape,
    costing: 'auto',
    shape_match: 'map_snap',
    directions_options: { units: 'kilometers' },
    filters: { attributes: ['edge.speed_limit', 'edge.length'], action: 'include' },
  };
}

/**
 * Turns the matched segments into speed zones: neighbouring segments with the
 * same limit are joined, and a segment without a numeric limit leaves a gap.
 * When the route's own length is given, distances are stretched to it, so a
 * zone lines up with the app's distance along the route.
 */
export function speedZonesFromTrace(trace: ValhallaTraceResponse, routeMetres?: number): SpeedZone[] {
  const zones: SpeedZone[] = [];
  const edges = trace.edges ?? [];
  const traced = edges.reduce((sum, edge) => sum + Math.max(0, edge.length) * 1000, 0);
  const stretch = routeMetres && traced > 0 ? routeMetres / traced : 1;
  let along = 0;
  for (const edge of edges) {
    const start = along;
    along += Math.max(0, edge.length) * 1000 * stretch;
    const kmh = typeof edge.speed_limit === 'number' && edge.speed_limit > 0 ? Math.round(edge.speed_limit) : null;
    if (kmh === null) continue;
    const last = zones[zones.length - 1];
    if (last && last.kmh === kmh && Math.abs(last.endMetres - start) < 1) last.endMetres = Math.round(along);
    else zones.push({ startMetres: Math.round(start), endMetres: Math.round(along), kmh });
  }
  return zones;
}

export interface RouteOptions {
  /** 'shortest' asks Valhalla for the fewest kilometres instead of the least time. */
  preference?: RoutePreference;
  /** Points the route must keep away from, e.g. live road closures ahead (Valhalla's exclude_locations). */
  avoid?: LngLat[];
  /** Stops to make on the way, in order. Valhalla does not offer alternative routes through stops. */
  via?: LngLat[];
  /** 'avoid' keeps off toll roads (drivers). Default 'allow'. */
  tolls?: TollChoice;
  /** Ask Google to price the tolls on each driving route (its Advanced tier). */
  tollPrices?: boolean;
  /** Route drivers on live traffic and the closures Google knows (its Advanced tier); times are then for leaving now. */
  liveTraffic?: boolean;
  /** When the route is asked for; Google's live-traffic times are for this moment. */
  departAt?: Date;
  /** The way the traveller is heading, degrees clockwise from north (0–359): the route starts that way, with no U-turn to begin. */
  heading?: number;
  /** Keep off motorways and freeways (Google's avoidHighways): the back-streets way round a jam. */
  avoidHighways?: boolean;
}

/** True when the line passes within `metres` of any of the points: a route that still goes through a reported closure. */
export function passesNear(line: Array<[number, number]>, points: LngLat[], metres: number): boolean {
  return points.some((point) => nearestOnLine(line, [point.lng, point.lat]).metresFromLine <= metres);
}

/** The Valhalla request for a route from A to B. Lengths come back in kilometres. */
export function valhallaRequest(from: LngLat, to: LngLat, mode: TravelMode, alternates: number, options: RouteOptions = {}): Record<string, unknown> {
  const costing = COSTING[mode];
  return {
    // Each stop is a "break": the route stops there, and the guidance for that leg ends there.
    locations: [{ lat: from.lat, lon: from.lng, ...(options.heading !== undefined ? { heading: Math.round(options.heading) % 360, heading_tolerance: 60 } : {}) }, ...(options.via ?? []).map((point) => ({ lat: point.lat, lon: point.lng, type: 'break' })), { lat: to.lat, lon: to.lng }],
    costing,
    ...(options.preference === 'shortest' || (options.tolls === 'avoid' && mode === 'drive')
    || (options.avoidHighways && mode === 'drive')
      ? { costing_options: { [costing]: { ...(options.preference === 'shortest' ? { shortest: true } : {}), ...(options.tolls === 'avoid' && mode === 'drive' ? { use_tolls: 0 } : {}), ...(options.avoidHighways && mode === 'drive' ? { use_highways: 0 } : {}) } } }
      : {}),
    ...(options.avoid?.length ? { exclude_locations: options.avoid.slice(0, 20).map((point) => ({ lat: point.lat, lon: point.lng })) } : {}),
    directions_options: { units: 'kilometers', language: 'en-US' },
    // Drivers get the lanes arriving at each manoeuvre, where OpenStreetMap has them.
    ...(mode === 'drive' ? { turn_lanes: true } : {}),
    ...(alternates > 0 && !options.via?.length ? { alternates } : {}),
  };
}

/**
 * The Valhalla trace_route request that reads the lanes along a route another
 * router gave: the route's own line is matched back to the roads, so the
 * manoeuvres (and their lanes) are those of the very same roads.
 */
export function laneTraceRequest(geometry: Array<[number, number]>): Record<string, unknown> {
  const every = Math.max(1, Math.ceil(geometry.length / TRACE_POINTS_MAX));
  const shape = geometry.filter((_, index) => index % every === 0 || index === geometry.length - 1).map(([lon, lat]) => ({ lat, lon }));
  return { shape, costing: 'auto', shape_match: 'map_snap', turn_lanes: true, directions_options: { units: 'kilometers', language: 'en-US' } };
}

const RIGHT_TYPES = new Set([9, 10, 11, 12, 18, 20, 23]);
const LEFT_TYPES = new Set([13, 14, 15, 16, 19, 21, 24]);
const side = (type: number) => (RIGHT_TYPES.has(type) ? 'right' : LEFT_TYPES.has(type) ? 'left' : null);

/**
 * Puts the lanes from a matched trace onto another router's steps. A step gets
 * lanes only when the trace has a manoeuvre at the same place (within
 * `within` metres) that does not turn the other way; otherwise it stays
 * without, since wrong lanes are worse than none.
 */
export function withTracedLanes(steps: RouteStep[], geometry: Array<[number, number]>, trace: ValhallaResponse, within = 40): RouteStep[] {
  const found: Array<{ at: [number, number]; type: number; lanes: RouteLane[] }> = [];
  for (const leg of trace.trip?.legs ?? []) {
    const points = decodePolyline(leg.shape, 6);
    for (const maneuver of leg.maneuvers) {
      const lanes = lanesFromValhalla(maneuver.lanes);
      const at = points[maneuver.begin_shape_index];
      if (lanes && at) found.push({ at, type: maneuver.type, lanes });
    }
  }
  if (!found.length) return steps;
  return steps.map((step, index) => {
    const at = geometry[step.startIndex];
    if (index === 0 || step.lanes || !at) return step;
    let best: (typeof found)[number] | null = null;
    let bestMetres = within;
    for (const item of found) {
      const metres = metresBetween(at, item.at);
      const sides = [side(step.type), side(item.type)];
      if (metres <= bestMetres && !(sides[0] && sides[1] && sides[0] !== sides[1])) {
        best = item;
        bestMetres = metres;
      }
    }
    return best ? { ...step, lanes: best.lanes } : step;
  });
}

/** Cumulative distance from the start of the line to each of its points. */
export function cumulativeAlong(line: Array<[number, number]>): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1]! + metresBetween(line[i - 1]!, line[i]!));
  return out;
}

/** Turns one Valhalla trip into a MoveAU route (incidents are added separately). */
export function routeFromTrip(trip: ValhallaTrip, mode: TravelMode): Omit<Route, 'incidents' | 'cameras' | 'cameraRoads' | 'speedZones'> {
  const geometry: Array<[number, number]> = [];
  const steps: RouteStep[] = [];
  const legs: RouteLeg[] = [];
  let travelled = 0;
  trip.legs.forEach((leg, legIndex) => {
    const offset = geometry.length === 0 ? 0 : geometry.length - 1;
    const points = decodePolyline(leg.shape, 6);
    geometry.push(...(geometry.length === 0 ? points : points.slice(1)));
    const lastLeg = legIndex === trip.legs.length - 1;
    let legMetres = 0;
    let legSeconds = 0;
    for (const maneuver of leg.maneuvers) {
      legMetres += maneuver.length * 1000;
      legSeconds += maneuver.time;
      // The end of a leg before the last is a stop, not the destination: the app names the stop when it gets there.
      const stopHere = !lastLeg && (maneuver.type === 4 || maneuver.type === 5 || maneuver.type === 6);
      if (stopHere) {
        steps.push({
          instruction: 'Arrive at your stop.',
          spokenBefore: 'You have reached your stop.',
          spokenAlert: null,
          spokenAfter: null,
          type: maneuver.type,
          streetNames: maneuver.street_names ?? [],
          distanceMetres: Math.round(maneuver.length * 1000),
          durationSeconds: Math.round(maneuver.time),
          startIndex: maneuver.begin_shape_index + offset,
          endIndex: maneuver.end_shape_index + offset,
        });
        continue;
      }
      steps.push({
        instruction: maneuver.instruction,
        spokenBefore: maneuver.verbal_pre_transition_instruction ?? null,
        spokenAlert: maneuver.verbal_transition_alert_instruction ?? null,
        spokenAfter: maneuver.verbal_post_transition_instruction ?? null,
        type: maneuver.type,
        streetNames: maneuver.street_names ?? [],
        distanceMetres: Math.round(maneuver.length * 1000),
        durationSeconds: Math.round(maneuver.time),
        startIndex: maneuver.begin_shape_index + offset,
        endIndex: maneuver.end_shape_index + offset,
        ...(mode === 'drive' && lanesFromValhalla(maneuver.lanes) ? { lanes: lanesFromValhalla(maneuver.lanes)! } : {}),
      });
    }
    const distanceMetres = Math.round((leg.summary?.length ?? legMetres / 1000) * 1000);
    travelled += distanceMetres;
    legs.push({ distanceMetres, durationSeconds: Math.round(leg.summary?.time ?? legSeconds), endMetres: travelled });
  });
  // OpenStreetMap knows which roads are tolled but not what they charge: a toll road makes the route 'tolled', no toll road says nothing.
  const tolled = mode === 'drive' && trip.legs.some((leg) => leg.maneuvers.some((m) => m.toll));
  return { mode, ...(tolled ? { toll: { kind: 'tolled' as const } } : {}), distanceMetres: Math.round(trip.summary.length * 1000), durationSeconds: Math.round(trip.summary.time), geometry, steps, ...(legs.length > 1 ? { legs } : {}) };
}

// ---------------------------------------------------------------------------
// Photon (place search)
// ---------------------------------------------------------------------------

interface PhotonFeature {
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: {
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
    postcode?: string;
    countrycode?: string;
    osm_key?: string;
    osm_value?: string;
    osm_type?: string;
    osm_id?: number;
  };
}

export interface PhotonResponse {
  features?: PhotonFeature[];
}

/** OpenStreetMap place values that are suburbs or towns to a traveller. */
const SUBURB_VALUES = new Set(['suburb', 'locality', 'town', 'village', 'hamlet', 'city', 'neighbourhood', 'quarter']);

const STATE_SHORT: Record<string, string> = {
  'New South Wales': 'NSW',
  Victoria: 'VIC',
  Queensland: 'QLD',
  'Western Australia': 'WA',
  'South Australia': 'SA',
  Tasmania: 'TAS',
  'Australian Capital Territory': 'ACT',
  'Northern Territory': 'NT',
};

/** The kinds of place a traveller calls a restaurant, as OpenStreetMap tags them, and how the app names each. */
export const EATERY_KINDS: Record<string, string> = { restaurant: 'Restaurant', cafe: 'Cafe', fast_food: 'Fast food', food_court: 'Food court', ice_cream: 'Ice cream', pub: 'Pub', bar: 'Bar' };

/** A place to eat found by name anywhere in Australia. */
export interface Eatery {
  /** OpenStreetMap's id ("osm:N123"), stable across searches, so it can be saved on the phone and found again. */
  id: string;
  name: string;
  address: string;
  location: LngLat;
  kind: string;
  /** Google's average rating (1 to 5) and how many people gave one; only when Google was asked for them. */
  rating?: number;
  ratings?: number;
}

/** Restaurants, cafes and the like from a Photon answer, Australian ones only; a place with no name is nobody's favourite. */
export function eateriesFromPhoton(response: PhotonResponse): Eatery[] {
  const seen = new Set<string>();
  const eateries: Eatery[] = [];
  for (const place of placesFromPhoton(response)) {
    if (!place.kind || !(place.kind in EATERY_KINDS)) continue;
    const raw = (response.features ?? []).find((f) => f.properties.name === place.name && f.geometry.coordinates[0] === place.location.lng && f.geometry.coordinates[1] === place.location.lat);
    const id = raw?.properties.osm_id !== undefined ? `osm:${raw.properties.osm_type ?? ''}${raw.properties.osm_id}` : `at:${place.location.lng.toFixed(5)},${place.location.lat.toFixed(5)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    eateries.push({ id, name: place.name, address: place.address, location: place.location, kind: place.kind });
  }
  return eateries;
}

export function placesFromPhoton(response: PhotonResponse): Place[] {
  const seen = new Set<string>();
  const places: Place[] = [];
  for (const feature of response.features ?? []) {
    const p = feature.properties;
    if (p.countrycode && p.countrycode.toUpperCase() !== 'AU') continue;
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const name = p.name ?? (street || p.city || p.locality || p.district);
    if (!name) continue;
    const area = p.district ?? p.locality ?? p.city ?? p.county;
    const state = p.state ? (STATE_SHORT[p.state] ?? p.state) : null;
    // The way other apps write it: "Bennelong Point, Sydney NSW 2000"; a suburb is "NSW 2000".
    const locality = [area !== name ? area : null, [state, p.postcode].filter(Boolean).join(' ') || null].filter(Boolean).join(' ');
    const address = [street !== name && street ? street : null, locality || null].filter(Boolean).join(', ');
    const [lng, lat] = feature.geometry.coordinates;
    const key = `${name}|${address}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = p.osm_value ?? null;
    // OpenStreetMap names a railway station by the place alone ("Schofields"); the traveller reads "Schofields Station", as Transport for NSW writes it.
    const station = (kind === 'station' || kind === 'halt') && p.osm_key === 'railway' && !/\b(station|wharf|interchange)\b/i.test(name);
    places.push({ name: station ? `${name} Station` : name, address, location: { lng, lat }, kind: kind && SUBURB_VALUES.has(kind) ? 'suburb' : kind });
  }
  return places;
}

// ---------------------------------------------------------------------------
// OSRM: a second free OpenStreetMap router, for when Google and Valhalla both cannot answer
// ---------------------------------------------------------------------------

export interface OsrmStep {
  distance: number;
  duration: number;
  name?: string;
  ref?: string;
  geometry: { coordinates: Array<[number, number]> };
  maneuver: { type: string; modifier?: string; exit?: number };
}
export interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: { coordinates: Array<[number, number]> };
  legs: Array<{ distance: number; duration: number; steps: OsrmStep[] }>;
}
export interface OsrmResponse {
  code: string;
  routes?: OsrmRoute[];
}

/** The OSRM servers' profile paths for each way of travelling: FOSSGIS runs car, bike and foot; the OSRM demo is car only. */
export function osrmUrl(base: string, mode: TravelMode, points: LngLat[], alternatives: boolean): string | null {
  const root = base.replace(/\/$/, '');
  const fossgis = /routing\.openstreetmap\.de/.test(root);
  const profile = mode === 'drive' ? (fossgis ? 'routed-car/route/v1/driving' : 'route/v1/driving') : !fossgis ? null : mode === 'walk' ? 'routed-foot/route/v1/foot' : 'routed-bike/route/v1/bike';
  if (!profile) return null;
  const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  return `${root}/${profile}/${coords}?overview=full&geometries=geojson&steps=true&alternatives=${alternatives ? 'true' : 'false'}`;
}

const TURN_TYPE: Record<string, number> = { straight: 8, 'slight right': 9, right: 10, 'sharp right': 11, uturn: 12, 'sharp left': 14, left: 15, 'slight left': 16 };
const TURN_WORD: Record<string, string> = { straight: 'Continue straight', 'slight right': 'Bear right', right: 'Turn right', 'sharp right': 'Turn sharp right', uturn: 'Make a U-turn', 'sharp left': 'Turn sharp left', left: 'Turn left', 'slight left': 'Bear left' };

/** One OSRM step as a MoveAU step: Valhalla's manoeuvre numbers, so guidance works the same, and a plain instruction. */
function osrmInstruction(step: OsrmStep, last: boolean): { type: number; instruction: string } {
  const road = step.name || step.ref || '';
  const onto = road ? ` onto ${road}` : '';
  const modifier = step.maneuver.modifier ?? 'straight';
  switch (step.maneuver.type) {
    case 'depart':
      return { type: 1, instruction: road ? `Head off on ${road}.` : 'Head off.' };
    case 'arrive':
      return { type: 4, instruction: last ? 'You have arrived at your destination.' : 'Arrive at your stop.' };
    case 'roundabout':
    case 'rotary':
      return { type: 26, instruction: `At the roundabout, take the ${ordinal(step.maneuver.exit ?? 1)} exit${onto}.` };
    case 'exit roundabout':
    case 'exit rotary':
      return { type: 27, instruction: `Exit the roundabout${onto}.` };
    case 'merge':
      return { type: 25, instruction: `Merge${onto}.` };
    case 'on ramp':
      return { type: modifier.includes('left') ? 19 : 18, instruction: `Take the ramp${onto}.` };
    case 'off ramp':
      return { type: modifier.includes('left') ? 21 : 20, instruction: `Take the exit${onto}.` };
    case 'fork':
      return { type: modifier.includes('left') ? 24 : modifier.includes('right') ? 23 : 22, instruction: `Keep ${modifier.includes('left') ? 'left' : modifier.includes('right') ? 'right' : 'straight'} at the fork${onto}.` };
    case 'new name':
    case 'continue':
      return { type: 8, instruction: `Continue${onto}.` };
    default:
      return { type: TURN_TYPE[modifier] ?? 8, instruction: `${TURN_WORD[modifier] ?? 'Continue'}${onto}.` };
  }
}

export function routeFromOsrm(route: OsrmRoute, mode: TravelMode): Omit<Route, 'incidents' | 'cameras' | 'cameraRoads' | 'speedZones'> {
  const geometry: Array<[number, number]> = [];
  const steps: RouteStep[] = [];
  const legs: RouteLeg[] = [];
  let travelled = 0;
  route.legs.forEach((leg, legIndex) => {
    const lastLeg = legIndex === route.legs.length - 1;
    leg.steps.forEach((step, stepIndex) => {
      const points = step.geometry.coordinates;
      const start = geometry.length === 0 ? 0 : geometry.length - 1;
      geometry.push(...(geometry.length === 0 ? points : points.slice(1)));
      const end = Math.max(start, geometry.length - 1);
      const lastStep = stepIndex === leg.steps.length - 1;
      const { type, instruction } = osrmInstruction(step, lastLeg && lastStep);
      steps.push({
        instruction,
        spokenBefore: instruction,
        spokenAlert: null,
        spokenAfter: step.distance >= 200 && !lastStep ? `Continue for ${step.distance >= 1000 ? `${Math.round(step.distance / 100) / 10} kilometres` : `${Math.round(step.distance / 50) * 50} metres`}.` : null,
        type,
        streetNames: [step.name, step.ref].filter((name): name is string => !!name),
        distanceMetres: Math.round(step.distance),
        durationSeconds: Math.round(step.duration),
        startIndex: start,
        endIndex: end,
      });
    });
    travelled += Math.round(leg.distance);
    legs.push({ distanceMetres: Math.round(leg.distance), durationSeconds: Math.round(leg.duration), endMetres: travelled });
  });
  if (!geometry.length) geometry.push(...route.geometry.coordinates);
  return { mode, distanceMetres: Math.round(route.distance), durationSeconds: Math.round(route.duration), geometry, steps, ...(legs.length > 1 ? { legs } : {}) };
}

// ---------------------------------------------------------------------------
// Speed limits in stretches, and roundabouts a route goes through
// ---------------------------------------------------------------------------

/** Points per trace request: a short stretch is matched in well under a second, where a whole long route can time out. */
export const TRACE_CHUNK_POINTS = 350;

export interface TraceChunk {
  geometry: Array<[number, number]>;
  /** Where along the whole route this stretch starts and how long it is, so its zones can be placed. */
  startMetres: number;
  lengthMetres: number;
}

/**
 * The route's line cut into stretches short enough to be matched quickly, each starting where the one before ended.
 * The line is thinned first to at most TRACE_POINTS_MAX points, as one trace request would be.
 */
export function traceChunks(geometry: Array<[number, number]>, along: number[]): TraceChunk[] {
  const every = Math.max(1, Math.ceil(geometry.length / TRACE_POINTS_MAX));
  const indices: number[] = [];
  for (let i = 0; i < geometry.length; i++) if (i % every === 0 || i === geometry.length - 1) indices.push(i);
  const chunks: TraceChunk[] = [];
  for (let start = 0; start < indices.length - 1; start += TRACE_CHUNK_POINTS - 1) {
    const part = indices.slice(start, start + TRACE_CHUNK_POINTS);
    if (part.length < 2) break;
    chunks.push({ geometry: part.map((i) => geometry[i]!), startMetres: along[part[0]!]!, lengthMetres: along[part[part.length - 1]!]! - along[part[0]!]! });
  }
  return chunks;
}

/** The zones of each stretch moved to their place along the whole route, neighbours with one limit joined. */
export function joinZones(parts: Array<{ startMetres: number; zones: SpeedZone[] }>): SpeedZone[] {
  const out: SpeedZone[] = [];
  for (const part of [...parts].sort((a, b) => a.startMetres - b.startMetres)) {
    for (const zone of part.zones) {
      const start = Math.round(zone.startMetres + part.startMetres);
      const end = Math.round(zone.endMetres + part.startMetres);
      const last = out[out.length - 1];
      if (last && last.kmh === zone.kmh && Math.abs(last.endMetres - start) <= 2) last.endMetres = end;
      else out.push({ startMetres: start, endMetres: end, kmh: zone.kmh });
    }
  }
  return out;
}

export interface RoundaboutOnMap {
  lng: number;
  lat: number;
  /** About how far from the centre the ring runs, metres; 0 for a mini roundabout. */
  radius: number;
  /** The bearing from the centre of each road leaving it. */
  exits: number[];
}

/** Manoeuvre numbers already about a roundabout (enter, exit). */
const ROUNDABOUT_TYPES = new Set([26, 27]);

/**
 * A route's steps with its roundabouts said properly, from the mapped roundabouts (OpenStreetMap, with each exit's
 * bearing). A turn the router described as "Turn left onto X" where the route goes round a roundabout becomes "At
 * the roundabout, take the first exit onto X"; a roundabout the route goes straight through without a word gets a
 * step of its own, so it is announced ahead like a turn. Steps the router already made about the roundabout stay.
 * Roundabouts the route only passes beside are left alone: a route counts as going through one only when its line
 * runs along the ring and leaves by a mapped exit.
 */
export function withRoundabouts<T extends { geometry: Array<[number, number]>; steps: RouteStep[] }>(route: T, roundabouts: RoundaboutOnMap[]): T {
  if (!roundabouts.length || route.geometry.length < 2) return route;
  const geometry = route.geometry;
  const along = cumulativeAlong(geometry);
  let steps = route.steps.map((step) => ({ ...step }));
  let changed = false;
  for (const roundabout of roundabouts) {
    const centre: [number, number] = [roundabout.lng, roundabout.lat];
    const ring = roundabout.radius >= 8;
    const reach = Math.max(roundabout.radius, 6) + 8;
    // The points of the line inside the roundabout.
    let first = -1;
    let last = -1;
    let nearest = Infinity;
    for (let i = 0; i < geometry.length; i++) {
      const distance = metresBetween(geometry[i]!, centre);
      nearest = Math.min(nearest, distance);
      if (distance <= reach) {
        if (first < 0) first = i;
        last = i;
      }
    }
    // Through it, not beside it: the line runs along the ring (or through a mini roundabout's point).
    if (first < 0 || nearest > (ring ? roundabout.radius + 4 : 6)) continue;
    const entryPoint = ring ? geometry[first]! : geometry[Math.max(0, first - 1)]!;
    const leavePoint = ring ? geometry[last]! : geometry[Math.min(geometry.length - 1, last + 1)]!;
    if (entryPoint === leavePoint) continue;
    const exit = exitNumber(bearingBetween(centre, entryPoint), bearingBetween(centre, leavePoint), roundabout.exits);
    if (exit === null) continue;
    // The step whose manoeuvre is at this roundabout, if the router made one.
    const at = steps.findIndex((step, index) => index > 0 && ((step.startIndex >= first - 1 && step.startIndex <= last + 1) || metresBetween(geometry[step.startIndex]!, centre) <= reach + 15));
    if (at >= 0) {
      const step = steps[at]!;
      if (ROUNDABOUT_TYPES.has(step.type)) continue;
      const onto = step.streetNames[0] ? ` onto ${step.streetNames[0]}` : '';
      const instruction = `At the roundabout, take the ${ordinal(exit)} exit${onto}.`;
      steps[at] = { ...step, type: 26, instruction, spokenBefore: instruction, spokenAlert: instruction };
      changed = true;
      continue;
    }
    // Straight through with no word from the router: a step of its own, cut out of the step it falls in.
    const k = steps.findIndex((step) => step.startIndex <= first && first < step.endIndex);
    if (k < 0) continue;
    const owner = steps[k]!;
    // Not within a few car lengths of the manoeuvre before or after: that one already covers it.
    if (along[first]! - along[owner.startIndex]! < 30 || along[owner.endIndex]! - along[first]! < 30) continue;
    const share = (along[first]! - along[owner.startIndex]!) / Math.max(1, along[owner.endIndex]! - along[owner.startIndex]!);
    const instruction = `At the roundabout, take the ${ordinal(exit)} exit${owner.streetNames[0] ? ` to stay on ${owner.streetNames[0]}` : ''}.`;
    const inserted: RouteStep = {
      instruction,
      spokenBefore: instruction,
      spokenAlert: instruction,
      spokenAfter: null,
      type: 26,
      streetNames: owner.streetNames,
      distanceMetres: Math.round(along[owner.endIndex]! - along[first]!),
      durationSeconds: Math.round(owner.durationSeconds * (1 - share)),
      startIndex: first,
      endIndex: owner.endIndex,
    };
    steps[k] = { ...owner, endIndex: first, distanceMetres: Math.round(along[first]! - along[owner.startIndex]!), durationSeconds: Math.round(owner.durationSeconds * share), spokenAfter: null };
    steps = [...steps.slice(0, k + 1), inserted, ...steps.slice(k + 1)];
    changed = true;
  }
  return changed ? { ...route, steps } : route;
}
