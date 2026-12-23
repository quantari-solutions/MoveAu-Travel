/**
 * The week ahead, worked out on this phone from the trip log alone: what the
 * rest of the week is likely to hold, what it is likely to cost, when the
 * traveller's own drives lose least to traffic, and what each kilometre
 * really costs them. Every figure is an estimate from their own past weeks
 * and says how many it rests on; with too little to go on it says so instead.
 */
import { summariseWeek, weekBefore, weekStart, type LoggedTrip, type TripMode } from './tripLog';

/** Whole weeks of history a forecast needs, and the most it looks back over. */
export const FORECAST_MIN_WEEKS = 2;
export const FORECAST_MAX_WEEKS = 6;

const dayStart = (monday: number, index: number): number => {
  const date = new Date(monday);
  date.setDate(date.getDate() + index);
  return date.getTime();
};

/** The value a share of the way through a sorted list (0 the least, 1 the most), between neighbours when it falls between. */
export function quantile(values: number[], share: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * share;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (at - low);
}

export interface DayForecast {
  /** Midnight at the start of the day. */
  start: number;
  /** 'past' is over, 'today' is under way, 'ahead' has not begun. */
  when: 'past' | 'today' | 'ahead';
  /** What the log holds for the day so far. */
  seconds: number;
  /** What is still expected on top (nothing for a day that is over). */
  expectedSeconds: number;
}

export interface WeekForecast {
  ready: true;
  /** Whole weeks the forecast rests on. */
  weeks: number;
  days: DayForecast[];
  /** The week's likely totals by Sunday night: the middle estimate, and the usual low and high. */
  seconds: { soFar: number; likely: number; low: number; high: number };
  metres: { soFar: number; likely: number; low: number; high: number };
  /** Null when the past weeks hold no known costs. */
  cents: { soFar: number; likely: number; low: number; high: number } | null;
  /** The heaviest day still to come, when one stands out; null when the rest of the week is usually quiet. */
  busiest: { start: number; seconds: number } | null;
  /** A usual week, for the year's sum. */
  usualWeek: { seconds: number; cents: number | null };
}

export type Forecast = WeekForecast | { ready: false; weeks: number; needed: number };

/**
 * The forecast for the week holding `now`. It looks at the whole weeks since
 * the first recorded trip (six at most): a week before that is not a quiet
 * week, it is one the log knows nothing about.
 */
export function forecastWeek(log: LoggedTrip[], now = Date.now()): Forecast {
  const monday = weekStart(now);
  const first = log.reduce((least, trip) => Math.min(least, trip.startedAt), Number.POSITIVE_INFINITY);
  const past: number[] = [];
  for (let from = weekBefore(monday); past.length < FORECAST_MAX_WEEKS && Number.isFinite(first) && from >= weekStart(first); from = weekBefore(from)) past.push(from);
  if (past.length < FORECAST_MIN_WEEKS) return { ready: false, weeks: past.length, needed: FORECAST_MIN_WEEKS - past.length };

  // Each weekday in each past week: time, distance and known cost.
  const history = past.map((from) => Array.from({ length: 7 }, (_, index) => summariseWeek(log, dayStart(from, index), dayStart(from, index + 1))));
  const priced = history.some((week) => week.some((day) => day.spendCents !== null));
  const typical = (index: number, pick: (day: (typeof history)[number][number]) => number, share: number) => quantile(history.map((week) => pick(week[index]!)), share);

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days: DayForecast[] = [];
  const total = { seconds: [0, 0, 0, 0], metres: [0, 0, 0, 0], cents: [0, 0, 0, 0] };
  const picks = { seconds: (day: { seconds: number }) => day.seconds, metres: (day: { metres: number }) => day.metres, cents: (day: { spendCents: number | null }) => day.spendCents ?? 0 };
  for (let index = 0; index < 7; index += 1) {
    const start = dayStart(monday, index);
    const when: DayForecast['when'] = start < today.getTime() ? 'past' : start === today.getTime() ? 'today' : 'ahead';
    const actual = summariseWeek(log, start, dayStart(monday, index + 1));
    const sofar = { seconds: actual.seconds, metres: actual.metres, cents: actual.spendCents ?? 0 };
    for (const key of ['seconds', 'metres', 'cents'] as const) {
      // A day under way is expected to reach its usual total; one already past it is expected to add nothing more.
      const more = (share: number) => (when === 'past' ? 0 : Math.max(0, typical(index, picks[key], share) - (when === 'today' ? sofar[key] : 0)));
      total[key][0]! += sofar[key];
      total[key][1]! += sofar[key] + more(0.5);
      total[key][2]! += sofar[key] + more(0.25);
      total[key][3]! += sofar[key] + more(0.75);
    }
    days.push({ start, when, seconds: actual.seconds, expectedSeconds: when === 'past' ? 0 : Math.max(0, typical(index, picks.seconds, 0.5) - (when === 'today' ? actual.seconds : 0)) });
  }
  const shape = (list: number[]) => ({ soFar: Math.round(list[0]!), likely: Math.round(list[1]!), low: Math.round(Math.min(list[2]!, list[1]!)), high: Math.round(Math.max(list[3]!, list[1]!)) });
  const ahead = days.filter((day) => day.when === 'ahead' && day.expectedSeconds >= 10 * 60).sort((a, b) => b.expectedSeconds - a.expectedSeconds)[0];
  const weekly = (pick: (day: (typeof history)[number][number]) => number) => quantile(history.map((week) => week.reduce((sum, day) => sum + pick(day), 0)), 0.5);
  return {
    ready: true,
    weeks: past.length,
    days,
    seconds: shape(total.seconds),
    metres: shape(total.metres),
    cents: priced ? shape(total.cents) : null,
    busiest: ahead ? { start: ahead.start, seconds: Math.round(ahead.expectedSeconds) } : null,
    usualWeek: { seconds: Math.round(weekly(picks.seconds)), cents: priced ? Math.round(weekly(picks.cents)) : null },
  };
}

