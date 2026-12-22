/**
 * The trip log: every journey actually made with MoveAU's guidance (Start on
 * driving, walking or cycling directions, or Live on a public transport
 * ride), kept on this phone only and never sent anywhere. It holds no place
 * names and no positions: only when, how, how far, how long, the traffic
 * delay the route had when the trip began, and what the fuel cost at the
 * price shown then. The Dashboard tab draws it as this week's charts.
 *
 * Unknown stays unknown: a trip whose traffic delay or fuel price was not
 * known keeps null, and the tiles count only the trips that know it.
 */

export type TripMode = 'drive' | 'walk' | 'cycle' | 'transit';

/** What a public transport ride was mostly on. The kind only: no line, station or place is kept. */
export type RideVehicle = 'train' | 'metro' | 'bus' | 'coach' | 'ferry' | 'light_rail';
export const RIDE_VEHICLES: readonly RideVehicle[] = ['train', 'metro', 'bus', 'coach', 'ferry', 'light_rail'];

/** The vehicle a journey spent longest on, from its legs; null when it has no leg on a known kind. */
export function mainVehicle(legs: Array<{ mode: string; durationMinutes: number }>): RideVehicle | null {
  const minutes = new Map<RideVehicle, number>();
  for (const leg of legs) {
    if ((RIDE_VEHICLES as readonly string[]).includes(leg.mode)) minutes.set(leg.mode as RideVehicle, (minutes.get(leg.mode as RideVehicle) ?? 0) + Math.max(0, leg.durationMinutes || 0));
  }
  let best: RideVehicle | null = null;
  for (const [vehicle, total] of minutes) if (best === null || total > minutes.get(best)!) best = vehicle;
  return best;
}

export interface LoggedTrip {
  /** What a public transport ride was mostly on. Absent on older entries and when not known. */
  vehicle?: RideVehicle;
  /** When the trip began and ended (epoch ms). */
  startedAt: number;
  endedAt: number;
  mode: TripMode;
  /** Distance really travelled, from the phone's position fixes. */
  metres: number;
  /** How long the route said it would take when the trip began, or null when not known. */
  plannedSeconds: number | null;
  /** The route's traffic delay when the trip began (driving only), or null when the router gave none. */
  trafficDelaySeconds: number | null;
  /** Fuel for the distance at the price shown when it began, in cents, or null when not known. */
  fuelCents: number | null;
  /** True when guidance said "You have arrived"; false when it was ended early. */
  arrived: boolean;
  /** The Opal fare for a public transport ride, in cents; null when not known. Absent on older entries. */
  fareCents?: number | null;
  /** Tolls on the drive as the route was when it began, in cents; 0 for a toll-free route, null when not known. */
  tollCents?: number | null;
  /** How many times the driver was warned of being 10 km/h or more over the limit. */
  speedWarnings?: number;
  /** The longest time at the wheel without a 15-minute break during this drive. */
  longestStintSeconds?: number;
  /** How many times a break was suggested during this drive. */
  breakReminders?: number;
}

export const TRIP_LOG_KEY = 'moveau.tripLog.v1';
/** About a year of daily trips; the oldest go first. */
export const TRIP_LOG_MAX = 1000;
/** Shorter than this and it was not a trip (Start tapped and ended at once). */
export const MIN_TRIP_METRES = 200;
/** Fixes vaguer than this are not counted. */
const MAX_ACCURACY_METRES = 75;
/** A jump longer than this between two fixes is a gap (tunnel, phone asleep): it is not counted as travelled. */
const MAX_STEP_METRES = 2000;
/** Steps shorter than this are GPS jitter while standing still. */
const MIN_STEP_METRES = 10;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const local = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

const MODES: readonly TripMode[] = ['drive', 'walk', 'cycle', 'transit'];
const isNumberOrNull = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));

