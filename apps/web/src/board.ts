import type { JourneyLeg, LegMode } from '@moveau/shared-types';
import type { TransitOption, TripBriefing, TripDisruption, TripMode } from './api';
import { clock } from './format';
import { singleOption } from './ways';

/**
 * The departures board on the Trips tab, in the style of a train departures
 * app: minutes to go, platforms, real-time status and the lines ridden. Pure
 * helpers; nothing here fetches. Every value comes from the planner's answer:
 * when it says nothing about a platform or a service's tracking, the board
 * says so rather than guessing.
 */

/** The services a traveller rides, as opposed to the walks and waits between them. */
export const RIDE_MODES: LegMode[] = ['train', 'metro', 'bus', 'coach', 'ferry', 'light_rail'];
export const isRide = (leg: Pick<JourneyLeg, 'mode'>): boolean => RIDE_MODES.includes(leg.mode);

/** The public transport journeys to list: the planner's options, or the one journey a single-answer planner gave. */
export function boardOptions(transit: TripMode | null): TransitOption[] {
  if (!transit) return [];
  if (transit.options) return transit.options;
  const single = singleOption(transit);
  return single ? [single] : [];
}

/** "Now", "9 mins", or the clock time when it is more than an hour and a half away; "Gone" once it has left. */
export function countdown(departAt: number, now: number): string {
  const minutes = Math.round((departAt - now) / 60_000);
  if (minutes <= -1) return 'Gone';
  if (minutes <= 0) return 'Now';
  if (minutes > 90) return dayClock(departAt, now);
  return `${minutes} ${minutes === 1 ? 'min' : 'mins'}`;
}

const sydneyDay = (at: number) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);

/** "7:55 am" today, "Tomorrow 7:55 am", or "Thu 7:55 am", in Sydney time. */
export function dayClock(at: number, now: number): string {
  if (sydneyDay(at) === sydneyDay(now)) return clock(at);
  if (sydneyDay(at) === sydneyDay(now + 24 * 60 * 60_000)) return `Tomorrow ${clock(at)}`;
  return `${new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', weekday: 'short' }).format(at)} ${clock(at)}`;
}

/** When the journey's first service leaves its stop: after the walk there, which `departAt` includes. */
export const serviceLeavesAt = (option: Pick<TransitOption, 'legs' | 'departAt'>): number => option.legs.find(isRide)?.startAt ?? option.departAt;

/** How long after its leave-by time a journey stays on the board: someone already on their way has not missed it. */
export const SET_OFF_GRACE_MS = 3 * 60_000;

/**
 * Whether the journey can no longer be made: its first service has gone (a minute's grace), or the time to set off
 * passed more than a few minutes ago, so the walk to the stop no longer fits before the service leaves.
 */
export const hasLeft = (option: Pick<TransitOption, 'legs' | 'departAt'>, now: number): boolean => serviceLeavesAt(option) < now - 60_000 || option.departAt < now - SET_OFF_GRACE_MS;

/**
 * When a board of journeys leaving now next needs planning again: the moment its earliest journey can no longer be made.
 * Null when nothing is left to wait for (then plan again at once) or when no journey has times.
 */
export function nextReplanAt(options: Array<Pick<TransitOption, 'legs' | 'departAt'>>, now: number): number | null {
  const coming = options.filter((option) => !hasLeft(option, now));
  if (!coming.length) return null;
  return Math.min(...coming.map((option) => Math.min(option.departAt + SET_OFF_GRACE_MS, serviceLeavesAt(option) + 60_000))) + 1_000;
}

/**
 * The places in the list of the journeys that can still be caught, in the planner's order, so a board left open moves on
 * as services leave. A planner with a single answer keeps it: its times are an estimate, not a departure.
 */
export function stillToLeave(transit: TripMode | null, options: TransitOption[], now: number): number[] {
  const all = options.map((_, index) => index);
  return transit?.options ? all.filter((index) => !hasLeft(options[index]!, now)) : all;
}

