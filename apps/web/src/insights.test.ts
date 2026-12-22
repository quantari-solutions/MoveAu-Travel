import { describe, expect, it } from 'vitest';
import { headlines, pickTip, relevantSections, type TipInput } from './insights';
import { dashboardLayout, DASH_SECTIONS, DEFAULT_ROUTINE, settled, type Settings } from './settings';
import { summariseWeek, type LoggedTrip, type WeekSummary } from './tripLog';

const HOUR = 3_600_000;
const trip = (over: Partial<LoggedTrip>): LoggedTrip => ({ startedAt: 10 * HOUR, endedAt: 10.5 * HOUR, mode: 'drive', metres: 12_000, plannedSeconds: 1_800, trafficDelaySeconds: 0, fuelCents: 250, arrived: true, ...over });
const week = (trips: LoggedTrip[]): WeekSummary => summariseWeek(trips, 0, 200 * HOUR);
const none = week([]);
const input = (over: Partial<TipInput>): TipInput => ({ thisWeek: none, lastWeek: none, routine: null, weeklyBudget: null, vehicleKind: 'fuel', travelStyle: 'mixed', hasCar: true, ...over });

describe('headline numbers', () => {
  it('shows at most five, and leaves out what is not known', () => {
    const walked = week([trip({ mode: 'walk', fuelCents: null })]);
    expect(headlines(walked, none, null).map((item) => item.key)).toEqual(['distance', 'time', 'journeys']);
    const drove = week([trip({ tollCents: 300 })]);
    expect(headlines(drove, none, 50).map((item) => item.key)).toEqual(['distance', 'time', 'spent', 'journeys', 'savings']);
  });

  it('counts what is left of the weekly budget, or how far over', () => {
    const drove = week([trip({ fuelCents: 2_000, tollCents: 500 })]);
    const left = headlines(drove, none, 50).find((item) => item.key === 'savings')!;
    expect(left.label).toBe('Left in budget');
    expect(left.value).toBe('$25.00');
    const over = headlines(drove, none, 20).find((item) => item.key === 'savings')!;
    expect(over.label).toBe('Over budget');
    expect(over.change?.tone).toBe('bad');
  });

  it('with no budget, shows a saving only when this week really cost less', () => {
    const cheap = week([trip({ fuelCents: 500, tollCents: 0 })]);
    const dear = week([trip({ fuelCents: 2_500, tollCents: 0 })]);
    expect(headlines(cheap, dear, null).find((item) => item.key === 'savings')?.value).toBe('$20.00');
    expect(headlines(dear, cheap, null).find((item) => item.key === 'savings')).toBeUndefined();
  });

  it('compares with last week only when last week had trips', () => {
    const drove = week([trip({})]);
    expect(headlines(drove, none, null)[0]!.change).toBeNull();
    expect(headlines(drove, week([trip({ metres: 6_000 })]), null)[0]!.change).toEqual({ text: '▲ 6.0 km on last week', tone: 'neutral' });
  });
});

describe('the one suggestion', () => {
  it('invites a first trip when the week is empty', () => {
    expect(pickTip(input({}))?.id).toBe('start');
  });

  it('puts safety before money', () => {
    const long = week([trip({ longestStintSeconds: 2.5 * 3600, fuelCents: 9_000 })]);
    expect(pickTip(input({ thisWeek: long, weeklyBudget: 50 }))?.id).toBe('break');
    const fast = week([trip({ speedWarnings: 4, fuelCents: 9_000 })]);
    expect(pickTip(input({ thisWeek: fast, weeklyBudget: 50 }))?.id).toBe('speed');
  });

  it('says when the budget is passed or close', () => {
    expect(pickTip(input({ thisWeek: week([trip({ fuelCents: 6_000 })]), weeklyBudget: 50 }))?.id).toBe('over-budget');
    expect(pickTip(input({ thisWeek: week([trip({ fuelCents: 4_500 })]), weeklyBudget: 50, routine: DEFAULT_ROUTINE }))?.id).toBe('near-budget');
  });

  it('offers the commute to someone who travels often without one', () => {
    const three = week([trip({}), trip({ startedAt: 30 * HOUR, endedAt: 30.5 * HOUR }), trip({ startedAt: 50 * HOUR, endedAt: 50.5 * HOUR })]);
    expect(pickTip(input({ thisWeek: three, weeklyBudget: 500 }))?.id).toBe('routine');
    expect(pickTip(input({ thisWeek: three, weeklyBudget: 500, routine: DEFAULT_ROUTINE }))).toBeNull();
  });

  it('points at traffic lost, with or without a routine', () => {
    const slow = week([trip({ trafficDelaySeconds: 900 }), trip({ startedAt: 30 * HOUR, endedAt: 30.5 * HOUR, trafficDelaySeconds: 900 })]);
    expect(pickTip(input({ thisWeek: slow }))?.id).toBe('traffic-routine');
    expect(pickTip(input({ thisWeek: slow, routine: DEFAULT_ROUTINE }))?.id).toBe('traffic');
  });
});

describe('what the Dashboard shows', () => {
  it('leaves out sections with nothing in them', () => {
    expect(relevantSections({ thisWeek: none, hasLog: false, hasPlan: false })).toEqual({ today: false, modes: false, details: false });
    expect(relevantSections({ thisWeek: week([trip({})]), hasLog: true, hasPlan: true })).toEqual({ today: true, modes: true, details: true });
  });

  it('keeps the chosen order, drops unknown names and adds new sections', () => {
    expect(dashboardLayout(null).order).toEqual(DASH_SECTIONS);
    const saved = dashboardLayout({ order: ['tip', 'numbers', 'gone' as never, 'tip'], hidden: ['nearby', 'gone' as never] });
    expect(saved.order.slice(0, 2)).toEqual(['today', 'tip']);
    expect([...saved.order].sort()).toEqual([...DASH_SECTIONS].sort());
    expect(saved.hidden).toEqual(['nearby']);
  });
});

describe('the welcome questions', () => {
  const fresh = { onboarded: false, name: '', car: '', routine: null } as Settings;
  it('are for new travellers only', () => {
    expect(settled(fresh).onboarded).toBe(false);
    expect(settled({ ...fresh, name: 'Sam' }).onboarded).toBe(true);
    expect(settled({ ...fresh, routine: DEFAULT_ROUTINE }).onboarded).toBe(true);
  });
});