function isTrip(item: unknown): item is LoggedTrip {
  const trip = item as Partial<LoggedTrip> | null;
  return (
    !!trip &&
    typeof trip.startedAt === 'number' &&
    typeof trip.endedAt === 'number' &&
    trip.endedAt >= trip.startedAt &&
    MODES.includes(trip.mode as TripMode) &&
    typeof trip.metres === 'number' &&
    Number.isFinite(trip.metres) &&
    isNumberOrNull(trip.plannedSeconds) &&
    isNumberOrNull(trip.trafficDelaySeconds) &&
    isNumberOrNull(trip.fuelCents) &&
    typeof trip.arrived === 'boolean' &&
    (trip.fareCents === undefined || isNumberOrNull(trip.fareCents)) &&
    (trip.tollCents === undefined || isNumberOrNull(trip.tollCents)) &&
    (trip.vehicle === undefined || RIDE_VEHICLES.includes(trip.vehicle)) &&
    (trip.speedWarnings === undefined || typeof trip.speedWarnings === 'number') &&
    (trip.longestStintSeconds === undefined || typeof trip.longestStintSeconds === 'number') &&
    (trip.breakReminders === undefined || typeof trip.breakReminders === 'number')
  );
}

/** The log, latest first. */
export function readTripLog(storage: Pick<Storage, 'getItem'> | null = local()): LoggedTrip[] {
  try {
    const raw = storage?.getItem(TRIP_LOG_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isTrip).slice(0, TRIP_LOG_MAX) : [];
  } catch {
    return [];
  }
}

const listeners = new Set<() => void>();
/** Called whenever the log changes, so an open Dashboard tab updates. */
export function onTripLogChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const changed = () => listeners.forEach((listener) => listener());

let recording = true;
/** Profile's "Record my trips": when off, finished trips are not kept. */
export function setTripRecording(on: boolean): void {
  recording = on;
}

export function logTrip(trip: LoggedTrip, storage: Store | null = local()): LoggedTrip[] {
  if (!recording) return readTripLog(storage);
  const list = [trip, ...readTripLog(storage)].sort((a, b) => b.startedAt - a.startedAt).slice(0, TRIP_LOG_MAX);
  try {
    storage?.setItem(TRIP_LOG_KEY, JSON.stringify(list));
  } catch {
    // A full store keeps the old log; the trip is not worth an error on screen.
  }
  changed();
  return list;
}

export function clearTripLog(storage: Store | null = local()): void {
  try {
    storage?.removeItem(TRIP_LOG_KEY);
  } catch {
    // Nothing to clear.
  }
  changed();
}

// ── Recording a trip ─────────────────────────────────────────────────────

export interface TripRecorder {
  mode: TripMode;
  vehicle: RideVehicle | null;
  startedAt: number;
  plannedSeconds: number | null;
  trafficDelaySeconds: number | null;
  /** Fuel price when the trip began, cents a litre, or null (not driving, an electric car, or no price known). */
  centsPerLitre: number | null;
  /** The car's use, litres per 100 km. */
  litresPer100km: number | null;
  fareCents: number | null;
  tollCents: number | null;
  speedWarnings: number;
  longestStintSeconds: number;
  breakReminders: number;
  metres: number;
  last: { lng: number; lat: number } | null;
}

export function startRecording(
  start: { mode: TripMode; plannedSeconds?: number | null; trafficDelaySeconds?: number | null; centsPerLitre?: number | null; litresPer100km?: number | null; fareCents?: number | null; tollCents?: number | null; vehicle?: RideVehicle | null },
  now = Date.now(),
): TripRecorder {
  const known = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
  return {
    mode: start.mode,
    vehicle: start.mode === 'transit' ? start.vehicle ?? null : null,
    startedAt: now,
    plannedSeconds: known(start.plannedSeconds),
    trafficDelaySeconds: start.mode === 'drive' ? known(start.trafficDelaySeconds) : null,
    centsPerLitre: start.mode === 'drive' ? known(start.centsPerLitre) : null,
    litresPer100km: start.mode === 'drive' ? known(start.litresPer100km) : null,
    fareCents: start.mode === 'transit' ? known(start.fareCents) : null,
    tollCents: start.mode === 'drive' ? known(start.tollCents) : null,
    speedWarnings: 0,
    longestStintSeconds: 0,
    breakReminders: 0,
    metres: 0,
    last: null,
  };
}

