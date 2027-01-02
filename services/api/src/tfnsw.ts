import type { LegStop, LngLat } from '@moveau/shared-types';
import type { LiveAlert, LiveLeg, LiveTransitJourney } from '@moveau/trips';
import { straightMetres } from '@moveau/journey-planner';
import { estimateOpalFares, opalModeOf, type FareLeg, type FareStop, type RailDistances } from './opal-fares';
import type { Place } from './routing';

/**
 * Transport for NSW Trip Planner APIs: the stop finder (places as you type)
 * and trip planning (public transport journeys with real-time times, alerts
 * and Opal fares). Same key and daily quota as the other TfNSW APIs.
 * Request parameters follow TfNSW's Trip Planner API reference (EFA
 * "rapidJSON"); the parsers accept only what they can check and skip the rest.
 */

export const TFNSW_BASE = 'https://api.transport.nsw.gov.au';
const TP_VERSION = '10.2.1.42';

export type TfnswFailure = 'not_configured' | 'not_subscribed' | 'rate_limited' | 'unreachable' | 'timed_out' | 'bad_response' | 'upstream_error' | 'daily_cap';

export class TfnswError extends Error {
  constructor(
    readonly failure: TfnswFailure,
    message: string,
    readonly status: number | null = null,
    /** The network error code (ECONNREFUSED, ENOTFOUND…), for the log. */
    readonly cause_code: string | null = null,
  ) {
    super(message);
  }
}

export interface TfnswClient {
  readonly configured: boolean;
  get(path: string, params: Record<string, string>): Promise<unknown>;
}

export interface TfnswOptions {
  fetch: typeof fetch;
  apiKey: string | null | undefined;
  now: () => number;
  /** Calls a day from the API itself (trip planning, place search, history), apart from the ingestion worker's budget. */
  dailyLimit: number;
}

/** The low-level code of a failed fetch: Node puts it on `cause`. */
export function networkCode(error: unknown): string | null {
  const cause = (error as { cause?: { code?: unknown; name?: unknown } } | null)?.cause;
  if (cause && typeof cause.code === 'string') return cause.code.slice(0, 40);
  if (cause && typeof cause.name === 'string') return cause.name.slice(0, 40);
  return null;
}