/** The countdown to setting off, then, once that time has passed, to the service leaving its stop. */
export const journeyCountdown = (option: Pick<TransitOption, 'legs' | 'departAt'>, now: number): string => countdown(option.departAt < now - 30_000 ? serviceLeavesAt(option) : option.departAt, now);

/** Whether a plan is for leaving now, rather than for a time picked ahead or to arrive by. */
export function leavesNow(briefing: Pick<TripBriefing, 'at' | 'timeKind'>, now: number): boolean {
  return briefing.timeKind === 'depart' && Date.parse(briefing.at) <= now + 5 * 60_000;
}

/**
 * When the next way leaves much later (the services near you have finished for now), a plain sentence saying so. Only for
 * a plan to leave now: a trip planned for tomorrow leaves tomorrow because that was asked for.
 */
export function lateNotice(next: { departAt: number } | null, now: number, driveMinutes: number | null, leavingNow: boolean): string | null {
  if (!leavingNow || !next || next.departAt - now <= 90 * 60_000) return null;
  const drive = driveMinutes ? ` Driving takes about ${driveMinutes} min.` : '';
  return `Nothing leaves near you until ${dayClock(next.departAt, now).replace(/^Tomorrow/, 'tomorrow at')}.${drive}`;
}

/** "Schofields Platform 1": the stop with its platform when one is named, "Station" dropped to keep it short. */
export function stopText(name: string | null | undefined, platform: string | null | undefined): string {
  if (!name) return platform ?? '';
  const short = platform ? name.replace(/\s+(Station|Wharf|Interchange)$/i, '') : name;
  return platform ? `${short} ${platform}` : short;
}

export interface BoardEnd {
  name: string;
  platform: string | null;
  at: number;
}

/** Where the first service leaves from and where the last one arrives, with their times; the trip's ends when the legs name no stops. */
export function boardEnds(option: Pick<TransitOption, 'legs' | 'departAt' | 'arriveAt'>, from: string, to: string): { from: BoardEnd; to: BoardEnd } {
  const rides = option.legs.filter(isRide);
  const first = rides[0];
  const last = rides[rides.length - 1];
  return {
    from: { name: first?.from ?? from, platform: first?.fromPlatform ?? null, at: first?.startAt ?? option.departAt },
    to: { name: last?.to ?? to, platform: last?.toPlatform ?? null, at: last?.endAt ?? option.arriveAt },
  };
}

export type StatusTone = 'good' | 'warn' | 'bad' | 'faint';

/** A tracked service's state: on time, or how late; "Real-time data unavailable" when it is not tracked. */
export function legStatus(leg: Pick<JourneyLeg, 'mode' | 'state' | 'lateMinutes'>): { text: string; tone: StatusTone } {
  const late = leg.lateMinutes ?? null;
  if (late === null && leg.state !== 'LIVE') return { text: 'Real-time data unavailable', tone: 'faint' };
  if (late !== null && late >= 2) return { text: `${late} min late`, tone: late >= 10 ? 'bad' : 'warn' };
  return { text: 'On time', tone: 'good' };
}

/** The journey's state from its services: the worst of them, or on time when every tracked one is; unknown when none is tracked. */
export function boardStatus(option: Pick<TransitOption, 'legs' | 'live'>): { text: string; tone: StatusTone } {
  const rides = option.legs.filter(isRide);
  const tracked = rides.filter((leg) => leg.state === 'LIVE' || (leg.lateMinutes ?? null) !== null);
  if (!tracked.length) return option.live ? { text: 'On time', tone: 'good' } : { text: 'Real-time data unavailable', tone: 'faint' };
  const worst = tracked.reduce((most, leg) => Math.max(most, leg.lateMinutes ?? 0), 0);
  if (worst >= 2) return { text: `${worst} min late`, tone: worst >= 10 ? 'bad' : 'warn' };
  return { text: tracked.length < rides.length ? 'On time (some services not tracked)' : 'On time', tone: 'good' };
}

