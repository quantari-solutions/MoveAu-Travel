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
  if (minutes > 90) return clock(departAt);
  return `${minutes} ${minutes === 1 ? 'min' : 'mins'}`;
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