/** Metres between two points on the ground. */
export function groundMetres(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Adds the way travelled since the last fix. */
export function addFix(recorder: TripRecorder, fix: { lng: number; lat: number; accuracy: number }): void {
  if (!(fix.accuracy <= MAX_ACCURACY_METRES)) return;
  const here = { lng: fix.lng, lat: fix.lat };
  if (!recorder.last) {
    recorder.last = here;
    return;
  }
  const step = groundMetres(recorder.last, here);
  if (step < MIN_STEP_METRES) return;
  if (step <= MAX_STEP_METRES) recorder.metres += step;
  recorder.last = here;
}

/** The finished trip, or null when it was too short to count. */
export function finishRecording(recorder: TripRecorder, arrived: boolean, now = Date.now()): LoggedTrip | null {
  if (recorder.metres < MIN_TRIP_METRES) return null;
  const fuelCents =
    recorder.centsPerLitre !== null && recorder.litresPer100km !== null && recorder.litresPer100km > 0
      ? Math.round((recorder.metres / 100_000) * recorder.litresPer100km * recorder.centsPerLitre)
      : null;
  return {
    startedAt: recorder.startedAt,
    endedAt: Math.max(recorder.startedAt, now),
    mode: recorder.mode,
    metres: Math.round(recorder.metres),
    plannedSeconds: recorder.plannedSeconds,
    trafficDelaySeconds: recorder.trafficDelaySeconds,
    fuelCents,
    arrived,
    ...(recorder.mode === 'transit' ? { fareCents: recorder.fareCents, ...(recorder.vehicle ? { vehicle: recorder.vehicle } : {}) } : {}),
    ...(recorder.mode === 'drive'
      ? { tollCents: recorder.tollCents, speedWarnings: recorder.speedWarnings, longestStintSeconds: Math.round(recorder.longestStintSeconds), breakReminders: recorder.breakReminders }
      : {}),
  };
}

// ── The week ─────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60_000;

/** Monday 00:00 (the phone's time) of the week holding `at`. */
export function weekStart(at: number): number {
  const date = new Date(at);
  date.setHours(0, 0, 0, 0);
  const sinceMonday = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - sinceMonday);
  return date.getTime();
}

/** The Monday a week before the one given, safe across daylight saving changes. */
export function weekBefore(monday: number): number {
  return weekStart(monday - DAY_MS * 3.5);
}

export interface WeekSummary {
  trips: number;
  metres: number;
  /** Time travelling. */
  seconds: number;
  byMode: Record<TripMode, { trips: number; seconds: number; metres: number }>;
  drives: number;
  /** Traffic delay summed over the drives that knew it; null when none did. */
  trafficDelaySeconds: number | null;
  trafficKnown: number;
  /** Fuel spend summed over the drives with a price; null when none had one. */
  fuelCents: number | null;
  fuelKnown: number;
  /** Average of (taken − planned) over trips that arrived and had a plan; null when none. */
  overPlanSeconds: number | null;
  planKnown: number;
  /** Public transport rides, and the Opal fares summed over those with a known fare (null when none). */
  rides: number;
  /** What most of the week's rides were on; null when no ride recorded its kind. */
  rideVehicle: RideVehicle | null;
  fareCents: number | null;
  fareKnown: number;
  /** Tolls summed over the drives that knew them (null when none). */
  tollCents: number | null;
  tollKnown: number;
  /** Fuel, fares and tolls together, over what is known; null when nothing is. */
  spendCents: number | null;
  /** Trips with a cost that is not known (a drive without a fuel price or toll figure, a ride without a fare). */
  unpriced: number;
  speedWarnings: number;
  /** The longest time at the wheel without a break, over this week's drives. */
  longestStintSeconds: number;
  breakReminders: number;
}