/** The kind of service the band beside a departure is coloured for: the first ride's. */
export function bandMode(option: Pick<TransitOption, 'modes' | 'legs'>): LegMode {
  return option.modes[0] ?? option.legs.find(isRide)?.mode ?? 'train';
}

/** Every alert and delay across the listed journeys and the trip, once each. */
export function boardAlerts(briefing: Pick<TripBriefing, 'disruptions'> | null, transit: TripMode | null, options: TransitOption[]): TripDisruption[] {
  const seen = new Map<string, TripDisruption>();
  for (const item of [...(transit?.disruptions ?? []), ...options.flatMap((option) => option.disruptions), ...(briefing?.disruptions.filter((item) => item.kind === 'service_alert') ?? [])]) {
    if (!seen.has(item.id)) seen.set(item.id, item);
  }
  return [...seen.values()];
}

/** The ways listed under the departures: everything but driving and the public transport journeys the board already shows. */
export function otherWays(briefing: Pick<TripBriefing, 'modes'>): TripMode[] {
  return briefing.modes.filter((mode) => mode.kind !== 'drive' && mode.kind !== 'public_transport');
}

/** How long a journey's legs show on the board: a wait as "4 mins wait", a walk by its length, a ride with its stops and times. */
export function legLine(leg: JourneyLeg): string {
  if (leg.mode === 'wait') return `${leg.durationMinutes} ${leg.durationMinutes === 1 ? 'min' : 'mins'} wait`;
  if (leg.mode === 'walk' || leg.mode === 'cycle') return `${leg.mode === 'walk' ? 'Walk' : 'Cycle'} ${leg.durationMinutes} min${leg.to ? ` to ${leg.to}` : ''}`;
  if (leg.mode === 'drive' || leg.mode === 'park') return leg.label;
  const from = leg.from ? stopText(leg.from, leg.fromPlatform) : null;
  const to = leg.to ? stopText(leg.to, leg.toPlatform) : null;
  if (from && to && leg.startAt && leg.endAt) return `${from} ${clock(leg.startAt)} → ${to} ${clock(leg.endAt)}`;
  return leg.label;
}

/** A journey drawn as a strip: each leg's share of the whole, so a glance shows how much is walking, waiting and riding. */
export function journeySegments(option: Pick<TransitOption, 'legs' | 'totalMinutes'>): Array<{ mode: LegMode; share: number; line: string | null }> {
  const total = Math.max(1, option.legs.reduce((sum, leg) => sum + leg.durationMinutes, 0));
  return option.legs.map((leg) => ({ mode: leg.mode, share: leg.durationMinutes / total, line: isRide(leg) ? (leg.line ?? null) : null }));
}

/** How many times the traveller changes services. */
export const changesOf = (option: Pick<TransitOption, 'legs'>): number => Math.max(0, option.legs.filter(isRide).length - 1);

/** How long the traveller walks in all. */
export const walkMinutes = (option: Pick<TransitOption, 'legs'>): number => option.legs.filter((leg) => leg.mode === 'walk').reduce((sum, leg) => sum + leg.durationMinutes, 0);

/** "Leave by 7:52": when to set off so the first service is made, and what that first service is. */
export function leaveBy(option: Pick<TransitOption, 'legs' | 'departAt'>): { at: number; walk: number; first: JourneyLeg | null } {
  const first = option.legs.find(isRide) ?? null;
  const walk = option.legs.slice(0, first ? option.legs.indexOf(first) : option.legs.length).filter((leg) => leg.mode === 'walk').reduce((sum, leg) => sum + leg.durationMinutes, 0);
  return { at: option.departAt, walk, first };
}

