import { describe, expect, it } from 'vitest';
import type { TransitOption, TripBriefing, TripMode } from './api';
import { daysWords, morningPlan, nextArrival, parseClock, pickRide, planWords, runsLate } from './routine';

// Times are in the test machine's zone, so they are built with the Date constructor, as the app does.
const at = (year: number, month: number, day: number, hours: number, minutes: number) => new Date(year, month - 1, day, hours, minutes).getTime();
// 12 December 2026 is a Saturday.
const SAT = at(2026, 12, 12, 20, 0);
const MON_0900 = at(2026, 12, 14, 9, 0);

const option = (depart: number, arrive: number, extra: Partial<TransitOption> = {}): TransitOption => ({
  departAt: depart, arriveAt: arrive, totalMinutes: Math.round((arrive - depart) / 60_000), lines: ['T1'], modes: ['train'], live: true, trackwork: false, disruptions: [],
  fare: { kind: 'fare', label: 'Opal', amountCents: 450, certainty: 'estimated' } as unknown as TransitOption['fare'],
  legs: [
    { mode: 'walk', label: 'Walk', durationMinutes: 6, distanceKm: 0.5, state: 'OK' as never },
    { mode: 'train', label: 'Train', durationMinutes: 40, distanceKm: null, state: 'OK' as never, line: 'T1', from: 'Epping', to: 'Town Hall', startAt: depart + 6 * 60_000, endAt: arrive - 3 * 60_000 },
    { mode: 'walk', label: 'Walk', durationMinutes: 3, distanceKm: 0.2, state: 'OK' as never },
  ],
  ...extra,
});

const mode = (kind: TripMode['kind'], extra: Partial<TripMode> = {}): TripMode => ({
  kind, title: kind === 'drive' ? 'Drive' : 'Public transport', available: true, reason: null, lines: [], disruptions: [], basis: 'Transport for NSW trip planner', synthetic: false,
  journey: { totalMinutes: 35 } as unknown as TripMode['journey'],
  ...extra,
});

const briefing = (modes: TripMode[], recommended: TripMode['kind'] | null = 'public_transport'): TripBriefing =>
  ({ modes, recommended, fastest: null, cheapest: null, recommendation: '', disruptions: [], notices: [], synthetic: false } as unknown as TripBriefing);

describe('the next working morning', () => {
  it('reads a clock time and finds the next working day', () => {
    expect(parseClock('08:30')).toEqual({ hours: 8, minutes: 30 });
    expect(parseClock('25:00')).toBeNull();
    expect(nextArrival({ days: [1, 2, 3, 4, 5], arriveBy: '09:00' }, SAT)).toBe(MON_0900);
    // Monday 8:50 is too close to 9: Tuesday is planned.
    expect(nextArrival({ days: [1, 2, 3, 4, 5], arriveBy: '09:00' }, at(2026, 12, 14, 8, 50))).toBe(at(2026, 12, 15, 9, 0));
    // Monday 6 am: today.
    expect(nextArrival({ days: [1, 2, 3, 4, 5], arriveBy: '09:00' }, at(2026, 12, 14, 6, 0))).toBe(MON_0900);
    expect(nextArrival({ days: [], arriveBy: '09:00' }, SAT)).toBeNull();
  });

  it('says the days in a few letters', () => {
    expect(daysWords([1, 2, 3, 4, 5])).toBe('Mon–Fri');
    expect(daysWords([1, 3, 5])).toBe('Mon, Wed, Fri');
    expect(daysWords([1, 2, 3, 4, 5, 6, 7])).toBe('Every day');
    expect(daysWords([])).toBe('No days');
  });
});

describe('the morning plan', () => {
  it('picks the latest train that still arrives with minutes in hand, and wakes the traveller in time to get ready', () => {
    const options = [option(at(2026, 12, 14, 7, 30), at(2026, 12, 14, 8, 19)), option(at(2026, 12, 14, 7, 45), at(2026, 12, 14, 8, 34)), option(at(2026, 12, 14, 8, 0), at(2026, 12, 14, 8, 49)), option(at(2026, 12, 14, 8, 15), at(2026, 12, 14, 9, 4))];
    expect(pickRide(options, MON_0900)?.departAt).toBe(at(2026, 12, 14, 8, 0));
    const plan = morningPlan({ readyMinutes: 45, mode: 'auto' }, briefing([mode('public_transport', { options })]), MON_0900)!;
    expect(plan.leaveAt).toBe(at(2026, 12, 14, 8, 0));
    expect(plan.wakeAt).toBe(at(2026, 12, 14, 7, 15));
    expect(plan.arriveAt).toBe(at(2026, 12, 14, 8, 49));
    expect(plan.ride).toBe('T1 Train from Epping 8:06 am, arrive Town Hall 8:46 am');
    expect(plan.live).toBe(true);
    expect(runsLate(plan)).toBe(false);
    expect(planWords(plan).wake).toBe('Good morning. Leave at 8:00 am to be at work by 9:00 am. T1 Train from Epping 8:06 am, arrive Town Hall 8:46 am.');
  });

  it('takes the first train when none is in time, and says so', () => {
    const late = [option(at(2026, 12, 14, 8, 30), at(2026, 12, 14, 9, 19))];
    const plan = morningPlan({ readyMinutes: 30, mode: 'public_transport' }, briefing([mode('public_transport', { options: late })]), MON_0900)!;
    expect(plan.leaveAt).toBe(at(2026, 12, 14, 8, 30));
    expect(runsLate(plan)).toBe(true);
  });

  it('drives when asked, leaving the trip time plus spare minutes before the arrival', () => {
    const plan = morningPlan({ readyMinutes: 40, mode: 'drive' }, briefing([mode('public_transport', { options: [option(1, 2)] }), mode('drive', { journey: { totalMinutes: 50 } as never, basis: 'Live traffic' })]), MON_0900)!;
    expect(plan.mode).toBe('drive');
    expect(plan.arriveAt).toBe(at(2026, 12, 14, 8, 55));
    expect(plan.leaveAt).toBe(at(2026, 12, 14, 8, 5));
    expect(plan.wakeAt).toBe(at(2026, 12, 14, 7, 25));
    expect(plan.ride).toBeNull();
    expect(plan.live).toBe(true);
  });

  it('carries the planner\'s warnings and makes nothing up without a journey', () => {
    const plan = morningPlan({ readyMinutes: 40, mode: 'auto' }, briefing([mode('public_transport', { options: [option(at(2026, 12, 14, 8, 0), at(2026, 12, 14, 8, 40), { trackwork: true })], disruptions: [{ title: 'T1 delays' } as never] })]), MON_0900)!;
    expect(plan.warnings).toEqual(['Trackwork on this journey', 'T1 delays']);
    expect(morningPlan({ readyMinutes: 40, mode: 'auto' }, briefing([mode('drive', { available: false, journey: null })]), MON_0900)).toBeNull();
  });
});
