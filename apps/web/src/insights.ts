/**
 * What the Dashboard puts first, worked out on the phone from the trip log and
 * the profile: a handful of headline numbers and one suggestion at a time. The
 * figures are the traveller's own trips; nothing here is estimated or made up,
 * and a number that is not known is left off rather than shown as zero.
 */
import { distanceWords, dollarsWords, durationWords, type LoggedTrip, summariseWeek, type WeekSummary, spendIcon, weekBefore, weekStart } from './tripLog';
import type { Routine, TravelStyle, VehicleKind } from './settings';

export type Tone = 'good' | 'bad' | 'neutral';
export interface Headline {
  key: 'distance' | 'time' | 'spent' | 'journeys' | 'savings';
  label: string;
  icon: string;
  value: string;
  /** The change from last week, in words, or null when last week had nothing to compare. */
  change: { text: string; tone: Tone } | null;
}

/** Last week up to the same weekday and time as now, the only fair comparison for a week still under way. */
export function lastWeekToDate(log: LoggedTrip[], now = Date.now()): WeekSummary {
  const until = new Date(now);
  until.setDate(until.getDate() - 7);
  return summariseWeek(log, weekBefore(weekStart(now)), until.getTime());
}

/**
 * More or less than last week. Only money is good or bad news; distance, time and journeys are just different. With the
 * whole of last week to go by (`partial`), only more is said: a week still under way is less than a whole one anyway.
 */
const change = (now: number, before: number | null, partial: boolean, words: (value: number) => string, money = false): Headline['change'] => {
  if (before === null || before <= 0) return null;
  const than = partial ? 'last week' : 'this time last week';
  if (Math.abs(now - before) < Math.max(1, before * 0.02)) return { text: `Same as ${than}`, tone: 'neutral' };
  const up = now > before;
  if (!up && partial) return null;
  return { text: `${up ? '▲' : '▼'} ${words(Math.abs(now - before))} on ${than}`, tone: money ? (up ? 'bad' : 'good') : 'neutral' };
};

/**
 * Up to five numbers, the most useful first: distance, time, spend, journeys,
 * and what is left of the weekly budget (or saved on last week). A number the
 * log cannot give is left out, so a new traveller sees fewer, not zeros.
 * `toDate` is last week up to the same weekday and time (see lastWeekToDate);
 * without it nothing is said to be less or saved.
 */
export function headlines(thisWeek: WeekSummary, lastWeek: WeekSummary, weeklyBudget: number | null, toDate: WeekSummary | null = null): Headline[] {
  const last = toDate ?? lastWeek;
  const partial = toDate === null;
  const hasLast = last.trips > 0;
  const list: Headline[] = [
    { key: 'distance', label: 'Distance', icon: 'pin', value: distanceWords(thisWeek.metres), change: change(thisWeek.metres, hasLast ? last.metres : null, partial, distanceWords) },
    { key: 'time', label: 'Travel time', icon: 'history', value: durationWords(thisWeek.seconds), change: change(thisWeek.seconds, hasLast ? last.seconds : null, partial, durationWords) },
  ];
  if (thisWeek.spendCents !== null) {
    list.push({ key: 'spent', label: 'Spent', icon: spendIcon(thisWeek), value: dollarsWords(thisWeek.spendCents), change: change(thisWeek.spendCents, last.spendCents, partial, dollarsWords, true) });
  }
  list.push({ key: 'journeys', label: 'Journeys', icon: 'directions', value: String(thisWeek.trips), change: change(thisWeek.trips, hasLast ? last.trips : null, partial, String) });
  const budgetCents = weeklyBudget !== null && weeklyBudget > 0 ? Math.round(weeklyBudget * 100) : null;
  if (budgetCents !== null && thisWeek.spendCents !== null) {
    const left = budgetCents - thisWeek.spendCents;
    list.push({
      key: 'savings',
      label: left >= 0 ? 'Left in budget' : 'Over budget',
      icon: 'saved',
      value: dollarsWords(Math.abs(left)),
      change: { text: `of ${dollarsWords(budgetCents)} a week`, tone: left >= 0 ? 'good' : 'bad' },
    });
  } else if (thisWeek.spendCents !== null && toDate !== null && toDate.spendCents !== null && toDate.spendCents - thisWeek.spendCents >= 100) {
    list.push({ key: 'savings', label: 'Saved', icon: 'saved', value: dollarsWords(toDate.spendCents - thisWeek.spendCents), change: { text: 'on this time last week', tone: 'good' } });
  }
  return list.slice(0, 5);
}

export type TipAction = 'routine' | 'budget' | 'where' | 'vehicles';
export interface Tip {
  id: string;
  icon: string;
  title: string;
  body: string;
  tone: Tone;
  action?: { label: string; to: TipAction };
}

export interface TipInput {
  thisWeek: WeekSummary;
  lastWeek: WeekSummary;
  /** Last week up to the same weekday and time (lastWeekToDate). Without it, spending less is not claimed. */
  toDate?: WeekSummary | null;
  routine: Routine | null;
  weeklyBudget: number | null;
  vehicleKind: VehicleKind;
  travelStyle: TravelStyle;
  /** Whether a car is set up in Profile. */
  hasCar: boolean;
}