/** Labels that help choose: Quickest, Cheapest, Direct or Fewest changes, Least walking, All tracked; "+N min" against the soonest for the rest. */
export function smartLabels(options: TransitOption[]): string[][] {
  if (!options.length) return [];
  const quickest = Math.min(...options.map((option) => option.totalMinutes));
  const fares = options.map((option) => option.fare.amountCents).filter((cents): cents is number => cents !== null);
  const cheapest = fares.length > 1 ? Math.min(...fares) : null;
  const changes = options.map(changesOf);
  const fewest = Math.min(...changes);
  const walks = options.map(walkMinutes);
  const leastWalk = Math.min(...walks);
  return options.map((option, index) => {
    const labels: string[] = [];
    if (option.totalMinutes === quickest && options.length > 1) labels.push('Quickest');
    if (cheapest !== null && option.fare.amountCents === cheapest && fares.some((cents) => cents !== cheapest)) labels.push('Cheapest');
    if (changes[index] === 0) labels.push('Direct');
    else if (changes[index] === fewest && changes.some((count) => count !== fewest)) labels.push('Fewest changes');
    if (walks[index] === leastWalk && walks.some((minutes) => minutes !== leastWalk)) labels.push('Least walking');
    const rides = option.legs.filter(isRide);
    if (rides.length && rides.every((leg) => leg.state === 'LIVE')) labels.push('All tracked');
    if (option.trackwork) labels.push('Trackwork');
    else if (options.some((other) => other.trackwork)) labels.push('Avoids trackwork');
    return labels;
  });
}

/** Why a later journey might still be the better pick, against the next one: arrives earlier, fewer changes, cheaper, less walking. */
export function versusNext(option: TransitOption, next: TransitOption): string[] {
  if (option === next) return [];
  const notes: string[] = [];
  if (option.arriveAt < next.arriveAt) notes.push(`arrives ${Math.round((next.arriveAt - option.arriveAt) / 60_000)} min earlier`);
  const fewer = changesOf(next) - changesOf(option);
  if (fewer > 0) notes.push(fewer === changesOf(next) ? 'no changes' : `${fewer} fewer ${fewer === 1 ? 'change' : 'changes'}`);
  if (option.fare.amountCents !== null && next.fare.amountCents !== null && option.fare.amountCents < next.fare.amountCents) notes.push(`saves ${((next.fare.amountCents - option.fare.amountCents) / 100).toFixed(2).replace(/^/, '$')}`);
  const lessWalk = walkMinutes(next) - walkMinutes(option);
  if (lessWalk >= 3) notes.push(`${lessWalk} min less walking`);
  return notes;
}

// ---------------------------------------------------------------------------
// Step by step: the journey in plain words, the stops each ride calls at,
// where the service is now, and limited stops against all stops.
// ---------------------------------------------------------------------------

const cleanStop = (name: string | null | undefined): string => (name ?? '').toLowerCase().replace(/,.*$/, '').replace(/\s+(station|wharf|interchange|light rail)$/i, '').trim();

/**
 * "Limited stops" or "All stops" for each ride of each journey: where two or
 * more journeys ride the same kind of service between the same two stops and
 * call at a different number of stops on the way, the one with the most is
 * "All stops" and the others "Limited stops". Null where nothing compares, so
 * no ride is called express on a guess. Keyed by journey, then ride index.
 */
export function stopPatterns(options: Array<Pick<TransitOption, 'legs'>>): Array<Array<'Limited stops' | 'All stops' | null>> {
  const key = (leg: JourneyLeg) => `${leg.mode}|${cleanStop(leg.from)}|${cleanStop(leg.to)}`;
  const counts = new Map<string, number[]>();
  for (const option of options) {
    for (const leg of option.legs.filter(isRide)) {
      if (!leg.stops?.length || !leg.from || !leg.to) continue;
      counts.set(key(leg), [...(counts.get(key(leg)) ?? []), leg.stops.length]);
    }
  }
  return options.map((option) =>
    option.legs.filter(isRide).map((leg) => {
      const seen = counts.get(key(leg));
      if (!leg.stops?.length || !seen || new Set(seen).size < 2) return null;
      return leg.stops.length === Math.max(...seen) ? 'All stops' : 'Limited stops';
    }),
  );
}

/** Where a ride's service is, by its stop times (real-time when tracked): not yet left, between two stops, at a stop, or arrived. */
export type RidePosition =
  | { kind: 'before'; minutes: number }
  | { kind: 'at'; index: number }
  | { kind: 'between'; index: number }
  | { kind: 'arrived' }
  | { kind: 'unknown' };