export function createTfnswClient(options: TfnswOptions): TfnswClient {
  let day = -1;
  let used = 0;
  return {
    configured: Boolean(options.apiKey),
    async get(path, params) {
      if (!options.apiKey) throw new TfnswError('not_configured', 'No Transport for NSW key is set on the server.');
      const today = Math.floor(options.now() / 86_400_000);
      if (today !== day) {
        day = today;
        used = 0;
      }
      if (used >= options.dailyLimit) throw new TfnswError('daily_cap', 'MoveAU has used its Transport for NSW requests for today.');
      used++;
      let response: Response;
      try {
        response = await options.fetch(`${TFNSW_BASE}${path}?${new URLSearchParams(params)}`, {
          headers: { Authorization: `apikey ${options.apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(12_000),
        });
      } catch (error) {
        const timedOut = (error as Error).name === 'TimeoutError';
        throw new TfnswError(timedOut ? 'timed_out' : 'unreachable', timedOut ? 'Transport for NSW did not answer in time.' : 'Transport for NSW could not be reached.', null, networkCode(error));
      }
      if (response.status === 401 || response.status === 403) {
        throw new TfnswError('not_subscribed', 'The Transport for NSW key on the server is not allowed to use this API. Add it to the MoveAU application in the TfNSW Open Data Hub.', response.status);
      }
      if (response.status === 429) throw new TfnswError('rate_limited', 'Transport for NSW is limiting requests just now.', 429);
      if (!response.ok) throw new TfnswError('upstream_error', `Transport for NSW answered with an error (HTTP ${response.status}).`, response.status);
      try {
        return (await response.json()) as unknown;
      } catch {
        throw new TfnswError('bad_response', 'Transport for NSW sent an answer MoveAU could not read.', response.status);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Small readers for untrusted JSON
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null);
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown, max = 160): string | null => {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return clean || null;
};
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
const time = (value: unknown): number | null => {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** TfNSW gives coordinates as [lat, lng]; accept either order and only points in or near Australia. */
export function lngLatOf(value: unknown): LngLat | null {
  const pair = arr(value);
  const a = num(pair[0]);
  const b = num(pair[1]);
  if (a === null || b === null) return null;
  const [lat, lng] = a < 0 && b > 0 ? [a, b] : b < 0 && a > 0 ? [b, a] : [null, null];
  if (lat === null || lng === null || lat < -45 || lat > -9 || lng < 112 || lng > 155) return null;
  return { lng: Math.round(lng * 1e6) / 1e6, lat: Math.round(lat * 1e6) / 1e6 };
}

// ---------------------------------------------------------------------------
// Stop finder: places as you type
// ---------------------------------------------------------------------------

/** Stop finder query: 'any' for suburbs, streets, places and stops together; 'stop' for stations and stops only. */
export function stopFinderParams(query: string, type: 'any' | 'stop' = 'any'): Record<string, string> {
  return { outputFormat: 'rapidJSON', type_sf: type, name_sf: query, coordOutputFormat: 'EPSG:4326', TfNSWSF: 'true', version: TP_VERSION };
}

const KIND_OF_TYPE: Record<string, { kind: string; label: string }> = {
  stop: { kind: 'station', label: 'Stop' },
  suburb: { kind: 'suburb', label: 'Suburb' },
  locality: { kind: 'suburb', label: 'Suburb' },
  street: { kind: 'street', label: 'Street' },
  poi: { kind: 'place', label: 'Place' },
  singlehouse: { kind: 'address', label: 'Address' },
  address: { kind: 'address', label: 'Address' },
};

/** Rail, Metro and light rail stops are stations; the rest are bus or ferry stops. */
const STATION_CLASSES = new Set([1, 2, 4]);
/** Transport for NSW's product classes, as the modes a stop serves. School buses (11) are buses. */
const STOP_MODE_OF_CLASS: Record<number, string> = { 1: 'train', 2: 'metro', 4: 'light_rail', 5: 'bus', 7: 'coach', 9: 'ferry', 11: 'bus' };
const MODE_ORDER = ['train', 'metro', 'light_rail', 'ferry', 'bus', 'coach'];

export function placesFromStopFinder(body: unknown, limit = 10): Place[] {
  const places: Place[] = [];
  const seen = new Set<string>();
  const locations = arr(obj(body)?.locations)
    .map((item) => obj(item))
    .filter((item): item is Obj => item !== null)
    .sort((a, b) => Number(b.isBest === true) - Number(a.isBest === true) || (num(b.matchQuality) ?? 0) - (num(a.matchQuality) ?? 0));
  for (const item of locations) {
    const type = str(item.type, 30)?.toLowerCase() ?? '';
    if (type === 'platform' || type === 'unknown') continue;
    const location = lngLatOf(item.coord);
    const fullName = str(item.name);
    if (!location || !fullName) continue;
    const parent = obj(item.parent);
    const area = str(parent?.name, 80)?.replace(/,\s*NSW$/i, '') ?? null;
    let name = (str(item.disassembledName) ?? fullName).replace(/,\s*NSW$/i, '');
    if (type === 'suburb' || type === 'locality') name = name.split(',')[0]!.trim();
    const classes = arr(item.productClasses).map(num).filter((value): value is number => value !== null);
    const known = KIND_OF_TYPE[type] ?? { kind: 'place', label: 'Place' };
    // A stop is a station when it carries trains, Metro or light rail; without product classes, when its name says station, wharf or light rail. The rest are bus stops.
    const isStation = classes.length ? classes.some((value) => STATION_CLASSES.has(value)) : /\b(station|wharf|light rail|interchange)\b/i.test(name);
    const kind = type === 'stop' && !isStation ? 'stop' : known.kind;
    // "Rouse Hill, NSW" (the server adds the postcode when it knows it); a suburb's own address is just "NSW".
    const address = area && area !== name ? `${area}, NSW` : 'NSW';
    const key = `${name.toLowerCase()}|${kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const stopId = type === 'stop' ? str(item.id, 40) : null;
    // What stops here, so the app can tell a train station from a bus stop or a wharf. Only what Transport for NSW says; never guessed.
    const modes = type === 'stop' ? MODE_ORDER.filter((mode) => classes.some((value) => STOP_MODE_OF_CLASS[value] === mode)) : [];
    places.push({ name, address, location, kind, ...(stopId ? { stopId } : {}), ...(modes.length ? { modes } : {}) });
    // Read past the limit: a station ranked below six bus stops of the same street must still be weighed before the cut.
    if (places.length >= limit * 4) break;
  }
  // Among the stops, stations (train, Metro, light rail) ahead of bus stops, so "Scho" offers Schofields Station before School Rd stops; suburbs, streets and places keep their slots.
  const slots = places.map((place, index) => (place.kind === 'station' || place.kind === 'stop' ? index : -1)).filter((index) => index >= 0);
  const stops = slots.map((index) => places[index]!);
  [...stops.filter((place) => place.kind === 'station'), ...stops.filter((place) => place.kind !== 'station')].forEach((place, at) => {
    places[slots[at]!] = place;
  });
  return places.slice(0, limit);
}

const stopIdCache = new Map<string, Promise<string | null>>();

/**
 * The Transport for NSW stop id of a station the traveller picked without one
 * (from OpenStreetMap, or a remembered trip): the stop finder is asked for stops
 * by that name, and the station within 600 m of the pick is taken. Null when
 * none is, so the trip is planned by position instead. Answers are kept, so a
 * station is looked up once.
 */
export function findStopId(tfnsw: TfnswClient, name: string, location: LngLat): Promise<string | null> {
  const key = `${name.toLowerCase()}|${location.lng.toFixed(3)},${location.lat.toFixed(3)}`;
  const hit = stopIdCache.get(key);
  if (hit) return hit;
  const pending = tfnsw
    .get('/v1/tp/stop_finder', stopFinderParams(name, 'stop'))
    .then((body) => {
      const cosLat = Math.cos((location.lat * Math.PI) / 180);
      const near = placesFromStopFinder(body, 10)
        .filter((place) => place.kind === 'station' && place.stopId)
        .map((place) => ({ place, metres: Math.hypot((place.location.lat - location.lat) * 111_000, (place.location.lng - location.lng) * 111_000 * cosLat) }))
        .filter((item) => item.metres <= 600)
        .sort((a, b) => a.metres - b.metres);
      return near[0]?.place.stopId ?? null;
    })
    .catch(() => {
      stopIdCache.delete(key);
      return null;
    });
  if (stopIdCache.size >= 500) stopIdCache.delete(stopIdCache.keys().next().value!);
  stopIdCache.set(key, pending);
  return pending;
}

// ---------------------------------------------------------------------------
// Trip planning
// ---------------------------------------------------------------------------

/** Sydney wall-clock date and time for the planner: itdDate YYYYMMDD, itdTime HHMM. */
export function sydneyDateTime(epochMs: number): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(epochMs)
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}${parts.month}${parts.day}`, time: `${parts.hour}${parts.minute}` };
}

const coordParam = (point: LngLat) => `${point.lng.toFixed(6)}:${point.lat.toFixed(6)}:EPSG:4326`;

/** An end of a trip: a point, or a Transport for NSW stop when the traveller named a station or stop. */
export type TripEnd = LngLat & { stopId?: string | null };

/** By stop id when the traveller named a station or stop, so the planner starts or ends at that stop itself; otherwise by coordinate. */
/**
 * How far the planner may walk at either end, in minutes. TfNSW's default is short (about 10 minutes),
 * which from a house can reach only the nearest bus stop: at night, with that stop's buses finished,
 * it offered tomorrow morning's school bus instead of a 15-minute walk to the station.
 */
export const WALK_MINUTES = 20;
export const LONGER_WALK_MINUTES = 40;

export function tripParams(from: TripEnd, to: TripEnd, at: number, timeKind: 'depart' | 'arrive', walkMinutes: number = WALK_MINUTES): Record<string, string> {
  const { date, time: clock } = sydneyDateTime(at);
  return {
    outputFormat: 'rapidJSON',
    coordOutputFormat: 'EPSG:4326',
    depArrMacro: timeKind === 'arrive' ? 'arr' : 'dep',
    itdDate: date,
    itdTime: clock,
    type_origin: from.stopId ? 'stop' : 'coord',
    name_origin: from.stopId ? from.stopId : coordParam(from),
    type_destination: to.stopId ? 'stop' : 'coord',
    name_destination: to.stopId ? to.stopId : coordParam(to),
    calcNumberOfTrips: '6',
    itOptionsActive: '1',
    useProxFootSearch: 'true',
    trITMOTvalue100: String(walkMinutes),
    TfNSWTR: 'true',
    version: TP_VERSION,
  };
}

/** TfNSW product classes. Walking legs are 99 or 100. */
const MODE_OF_CLASS: Record<number, LiveLeg['mode']> = { 1: 'train', 2: 'metro', 4: 'light_rail', 5: 'bus', 7: 'coach', 9: 'ferry', 11: 'bus', 99: 'walk', 100: 'walk', 107: 'cycle' };

const SEVERITY_OF_PRIORITY: Record<string, LiveAlert['severity']> = { veryhigh: 'severe', high: 'major', normal: 'minor', low: 'info', verylow: 'info' };

function stopName(stop: Obj | null): string | null {
  if (!stop) return null;
  const parent = obj(stop.parent);
  const type = str(stop.type, 20)?.toLowerCase();
  // A platform's parent is the station: "Central Station" rather than "Platform 16".
  if (type === 'platform' && parent) return str(parent.disassembledName, 80) ?? str(parent.name, 80);
  return str(stop.disassembledName, 80) ?? str(stop.name, 80);
}

const PLATFORM_WORD = /^(?:platform|stand|wharf|stop|bay|side)\b/i;

/** "Platform 1", "Stand B", "Wharf 3": the part of a stop a service leaves from, when the planner names one. */
export function platformOf(stop: Obj | null): string | null {
  if (!stop) return null;
  const type = str(stop.type, 20)?.toLowerCase();
  const own = str(stop.disassembledName, 40);
  if (type === 'platform' && own && PLATFORM_WORD.test(own)) return own;
  const tail = /,\s*((?:Platform|Stand|Wharf|Stop|Bay|Side)\s+[\w-]+)\s*$/i.exec(str(stop.name, 120) ?? '');
  return tail ? tail[1]! : null;
}

export interface TripParse {
  journeys: LiveTransitJourney[];
  /** Journeys left out, and why: e.g. a cancelled service. */
  skipped: Record<string, number>;
}

/** A stop for fares: its id and its parents' (platform, station, area), its name and where it is. */
export function fareStop(stop: Obj | null): FareStop {
  const ids: string[] = [];
  let cursor: Obj | null = stop;
  let location: LngLat | null = null;
  for (let depth = 0; cursor && depth < 3; depth++) {
    const id = str(cursor.id, 40);
    if (id) ids.push(id);
    location ??= lngLatOf(cursor.coord);
    cursor = obj(cursor.parent);
  }
  return { ids, name: stopName(stop), location };
}

/** The planner's path for a leg, thinned to at most `max` points with both ends kept, for the app's 3D ride-along. */
export function legPath(value: unknown, max = 120): LngLat[] {
  const points = arr(value).map(lngLatOf).filter((point): point is LngLat => point !== null);
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, index) => points[Math.min(points.length - 1, Math.round(index * step))]!);
}

/** Length of the line a service follows, from the planner's path, in km. */
function pathKm(value: unknown): number | null {
  const points = arr(value).map(lngLatOf).filter((point): point is LngLat => point !== null);
  if (points.length < 2) return null;
  let metres = 0;
  for (let i = 1; i < points.length; i++) metres += straightMetres(points[i - 1]!, points[i]!);
  return metres / 1000;
}

/** The most stops kept for one ride: a long regional train still fits, and the answer stays small. */
const MAX_LEG_STOPS = 80;

/**
 * The stops a ride calls at, boarding to getting off, from the planner's
 * stop sequence: each with its platform and time (the real-time estimate when
 * tracked, else the timetable). Empty when the planner lists none.
 */
export function legStops(sequence: unknown): LegStop[] {
  const stops: LegStop[] = [];
  for (const raw of arr(sequence)) {
    const stop = obj(raw);
    const name = stopName(stop);
    if (!stop || !name) continue;
    const estimated = time(stop.departureTimeEstimated) ?? time(stop.arrivalTimeEstimated);
    const at = estimated ?? time(stop.departureTimePlanned) ?? time(stop.arrivalTimePlanned);
    stops.push({ name, platform: platformOf(stop), at, live: estimated !== null });
    if (stops.length >= MAX_LEG_STOPS) break;
  }
  return stops;
}

export interface TripParseOptions {
  /** TfNSW's track distances between stations, when loaded; fares fall back to the route's length without them. */
  rail?: RailDistances | null;
}

export function journeysFromTrip(body: unknown, options: TripParseOptions = {}): TripParse {
  const skipped: Record<string, number> = {};
  const skip = (why: string) => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };
  const journeys: LiveTransitJourney[] = [];
  for (const rawJourney of arr(obj(body)?.journeys)) {
    const journey = obj(rawJourney);
    const rawLegs = arr(journey?.legs).map(obj).filter((leg): leg is Obj => leg !== null);
    if (!rawLegs.length) {
      skip('no legs');
      continue;
    }
    const legs: LiveLeg[] = [];
    const fareLegs: FareLeg[] = [];
    const alerts = new Map<string, LiveAlert>();
    const delays: LiveTransitJourney['delays'] = [];
    let cancelled = false;
    let broken = false;
    let cursor: number | null = null;
    for (const raw of rawLegs) {
      const origin = obj(raw.origin);
      const destination = obj(raw.destination);
      const transportation = obj(raw.transportation);
      const product = obj(transportation?.product);
      const productClass = num(product?.class);
      const line = str(transportation?.disassembledName, 20) ?? str(transportation?.number, 40);
      const mode: LiveLeg['mode'] = productClass !== null && MODE_OF_CLASS[productClass] ? MODE_OF_CLASS[productClass]! : line ? 'bus' : 'walk';
      const statuses = arr(raw.realtimeStatus).map((value) => str(value, 30)?.toUpperCase());
      if (raw.isCancelled === true || statuses.includes('CANCELLED')) cancelled = true;

      const plannedStart = time(origin?.departureTimePlanned);
      const start: number | null = time(origin?.departureTimeEstimated) ?? plannedStart ?? cursor;
      const durationSeconds = num(raw.duration);
      const end: number | null = time(destination?.arrivalTimeEstimated) ?? time(destination?.arrivalTimePlanned) ?? (start !== null && durationSeconds !== null ? start + durationSeconds * 1000 : null);
      if (start === null || end === null || end < start) {
        broken = true;
        break;
      }
      const fromName = stopName(origin);
      const toName = stopName(destination);
      const distance = num(raw.distance);
      const transit = mode !== 'walk' && mode !== 'cycle';
      const towards = str(obj(transportation?.destination)?.name, 60);
      const label = transit
        ? `${line ?? 'Service'}${fromName ? ` from ${fromName}` : ''}${toName ? ` to ${toName}` : ''}${towards ? ` (towards ${towards})` : ''}`
        : `Walk${toName ? ` to ${toName}` : ''}`;
      const live = raw.isRealtimeControlled === true || statuses.includes('MONITORED');
      const estimatedStart = time(origin?.departureTimeEstimated);
      const lateMinutes = transit && live && plannedStart !== null && estimatedStart !== null ? Math.max(0, Math.round((estimatedStart - plannedStart) / 60_000)) : null;
      legs.push({
        mode, label: label.slice(0, 160), startAt: start, endAt: end, distanceKm: distance !== null ? Math.round(distance / 100) / 10 : null, line: transit ? line : null, live: transit && live,
        from: fromName, to: toName, fromPlatform: platformOf(origin), toPlatform: platformOf(destination), lateMinutes,
        fromLocation: lngLatOf(origin?.coord), toLocation: lngLatOf(destination?.coord), path: legPath(raw.coords),
        ...(transit ? { towards, stops: legStops(raw.stopSequence) } : {}),
      });
      if (transit) {
        const from = fareStop(origin);
        const to = fareStop(destination);
        const opal = opalModeOf({
          productClass,
          productName: str(product?.name, 80),
          line,
          operator: str(obj(transportation?.operator)?.name, 80),
          from,
          to,
        });
        fareLegs.push({ ...opal, startAt: start, endAt: end, from, to, pathKm: pathKm(raw.coords) });
      }

      if (transit && plannedStart !== null && time(origin?.departureTimeEstimated) !== null) {
        const late = Math.round((time(origin?.departureTimeEstimated)! - plannedStart) / 60_000);
        if (late >= 2) delays.push({ line: line ?? 'Service', from: fromName ?? 'its stop', minutes: late });
      }
      for (const rawInfo of arr(raw.infos)) {
        const info = obj(rawInfo);
        const id = str(info?.id, 80);
        const title = str(info?.subtitle) ?? str(info?.urlText);
        if (!id || !title || alerts.has(id)) continue;
        const priority = str(info?.priority, 20)?.toLowerCase() ?? 'normal';
        alerts.set(id, { id, title, detail: str(info?.content, 400), severity: SEVERITY_OF_PRIORITY[priority] ?? 'unknown' });
      }
      cursor = end;
    }
    if (broken) {
      skip('leg without times');
      continue;
    }
    if (cancelled) {
      skip('cancelled service');
      continue;
    }

    // Adult fares for the journey: one ticket per stretch of legs. A ticket for one ride is that ride's own fare, shown beside it.
    let fareCents: number | null = null;
    const counted = new Set<string>();
    for (const rawTicket of arr(obj(journey?.fare)?.tickets)) {
      const ticket = obj(rawTicket);
      const person = (str(ticket?.person, 20) ?? str(obj(ticket?.properties)?.riderCategoryName, 30) ?? '').toUpperCase();
      const price = num(ticket?.priceBrutto);
      if (person !== 'ADULT' || price === null || price < 0 || price > 100) continue;
      const fromLeg = num(ticket?.fromLeg);
      const toLeg = num(ticket?.toLeg);
      const stretch = `${fromLeg ?? '?'}-${toLeg ?? '?'}`;
      if (counted.has(stretch)) continue;
      counted.add(stretch);
      const cents = Math.round(price * 100);
      fareCents = (fareCents ?? 0) + cents;
      // The planner numbers legs as it sent them, walks included, which is how `legs` is built too.
      const rides = fromLeg !== null && toLeg !== null ? legs.slice(fromLeg, toLeg + 1).filter((item) => item.mode !== 'walk' && item.mode !== 'cycle') : [];
      if (rides.length === 1) rides[0]!.fareCents = cents;
    }

    journeys.push({
      departAt: legs[0]!.startAt,
      arriveAt: legs[legs.length - 1]!.endAt,
      legs,
      lines: [...new Set(legs.flatMap((leg) => (leg.line ? [leg.line] : [])))],
      fareCents,
      fareEstimates: estimateOpalFares(fareLegs, options.rail ?? null),
      alerts: [...alerts.values()].slice(0, 8),
      delays,
    });
  }
  return { journeys, skipped };
}

/** "{journeys: [{legs: [...]}]}": field names and types only, never values, for a log line when nothing parses. */
export function shapeOf(value: unknown, depth = 0): string {
  if (Array.isArray(value)) return value.length ? `[${shapeOf(value[0], depth + 1)}]` : '[]';
  const record = obj(value);
  if (!record) return value === null ? 'null' : typeof value;
  if (depth >= 3) return '{…}';
  return `{${Object.keys(record).slice(0, 12).map((key) => `${key}: ${shapeOf(record[key], depth + 1)}`).join(', ')}}`;
}