export function summariseWeek(log: LoggedTrip[], from: number, to: number): WeekSummary {
  const byMode = Object.fromEntries(MODES.map((mode) => [mode, { trips: 0, seconds: 0, metres: 0 }])) as WeekSummary['byMode'];
  const vehicles = new Map<RideVehicle, number>();
  const summary: WeekSummary = {
    trips: 0, metres: 0, seconds: 0, byMode, drives: 0, trafficDelaySeconds: null, trafficKnown: 0, fuelCents: null, fuelKnown: 0, overPlanSeconds: null, planKnown: 0,
    rides: 0, rideVehicle: null, fareCents: null, fareKnown: 0, tollCents: null, tollKnown: 0, spendCents: null, unpriced: 0, speedWarnings: 0, longestStintSeconds: 0, breakReminders: 0,
  };
  const add = (total: number | null, cents: number) => (total ?? 0) + cents;
  let overPlan = 0;
  for (const trip of log) {
    if (trip.startedAt < from || trip.startedAt >= to) continue;
    const seconds = Math.round((trip.endedAt - trip.startedAt) / 1000);
    summary.trips += 1;
    summary.metres += trip.metres;
    summary.seconds += seconds;
    byMode[trip.mode].trips += 1;
    byMode[trip.mode].seconds += seconds;
    byMode[trip.mode].metres += trip.metres;
    if (trip.mode === 'drive') summary.drives += 1;
    if (trip.trafficDelaySeconds !== null) {
      summary.trafficDelaySeconds = (summary.trafficDelaySeconds ?? 0) + trip.trafficDelaySeconds;
      summary.trafficKnown += 1;
    }
    if (trip.fuelCents !== null) {
      summary.fuelCents = (summary.fuelCents ?? 0) + trip.fuelCents;
      summary.fuelKnown += 1;
    }
    if (trip.mode === 'transit') {
      summary.rides += 1;
      if (trip.vehicle) vehicles.set(trip.vehicle, (vehicles.get(trip.vehicle) ?? 0) + 1);
      if (typeof trip.fareCents === 'number') {
        summary.fareCents = add(summary.fareCents, trip.fareCents);
        summary.fareKnown += 1;
      } else summary.unpriced += 1;
    }
    if (trip.mode === 'drive') {
      if (typeof trip.tollCents === 'number') {
        summary.tollCents = add(summary.tollCents, trip.tollCents);
        summary.tollKnown += 1;
      }
      if (trip.fuelCents === null || typeof trip.tollCents !== 'number') summary.unpriced += 1;
      summary.speedWarnings += trip.speedWarnings ?? 0;
      summary.longestStintSeconds = Math.max(summary.longestStintSeconds, trip.longestStintSeconds ?? 0);
      summary.breakReminders += trip.breakReminders ?? 0;
    }
    if (trip.arrived && trip.plannedSeconds !== null) {
      overPlan += seconds - trip.plannedSeconds;
      summary.planKnown += 1;
    }
  }
  if (summary.planKnown) summary.overPlanSeconds = Math.round(overPlan / summary.planKnown);
  for (const [vehicle, count] of vehicles) if (summary.rideVehicle === null || count > vehicles.get(summary.rideVehicle)!) summary.rideVehicle = vehicle;
  if (summary.fuelCents !== null || summary.fareCents !== null || summary.tollCents !== null) summary.spendCents = (summary.fuelCents ?? 0) + (summary.fareCents ?? 0) + (summary.tollCents ?? 0);
  return summary;
}

/** This week so far and the whole of last week. */
export function thisAndLastWeek(log: LoggedTrip[], now = Date.now()): { thisWeek: WeekSummary; lastWeek: WeekSummary; from: number } {
  const from = weekStart(now);
  const lastFrom = weekBefore(from);
  return { thisWeek: summariseWeek(log, from, Number.POSITIVE_INFINITY), lastWeek: summariseWeek(log, lastFrom, from), from };
}

// ── Words for the tiles ──────────────────────────────────────────────────

