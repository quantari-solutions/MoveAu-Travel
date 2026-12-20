import type { JourneyLeg, LngLat } from '@moveau/shared-types';

/**
 * Trip estimates without a routing engine: a small rail network for public
 * transport, and straight-line distances with detour factors for roads,
 * walking and cycling. Every leg built here is ESTIMATED and says so.
 */

export interface NetworkStation {
  id: string;
  name: string;
  location: LngLat;
}

export interface NetworkLine {
  /** Internal id; two branches of one line share a code. */
  id: string;
  /** What travellers see and what service alerts name in routeIds, e.g. "M1" or "T1". */
  code: string;
  name: string;
  mode: 'train' | 'metro';
  headwayMinutes: number;
  /** Average speed between stations, before a minute's stop at each. */
  speedKmh: number;
  stationIds: string[];
}

export interface TransitNetwork {
  id: string;
  synthetic: boolean;
  stations: NetworkStation[];
  lines: NetworkLine[];
  /** Adult fare by distance band; null when fares are not known. */
  fareBands: Array<{ maxKm: number; cents: number }> | null;
  fareNote: string;
}

/** One ride on one line. stationIds lists every station passed, both ends included. */
export interface Ride {
  lineId: string;
  code: string;
  lineName: string;
  mode: 'train' | 'metro';
  fromStationId: string;
  toStationId: string;
  stationIds: string[];
  minutes: number;
  km: number;
}

export interface TransitPlan {
  legs: JourneyLeg[];
  rides: Ride[];
  totalMinutes: number;
  transitKm: number;
  accessStationId: string;
  egressStationId: string;
}

const EARTH_RADIUS_M = 6_371_000;

export function straightMetres(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Distance from a point to the segment a-b, and how far along it the closest point lies (0 at a, 1 at b). */
export function distanceToSegment(point: LngLat, a: LngLat, b: LngLat): { metres: number; along: number } {
  // A local flat projection is accurate enough over a city.
  const kx = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180)) * 111_320;
  const ky = 110_540;
  const bx = (b.lng - a.lng) * kx;
  const by = (b.lat - a.lat) * ky;
  const px = (point.lng - a.lng) * kx;
  const py = (point.lat - a.lat) * ky;
  const lengthSquared = bx * bx + by * by;
  const along = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, (px * bx + py * by) / lengthSquared));
  return { metres: Math.hypot(px - along * bx, py - along * by), along };
}

// One formatter per time zone: building an Intl.DateTimeFormat per call holds
// native memory the garbage collector does not see.
const clocks = new Map<string, Intl.DateTimeFormat>();