export function ridePosition(leg: Pick<JourneyLeg, 'stops' | 'startAt' | 'endAt'>, now: number): RidePosition {
  const stops = leg.stops ?? [];
  const times = stops.map((stop) => stop.at);
  const first = times[0] ?? leg.startAt ?? null;
  const last = times[times.length - 1] ?? leg.endAt ?? null;
  if (first === null || last === null) return { kind: 'unknown' };
  if (now < first - 30_000) return { kind: 'before', minutes: Math.max(0, Math.round((first - now) / 60_000)) };
  if (now >= last) return { kind: 'arrived' };
  for (let index = 0; index < stops.length; index++) {
    const at = times[index];
    if (at === null || at === undefined) continue;
    if (Math.abs(now - at) <= 30_000) return { kind: 'at', index };
    const next = times.slice(index + 1).find((value) => value !== null && value !== undefined);
    if (next !== undefined && next !== null && now > at && now < next) return { kind: 'between', index };
  }
  return { kind: 'unknown' };
}

/** One step of a journey, in plain words: what to do, where, and when. */
export interface Step {
  kind: 'walk' | 'wait' | 'ride' | 'other';
  leg: JourneyLeg;
  /** "Walk 12 min to Schofields Station", "Wait 4 min on Platform 2". */
  text: string;
  /** For a ride, "Limited stops" or "All stops" when the journeys found compare; null otherwise. */
  pattern?: 'Limited stops' | 'All stops' | null;
}

const metres = (km: number | null) => (km === null ? '' : km < 1 ? ` (${Math.round((km * 1000) / 10) * 10} m)` : ` (${km.toFixed(1)} km)`);

/** The journey as steps to follow, first to last, the way a person would say it. */
export function journeySteps(option: Pick<TransitOption, 'legs'>, patterns: Array<'Limited stops' | 'All stops' | null> = []): Step[] {
  const steps: Step[] = [];
  let ride = 0;
  option.legs.forEach((leg, index) => {
    if (leg.mode === 'walk' || leg.mode === 'cycle') {
      const next = option.legs.slice(index + 1).find(isRide);
      const where = leg.to ? (next && cleanStop(next.from) === cleanStop(leg.to) && next.fromPlatform ? stopText(leg.to, next.fromPlatform) : leg.to) : 'your destination';
      steps.push({ kind: 'walk', leg, text: `${leg.mode === 'walk' ? 'Walk' : 'Cycle'} ${leg.durationMinutes} min${metres(leg.distanceKm)} to ${where}` });
    } else if (leg.mode === 'wait') {
      const at = leg.fromPlatform ? ` on ${leg.fromPlatform}` : leg.from ? ` at ${leg.from}` : '';
      steps.push({ kind: 'wait', leg, text: `Wait ${leg.durationMinutes} min${at}` });
    } else if (isRide(leg)) {
      steps.push({ kind: 'ride', leg, text: leg.label, pattern: patterns[ride] ?? null });
      ride++;
    } else {
      steps.push({ kind: 'other', leg, text: leg.label });
    }
  });
  return steps;
}

/** "12 min walk, then T1, then 4 min walk": the whole journey in one line, for a list of options. */
export function journeyLine(option: Pick<TransitOption, 'legs'>): string {
  const parts: string[] = [];
  for (const leg of option.legs) {
    if (leg.mode === 'wait') continue;
    if (leg.mode === 'walk' || leg.mode === 'cycle') {
      if (leg.durationMinutes >= 1) parts.push(`${leg.durationMinutes} min ${leg.mode}`);
    } else if (isRide(leg)) {
      const word: Record<string, string> = { train: 'Train', metro: 'Metro', bus: 'Bus', coach: 'Coach', ferry: 'Ferry', light_rail: 'Light rail' };
      parts.push([word[leg.mode] ?? 'Service', leg.line].filter(Boolean).join(' '));
    }
  }
  return parts.join(' → ');
}