/** "45 min", "2 h 5 min". */
export function durationWords(seconds: number): string {
  const minutes = Math.round(Math.abs(seconds) / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** "850 m", "12.4 km", "312 km". */
export function distanceWords(metres: number): string {
  if (metres < 1000) return `${Math.round(metres / 10) * 10} m`;
  const km = metres / 1000;
  return `${km < 100 ? km.toFixed(1) : Math.round(km)} km`;
}

export const dollarsWords = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/**
 * The change from last week, in words: "▲ 3 vs last week". `goodWhenLower`
 * marks tiles where less is better (traffic delay, fuel spend); others are
 * neutral. Null when last week had nothing to compare with.
 */
export function changeWords(now: number, before: number, format: (value: number) => string, goodWhenLower = false): { text: string; tone: 'good' | 'bad' | 'neutral' } | null {
  if (before === 0 && now === 0) return null;
  if (before === 0) return null;
  const difference = now - before;
  if (format(Math.abs(difference)) === format(0)) return { text: 'Same as last week', tone: 'neutral' };
  const tone = goodWhenLower ? (difference < 0 ? 'good' : 'bad') : 'neutral';
  return { text: `${difference > 0 ? '▲' : '▼'} ${format(Math.abs(difference))} vs last week`, tone };
}

export interface DaySummary {
  /** Midnight at the start of the day (the phone's time). */
  start: number;
  trips: number;
  seconds: number;
  metres: number;
  byMode: Record<TripMode, { trips: number; seconds: number; metres: number }>;
}

/** The seven days from Monday `from`, each with its trips by way of travel. */
export function daysOfWeek(log: LoggedTrip[], from: number): DaySummary[] {
  const days: DaySummary[] = [];
  for (let index = 0; index < 7; index += 1) {
    const date = new Date(from);
    date.setDate(date.getDate() + index);
    const start = date.getTime();
    const next = new Date(from);
    next.setDate(next.getDate() + index + 1);
    const week = summariseWeek(log, start, next.getTime());
    days.push({ start, trips: week.trips, seconds: week.seconds, metres: week.metres, byMode: week.byMode });
  }
  return days;
}

/** A route's tolls in cents: 0 when it has none, the estimate when there is one, null when it is tolled at an unknown price or not known. */
export function tollCentsOf(toll: { kind: 'none' } | { kind: 'estimated'; aud: number } | { kind: 'tolled' } | undefined): number | null {
  if (!toll) return null;
  if (toll.kind === 'none') return 0;
  if (toll.kind === 'estimated' && Number.isFinite(toll.aud) && toll.aud >= 0) return Math.round(toll.aud * 100);
  return null;
}

/** The sign for the week's rides: the kind most ridden, or the general public transport sign when none is known. */
export const rideIcon = (week: Pick<WeekSummary, 'rideVehicle'>): string => week.rideVehicle ?? 'public_transport';

/** The sign for what the week's money went on: the rides' own sign for fares, a fuel pump for fuel, a car for tolls. */
export function spendIcon(week: Pick<WeekSummary, 'fuelCents' | 'fareCents' | 'tollCents' | 'rideVehicle' | 'rides' | 'drives'>): string {
  const fuel = week.fuelCents ?? 0;
  const fare = week.fareCents ?? 0;
  const toll = week.tollCents ?? 0;
  if (fuel + fare + toll === 0) return week.rides && !week.drives ? rideIcon(week) : week.drives && !week.rides ? 'drive' : 'saved';
  if (fare >= fuel && fare >= toll) return rideIcon(week);
  return fuel >= toll ? 'fuel' : 'drive';
}

/** A journey's fare from its cost items: null when any fare item is unknown (an unknown fare is never free). */
export function fareCentsOf(items: Array<{ kind: string; amountCents: number | null }>): number | null {
  const fares = items.filter((item) => item.kind === 'fare');
  if (!fares.length || fares.some((item) => item.amountCents === null)) return null;
  return fares.reduce((total, item) => total + (item.amountCents ?? 0), 0);
}

/** A ride's way of travel: all walking is a walk, all cycling a ride by bike; anything else is public transport. */
export function rideMode(legModes: string[]): TripMode {
  if (legModes.length && legModes.every((mode) => mode === 'walk')) return 'walk';
  if (legModes.length && legModes.every((mode) => mode === 'cycle')) return 'cycle';
  return 'transit';
}