export interface LeaveInsight {
  /** The hour the traveller's weekday drives most often begin (0 to 23), and what those drives lose to traffic on average. */
  usualHour: number;
  usualDelaySeconds: number;
  usualDrives: number;
  /** A nearby hour whose drives lost less, when there is one worth naming. */
  betterHour: number;
  betterDelaySeconds: number;
  betterDrives: number;
}

/** Drives each hour needs before it is compared, and the least saving worth saying. */
export const LEAVE_MIN_DRIVES = 3;
export const LEAVE_MIN_SAVING = 3 * 60;

/**
 * When the traveller's own weekday drives lose least to traffic. Looks at the
 * drives of the last eight weeks that knew their traffic delay, by the hour
 * they began; names an hour within two of the usual one whose drives lost at
 * least three minutes less. Null when there is not enough to compare.
 */
export function leaveInsight(log: LoggedTrip[], now = Date.now()): LeaveInsight | null {
  const since = now - 56 * 24 * 60 * 60_000;
  const hours = new Map<number, number[]>();
  for (const trip of log) {
    if (trip.mode !== 'drive' || trip.trafficDelaySeconds === null || trip.startedAt < since || trip.startedAt > now) continue;
    const at = new Date(trip.startedAt);
    if (at.getDay() === 0 || at.getDay() === 6) continue;
    hours.set(at.getHours(), [...(hours.get(at.getHours()) ?? []), trip.trafficDelaySeconds]);
  }
  const mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
  const known = [...hours.entries()].filter(([, list]) => list.length >= LEAVE_MIN_DRIVES);
  const usual = known.sort((a, b) => b[1].length - a[1].length || a[0] - b[0])[0];
  if (!usual) return null;
  const better = known
    .filter(([hour]) => hour !== usual[0] && Math.abs(hour - usual[0]) <= 2)
    .map(([hour, list]) => ({ hour, delay: mean(list), drives: list.length }))
    .sort((a, b) => a.delay - b.delay)[0];
  if (!better || mean(usual[1]) - better.delay < LEAVE_MIN_SAVING) return null;
  return { usualHour: usual[0], usualDelaySeconds: Math.round(mean(usual[1])), usualDrives: usual[1].length, betterHour: better.hour, betterDelaySeconds: Math.round(better.delay), betterDrives: better.drives };
}

export interface KmCost {
  mode: TripMode;
  /** Cents for each kilometre, over the trips whose whole cost was known. */
  centsPerKm: number;
  trips: number;
  kilometres: number;
}

/**
 * What a kilometre really costs by car (fuel and tolls) and by public
 * transport (fares), over the last eight weeks. Only trips whose whole cost
 * is known count, and a way of travel needs three of them and 5 km.
 */
export function costPerKm(log: LoggedTrip[], now = Date.now()): KmCost[] {
  const since = now - 56 * 24 * 60 * 60_000;
  const sums: Partial<Record<TripMode, { cents: number; metres: number; trips: number }>> = {};
  for (const trip of log) {
    if (trip.startedAt < since || trip.startedAt > now || trip.metres <= 0) continue;
    const cents = trip.mode === 'drive' ? (trip.fuelCents === null || trip.tollCents === null || trip.tollCents === undefined ? null : trip.fuelCents + trip.tollCents) : trip.mode === 'transit' ? (trip.fareCents ?? null) : null;
    if (cents === null) continue;
    const sum = (sums[trip.mode] ??= { cents: 0, metres: 0, trips: 0 });
    sum.cents += cents;
    sum.metres += trip.metres;
    sum.trips += 1;
  }
  return (['drive', 'transit'] as TripMode[]).flatMap((mode) => {
    const sum = sums[mode];
    return sum && sum.trips >= 3 && sum.metres >= 5_000 ? [{ mode, centsPerKm: Math.round((sum.cents / (sum.metres / 1000)) * 10) / 10, trips: sum.trips, kilometres: Math.round(sum.metres / 1000) }] : [];
  });
}

/** "7 am", "12 noon", "3 pm". */
export function hourWords(hour: number): string {
  if (hour === 0) return '12 midnight';
  if (hour === 12) return '12 noon';
  return hour < 12 ? `${hour} am` : `${hour - 12} pm`;
}
