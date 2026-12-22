/**
 * The morning plan: from the traveller's routine (which days, when to be at
 * work, home and work, how long getting ready takes) and a trip briefing
 * for the next working day, when to wake, when to leave and how to go.
 *
 * Everything here is worked out on the phone. The server sees one trip to
 * plan (home to work, arriving by the time asked), as any trip, and never
 * the days or that it is a routine.
 */
import type { TransitOption, TripBriefing, TripMode, TripModeKind } from './api';
import { isRide } from './board';
import type { Routine } from './settings';
import { RIDE_LABELS } from './ways';

export const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Minutes kept in hand: the planner's times are estimates and a train waits for nobody. */
export const SPARE_MINUTES = 5;
/** How far ahead of the arrival time a plan is still made for today rather than the next working day. */
const TODAY_UNTIL_MINUTES = 30;

/** Day of the week as the routine counts it: 1 Monday to 7 Sunday. */
export function isoDay(date: Date): number {
  const day = date.getDay();
  return day === 0 ? 7 : day;
}

/** "08:30" as hours and minutes, or null when it is not a time. */
export function parseClock(clock: string): { hours: number; minutes: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

/**
 * When the traveller next needs to be at work, in the phone's time zone:
 * today if today is a working day and there is still half an hour before the
 * arrival time, else the next working day. Null when no day is chosen.
 */
export function nextArrival(routine: Pick<Routine, 'days' | 'arriveBy'>, now: number): number | null {
  return arrivalsAhead(routine, now)[0] ?? null;
}

/** Every time the traveller needs to be at work over the next week, soonest first, by the same rule. */
export function arrivalsAhead(routine: Pick<Routine, 'days' | 'arriveBy'>, now: number): number[] {
  const clock = parseClock(routine.arriveBy);
  if (!clock || !routine.days.length) return [];
  const arrivals: number[] = [];
  for (let ahead = 0; ahead < 8; ahead += 1) {
    const date = new Date(now);
    date.setDate(date.getDate() + ahead);
    date.setHours(clock.hours, clock.minutes, 0, 0);
    if (!routine.days.includes(isoDay(date))) continue;
    if (date.getTime() - now >= TODAY_UNTIL_MINUTES * 60_000) arrivals.push(date.getTime());
  }
  return arrivals;
}

export interface MorningPlan {
  /** When to be at work. */
  arriveBy: number;
  /** When to wake: leave less the minutes to get ready. */
  wakeAt: number;
  /** When to walk out the door. */
  leaveAt: number;
  /** When the plan has the traveller at work. */
  arriveAt: number;
  mode: TripModeKind;
  title: string;
  /** The ride, in a line: "T1 from Epping 7:52, change at Central, arrive Town Hall 8:41". */
  ride: string | null;
  /** Lines ridden, for the badge. */
  lines: string[];
  /** The planner's warnings about this journey: trackwork, delays. */
  warnings: string[];
  /** True when the times came from real-time tracking (public transport) or live traffic (driving). */
  live: boolean;
}

const clockOf = (epochMs: number) => new Date(epochMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ');

/** The latest ride that still arrives in time, with the spare minutes in hand; the earliest when none does. */
export function pickRide(options: TransitOption[], arriveBy: number): TransitOption | null {
  const sorted = [...options].sort((a, b) => a.departAt - b.departAt);
  const inTime = sorted.filter((option) => option.arriveAt + SPARE_MINUTES * 60_000 <= arriveBy);
  return inTime.length ? inTime[inTime.length - 1]! : (sorted[0] ?? null);
}

/** "T1 Train", or "Bus" when the line is not known. The planner's own label is not used: it already names the line and both stops. */
function serviceWords(leg: TransitOption['legs'][number]): string {
  const kind = RIDE_LABELS[leg.mode];
  if (!leg.line) return kind;
  return leg.line.toLowerCase().includes(kind.toLowerCase()) ? leg.line : `${leg.line} ${kind}`;
}

function rideWords(option: TransitOption): string {
  const rides = option.legs.filter(isRide);
  if (!rides.length) return `Leave ${clockOf(option.departAt)}, arrive ${clockOf(option.arriveAt)}`;
  const first = rides[0]!;
  const last = rides[rides.length - 1]!;
  const start = `${serviceWords(first)}${first.from ? ` from ${first.from}` : ''}${first.startAt ? ` ${clockOf(first.startAt)}` : ''}`;
  const changes = rides.slice(1).map((leg) => `change to ${serviceWords(leg)}${leg.from ? ` at ${leg.from}` : ''}`);
  const end = `arrive${last.to ? ` ${last.to}` : ''} ${clockOf(last.endAt ?? option.arriveAt)}`;
  return [start, ...changes, end].join(', ');
}

/** Whether the planner's note says the times allow for traffic now: "Live traffic", but not "typical travel time, not live traffic". */
export function saysLiveTraffic(basis: string): boolean {
  return basis.split(/[.;]/).some((sentence) => /\blive traffic\b/i.test(sentence) && !/\b(?:not|no|without|never)\b|n't\b/i.test(sentence));
}

function chooseMode(briefing: TripBriefing, wanted: Routine['mode']): TripMode | null {
  const usable = briefing.modes.filter((mode) => mode.available && mode.journey);
  if (wanted === 'drive') return usable.find((mode) => mode.kind === 'drive') ?? null;
  if (wanted === 'public_transport') return usable.find((mode) => mode.kind === 'public_transport') ?? usable.find((mode) => mode.kind === 'ride_to_station') ?? usable.find((mode) => mode.kind === 'park_and_ride') ?? null;
  const recommended = usable.find((mode) => mode.kind === briefing.recommended);
  return recommended ?? usable.find((mode) => mode.kind === 'public_transport') ?? usable.find((mode) => mode.kind === 'drive') ?? usable[0] ?? null;
}

/**
 * The plan for one morning from the briefing the server gave for it. Null
 * when no way to travel was available: nothing is guessed.
 */
export function morningPlan(routine: Pick<Routine, 'readyMinutes' | 'mode'>, briefing: TripBriefing, arriveBy: number): MorningPlan | null {
  const mode = chooseMode(briefing, routine.mode);
  if (!mode?.journey) return null;
  const warnings = mode.disruptions.map((disruption) => disruption.title).filter(Boolean);
  let leaveAt: number;
  let arriveAt: number;
  let ride: string | null = null;
  let lines: string[] = [];
  let live = false;
  const options = mode.options?.length ? pickRide(mode.options, arriveBy) : null;
  if (options) {
    leaveAt = options.departAt;
    arriveAt = options.arriveAt;
    ride = rideWords(options);
    lines = options.lines;
    live = options.live;
    if (options.trackwork) warnings.unshift('Trackwork on this journey');
  } else {
    // Driving, walking, cycling: the trip takes what the planner says, with spare minutes in hand.
    arriveAt = arriveBy - SPARE_MINUTES * 60_000;
    leaveAt = arriveAt - mode.journey.totalMinutes * 60_000;
    // A ride is live when the planner tracks one of its services; only a drive goes by the traffic.
    live = (mode.journey.legs?.some((leg) => isRide(leg) && leg.state === 'LIVE') ?? false) || (mode.kind === 'drive' && saysLiveTraffic(mode.basis));
    lines = mode.lines;
  }
  const wakeAt = leaveAt - Math.max(0, routine.readyMinutes) * 60_000;
  return { arriveBy, wakeAt, leaveAt, arriveAt, mode: mode.kind, title: mode.title, ride, lines, warnings, live };
}

/** Whether the plan makes the traveller late: the ride found arrives after the time asked. */
export const runsLate = (plan: MorningPlan): boolean => plan.arriveAt > plan.arriveBy;

/** Where the plan's times came from, in a sentence: never "live" for an estimate, and never the train times for a drive. */
export function planSource(plan: Pick<MorningPlan, 'mode' | 'live'>): string {
  if (plan.mode === 'drive') return plan.live ? 'Drive time from live traffic.' : 'Drive time is an estimate, not live traffic.';
  return plan.live ? 'From live Transport for NSW times.' : 'From timetable and route estimates.';
}

/** The plan in two lines, as spoken or shown in an alert. */
export function planWords(plan: MorningPlan): { wake: string; leave: string } {
  const by = clockOf(plan.arriveBy);
  const how = plan.ride ?? `${plan.title}, about ${Math.round((plan.arriveAt - plan.leaveAt) / 60_000)} min`;
  return {
    wake: `Good morning. Leave at ${clockOf(plan.leaveAt)} to be at work by ${by}. ${how}.`,
    leave: `Time to leave for work: ${how}.`,
  };
}

/** "Mon–Fri", "Mon, Wed, Fri", "Every day": the days in a few letters. */
export function daysWords(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (!sorted.length) return 'No days';
  if (sorted.length === 7) return 'Every day';
  const short = sorted.map((day) => DAY_NAMES[day - 1]!.slice(0, 3));
  const consecutive = sorted.every((day, i) => i === 0 || day === sorted[i - 1]! + 1);
  return consecutive && sorted.length > 2 ? `${short[0]}–${short[short.length - 1]}` : short.join(', ');
}