/**
 * The one suggestion worth making now, or null. Safety first, then money, then
 * time, then setting things up. One at a time, so the Dashboard stays calm.
 */
export function pickTip({ thisWeek, toDate = null, routine, weeklyBudget, vehicleKind, travelStyle, hasCar }: TipInput): Tip | null {
  if (!thisWeek.trips) {
    return { id: 'start', icon: 'directions', title: 'Your week starts with a trip', body: 'Tap Start on any directions, or Live on a journey, and your numbers fill in here.', tone: 'neutral', action: { label: 'Where to?', to: 'where' } };
  }
  if (thisWeek.longestStintSeconds >= 2 * 3600 || thisWeek.breakReminders > 0) {
    return { id: 'break', icon: 'alert', title: 'Take a break on long drives', body: `You drove ${durationWords(thisWeek.longestStintSeconds)} without a stop this week. A 15-minute break every 2 hours keeps you sharp.`, tone: 'bad' };
  }
  if (thisWeek.speedWarnings >= 3) {
    return { id: 'speed', icon: 'camera', title: 'Ease off a little', body: `${thisWeek.speedWarnings} speed warnings this week. Watch for school zones and changing limits.`, tone: 'bad' };
  }
  const budgetCents = weeklyBudget !== null && weeklyBudget > 0 ? Math.round(weeklyBudget * 100) : null;
  if (budgetCents !== null && thisWeek.spendCents !== null && thisWeek.spendCents > budgetCents) {
    return { id: 'over-budget', icon: 'fuel', title: 'Over your weekly budget', body: `${dollarsWords(thisWeek.spendCents)} spent of ${dollarsWords(budgetCents)}.${thisWeek.drives && thisWeek.rides === 0 ? ' Public transport could cost less for some trips: compare in Plan trip.' : ''}`, tone: 'bad', action: { label: 'Budget', to: 'budget' } };
  }
  if (thisWeek.drives >= 2 && thisWeek.trafficDelaySeconds !== null && thisWeek.trafficDelaySeconds >= 20 * 60) {
    return routine
      ? { id: 'traffic', icon: 'history', title: 'Traffic slowed you down', body: `You lost ${durationWords(thisWeek.trafficDelaySeconds)} to traffic this week. Leaving 10 minutes earlier often misses the worst of it.`, tone: 'neutral', action: { label: 'My routine', to: 'routine' } }
      : { id: 'traffic-routine', icon: 'history', title: 'Know when to leave', body: `You lost ${durationWords(thisWeek.trafficDelaySeconds)} to traffic this week. Add your commute and MoveAU tells you when to leave.`, tone: 'neutral', action: { label: 'Set up commute', to: 'routine' } };
  }
  if (budgetCents !== null && thisWeek.spendCents !== null && thisWeek.spendCents >= budgetCents * 0.8) {
    return { id: 'near-budget', icon: 'fuel', title: 'Close to your budget', body: `${dollarsWords(thisWeek.spendCents)} spent of ${dollarsWords(budgetCents)} this week.`, tone: 'neutral', action: { label: 'Budget', to: 'budget' } };
  }
  if (!routine && thisWeek.trips >= 3 && travelStyle !== 'active') {
    return { id: 'routine', icon: 'history', title: 'Add your daily commute', body: 'MoveAU works out when to wake and leave each morning, from live times.', tone: 'neutral', action: { label: 'Set up commute', to: 'routine' } };
  }
  if (thisWeek.spendCents !== null && toDate !== null && toDate.spendCents !== null && toDate.spendCents - thisWeek.spendCents >= 500) {
    return { id: 'saved', icon: 'saved', title: 'Spending less than last week', body: `${dollarsWords(toDate.spendCents - thisWeek.spendCents)} less than by this time last week. Nice work.`, tone: 'good' };
  }
  if (thisWeek.drives && !hasCar && vehicleKind !== 'electric') {
    return { id: 'car', icon: 'drive', title: 'Add your car', body: 'Your fuel type and use let MoveAU cost each drive and find the cheapest fuel.', tone: 'neutral', action: { label: 'My vehicles', to: 'vehicles' } };
  }
  if (budgetCents === null && thisWeek.spendCents !== null) {
    return { id: 'set-budget', icon: 'saved', title: 'Set a weekly budget', body: 'See what is left each week for fuel, tolls and fares.', tone: 'neutral', action: { label: 'Set budget', to: 'budget' } };
  }
  return null;
}

/** Which sections matter to this traveller: an empty or unrelated one is not shown. */
export function relevantSections(input: { thisWeek: WeekSummary; hasLog: boolean; hasPlan: boolean }): { today: boolean; modes: boolean; details: boolean } {
  return {
    today: input.hasPlan,
    modes: input.thisWeek.trips > 0,
    details: input.hasLog,
  };
}