/** Day of week (0 Sunday) and minutes past midnight in a time zone. */
export function localClock(epochMs: number, timeZone = 'Australia/Sydney'): { day: number; minutes: number } {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-AU', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    clocks.set(timeZone, clock);
  }
  const parts = clock.formatToParts(epochMs);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '0';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { day: day < 0 ? 0 : day, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

export const WALK_KMH = 4.8;
export const WALK_FACTOR = 1.25;
export const CYCLE_KMH = 16;
export const ROAD_FACTOR = 1.3;
const BUS_KMH = 22;
const BUS_WAIT_MINUTES = 6;
const TRANSFER_MINUTES = 3;

const leg = (mode: JourneyLeg['mode'], label: string, minutes: number, distanceKm: number | null = null): JourneyLeg => ({
  mode,
  label,
  durationMinutes: Math.max(1, Math.round(minutes)),
  distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
  state: 'ESTIMATED',
});

export function walkMinutes(straight: number): number {
  return ((straight * WALK_FACTOR) / 1000 / WALK_KMH) * 60;
}

/** True on weekday mornings and afternoons when Sydney roads are busiest. */
export function isPeak(epochMs: number, timeZone = 'Australia/Sydney'): boolean {
  const { day, minutes } = localClock(epochMs, timeZone);
  if (day === 0 || day === 6) return false;
  return (minutes >= 420 && minutes <= 570) || (minutes >= 960 && minutes <= 1110);
}

export interface DriveEstimate {
  km: number;
  minutes: number;
  peak: boolean;
}

/** Road distance and time from the straight line: a detour factor and a typical speed for the distance. */
export function estimateDrive(from: LngLat, to: LngLat, departAt: number): DriveEstimate {
  const km = (straightMetres(from, to) / 1000) * ROAD_FACTOR;
  const speed = km < 5 ? 28 : km < 15 ? 38 : km < 40 ? 50 : km < 100 ? 65 : 85;
  const peak = km < 100 && isPeak(departAt);
  const minutes = (km / speed) * 60 * (peak ? 1.35 : 1) + 2;
  return { km: Math.round(km * 10) / 10, minutes: Math.max(2, Math.round(minutes)), peak };
}

export function estimateWalk(from: LngLat, to: LngLat): { km: number; minutes: number } {
  const straight = straightMetres(from, to);
  return { km: Math.round(((straight * WALK_FACTOR) / 1000) * 10) / 10, minutes: Math.max(1, Math.round(walkMinutes(straight))) };
}

export function estimateCycle(from: LngLat, to: LngLat): { km: number; minutes: number } {
  const km = (straightMetres(from, to) / 1000) * ROAD_FACTOR;
  return { km: Math.round(km * 10) / 10, minutes: Math.max(1, Math.round((km / CYCLE_KMH) * 60)) };
}

export function fareCents(network: TransitNetwork, km: number): number | null {
  if (!network.fareBands) return null;
  return (network.fareBands.find((band) => km <= band.maxKm) ?? network.fareBands[network.fareBands.length - 1])?.cents ?? null;
}

interface Access {
  stationId: string;
  minutes: number;
  leg: JourneyLeg;
}

/** Ways to reach (or leave) stations from a point: walking up to maxWalkMetres, otherwise a bus up to maxBusKm. */
function accessTo(network: TransitNetwork, point: LngLat, direction: 'to' | 'from', maxWalkMetres: number, maxBusKm: number): Access[] {
  const result: Access[] = [];
  for (const station of network.stations) {
    const straight = straightMetres(point, station.location);
    const name = `${station.name} Station`;
    if (straight <= maxWalkMetres) {
      const minutes = walkMinutes(straight);
      result.push({ stationId: station.id, minutes, leg: leg('walk', direction === 'to' ? `Walk to ${name}` : 'Walk to your destination', minutes, (straight * WALK_FACTOR) / 1000) });
    } else if (straight <= maxBusKm * 1000) {
      const km = (straight / 1000) * ROAD_FACTOR;
      const minutes = BUS_WAIT_MINUTES + (km / BUS_KMH) * 60;
      result.push({ stationId: station.id, minutes, leg: leg('bus', direction === 'to' ? `Bus to ${name} (estimated, includes the wait)` : 'Bus to your destination (estimated, includes the wait)', minutes, km) });
    }
  }
  return result;
}

export interface RouteOptions {
  /** Start at this station instead of from the origin point (Park&Ride). */
  startStationId?: string;
  maxWalkMetres?: number;
  maxBusKm?: number;
}

/**
 * The quickest way through the network from one point to another:
 * Dijkstra over (station, line), with waits of half the headway and a
 * transfer penalty, plus walking transfers between stations close together.
 */
export function routeTransit(network: TransitNetwork, from: LngLat, to: LngLat, options: RouteOptions = {}): TransitPlan | null {
  const stations = new Map(network.stations.map((station) => [station.id, station]));
  const maxWalk = options.maxWalkMetres ?? 1200;
  const maxBus = options.maxBusKm ?? 8;
  const access = options.startStationId
    ? stations.has(options.startStationId)
      ? [{ stationId: options.startStationId, minutes: 0, leg: null as JourneyLeg | null }]
      : []
    : accessTo(network, from, 'to', maxWalk, maxBus).map((item) => ({ ...item, leg: item.leg as JourneyLeg | null }));
  const egress = new Map<string, Access>();
  for (const item of accessTo(network, to, 'from', maxWalk, maxBus)) egress.set(item.stationId, item);
  if (!access.length || !egress.size) return null;

  const hop = (line: NetworkLine, a: string, b: string) => {
    const km = (straightMetres(stations.get(a)!.location, stations.get(b)!.location) / 1000) * 1.15;
    return { km, minutes: (km / line.speedKmh) * 60 + 1 };
  };
  const linesAt = new Map<string, NetworkLine[]>();
  for (const line of network.lines) for (const id of line.stationIds) linesAt.set(id, [...(linesAt.get(id) ?? []), line]);
  const nearby = new Map<string, Array<{ id: string; minutes: number }>>();
  for (const a of network.stations) {
    nearby.set(
      a.id,
      network.stations.filter((b) => b.id !== a.id && straightMetres(a.location, b.location) <= 450).map((b) => ({ id: b.id, minutes: walkMinutes(straightMetres(a.location, b.location)) + 2 })),
    );
  }

  type State = { station: string; line: string };
  const key = (state: State) => `${state.station}|${state.line}`;
  const best = new Map<string, number>();
  const previous = new Map<string, { from: string | null; access?: number }>();
  const lineById = new Map(network.lines.map((line) => [line.id, line]));
  const queue: Array<{ cost: number; state: State }> = [];
  const push = (cost: number, state: State, from: string | null, accessIndex?: number) => {
    const id = key(state);
    if (cost >= (best.get(id) ?? Infinity)) return;
    best.set(id, cost);
    previous.set(id, { from, access: accessIndex });
    queue.push({ cost, state });
  };
  access.forEach((item, index) => {
    for (const line of linesAt.get(item.stationId) ?? []) push(item.minutes + line.headwayMinutes / 2, { station: item.stationId, line: line.id }, null, index);
  });
  const done = new Set<string>();
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const { cost, state } = queue.shift()!;
    const id = key(state);
    if (done.has(id)) continue;
    done.add(id);
    const line = lineById.get(state.line)!;
    const index = line.stationIds.indexOf(state.station);
    for (const next of [index - 1, index + 1]) {
      const nextId = line.stationIds[next];
      if (nextId) push(cost + hop(line, state.station, nextId).minutes, { station: nextId, line: line.id }, id);
    }
    for (const other of linesAt.get(state.station) ?? []) {
      if (other.id !== line.id && other.code !== line.code) push(cost + TRANSFER_MINUTES + other.headwayMinutes / 2, { station: state.station, line: other.id }, id);
    }
    for (const walk of nearby.get(state.station) ?? []) {
      for (const other of linesAt.get(walk.id) ?? []) push(cost + walk.minutes + other.headwayMinutes / 2, { station: walk.id, line: other.id }, id);
    }
  }

  let finish: { id: string; total: number } | null = null;
  for (const [id, cost] of best) {
    const out = egress.get(id.split('|')[0]!);
    if (out && (!finish || cost + out.minutes < finish.total)) finish = { id, total: cost + out.minutes };
  }
  if (!finish) return null;

  // Walk back from the finish to the start.
  const path: string[] = [];
  let cursor: string | null = finish.id;
  let accessIndex = 0;
  while (cursor) {
    path.unshift(cursor);
    const step = previous.get(cursor);
    if (!step) break;
    if (step.from === null) accessIndex = step.access ?? 0;
    cursor = step.from;
  }
  const states = path.map((id) => ({ station: id.split('|')[0]!, line: id.split('|')[1]! }));
  type Segment = { ride: Ride } | { walkTo: string; minutes: number };
  const segments: Segment[] = [];
  let current: Ride | null = null;
  let previousState: State | null = null;
  for (const state of states) {
    const line = lineById.get(state.line)!;
    if (current && previousState && current.lineId === state.line) {
      const step = hop(line, previousState.station, state.station);
      current.minutes += step.minutes;
      current.km += step.km;
      current.stationIds.push(state.station);
      current.toStationId = state.station;
    } else {
      if (current) segments.push({ ride: current });
      if (previousState && previousState.station !== state.station) {
        segments.push({ walkTo: state.station, minutes: nearby.get(previousState.station)?.find((item) => item.id === state.station)?.minutes ?? 5 });
      }
      current = { lineId: line.id, code: line.code, lineName: line.name, mode: line.mode, fromStationId: state.station, toStationId: state.station, stationIds: [state.station], minutes: 0, km: 0 };
    }
    previousState = state;
  }
  if (current) segments.push({ ride: current });
  // A ride that starts and ends at one station is no ride at all.
  const kept = segments.filter((segment) => !('ride' in segment) || segment.ride.stationIds.length > 1);
  const rides = kept.flatMap((segment) => ('ride' in segment ? [segment.ride] : []));
  if (!rides.length) return null;
  const legs: JourneyLeg[] = [];
  const start = access[accessIndex]!;
  if (start.leg) legs.push(start.leg);
  let ridden = 0;
  for (const segment of kept) {
    if ('walkTo' in segment) {
      legs.push(leg('walk', `Walk to ${stations.get(segment.walkTo)!.name} Station`, segment.minutes));
      continue;
    }
    const { ride } = segment;
    const line = lineById.get(ride.lineId)!;
    const kind = ride.mode === 'metro' ? 'Metro' : 'train';
    legs.push(leg('wait', `Wait for the ${ride.code} ${kind}`, line.headwayMinutes / 2 + (ridden ? TRANSFER_MINUTES : 0)));
    legs.push(leg(ride.mode, `${ride.code} ${kind} to ${stations.get(ride.toStationId)!.name}`, ride.minutes, ride.km));
    ridden += 1;
  }
  const last = rides[rides.length - 1]!;
  const out = egress.get(last.toStationId);
  if (!out) return null;
  legs.push(out.leg);
  return {
    legs,
    rides: rides.map((ride) => ({ ...ride, minutes: Math.round(ride.minutes), km: Math.round(ride.km * 10) / 10 })),
    totalMinutes: legs.reduce((sum, item) => sum + item.durationMinutes, 0),
    transitKm: Math.round(rides.reduce((sum, ride) => sum + ride.km, 0) * 10) / 10,
    accessStationId: start.stationId,
    egressStationId: last.toStationId,
  };
}

/** The stations a ride passes between two stations on one line, for matching alerts to a curated journey. */
export function rideBetween(network: TransitNetwork, code: string, fromStationId: string, toStationId: string): Ride | null {
  const stations = new Map(network.stations.map((station) => [station.id, station]));
  for (const line of network.lines) {
    if (line.code !== code) continue;
    const a = line.stationIds.indexOf(fromStationId);
    const b = line.stationIds.indexOf(toStationId);
    if (a < 0 || b < 0 || a === b) continue;
    const stationIds = a < b ? line.stationIds.slice(a, b + 1) : line.stationIds.slice(b, a + 1).reverse();
    let km = 0;
    for (let index = 1; index < stationIds.length; index++) km += (straightMetres(stations.get(stationIds[index - 1]!)!.location, stations.get(stationIds[index]!)!.location) / 1000) * 1.15;
    return { lineId: line.id, code, lineName: line.name, mode: line.mode, fromStationId, toStationId, stationIds, minutes: Math.round((km / line.speedKmh) * 60 + stationIds.length - 1), km: Math.round(km * 10) / 10 };
  }
  return null;
}
