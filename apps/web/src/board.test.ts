import { describe, expect, it } from 'vitest';
import type { JourneyLeg } from '@moveau/shared-types';
import { bandMode, boardAlerts, boardEnds, boardStatus, countdown, journeyLine, journeySteps, legLine, legStatus, otherWays, ridePosition, stopPatterns, stopText } from './board';

const T0 = Date.parse('2026-12-08T07:58:00+11:00');
const minute = 60_000;
const ride = (fields: Partial<JourneyLeg>): JourneyLeg => ({ mode: 'train', label: 'T1 from Schofields Station to Central Station', durationMinutes: 53, distanceKm: 40, state: 'LIVE', ...fields });

describe('the departures board', () => {
  it('counts down to a departure and names the hour when it is far off', () => {
    expect(countdown(T0, T0 + 20_000)).toBe('Now');
    expect(countdown(T0 + 9 * minute, T0)).toBe('9 mins');
    expect(countdown(T0 + 1 * minute, T0)).toBe('1 min');
    expect(countdown(T0 - 3 * minute, T0)).toBe('Gone');
    expect(countdown(T0 + 3 * 60 * minute, T0)).toMatch(/\d/);
  });

  it('writes a stop with its platform the way other apps do', () => {
    expect(stopText('Schofields Station', 'Platform 1')).toBe('Schofields Platform 1');
    expect(stopText('Martin Place Station', null)).toBe('Martin Place Station');
    expect(stopText(null, 'Stand B')).toBe('Stand B');
  });

  it('takes the ends from the first and last service, and the trip when the legs name no stops', () => {
    const legs: JourneyLeg[] = [
      { mode: 'walk', label: 'Walk to Schofields Station', durationMinutes: 5, distanceKm: 0.4, state: 'ESTIMATED', to: 'Schofields Station' },
      ride({ from: 'Schofields Station', fromPlatform: 'Platform 1', to: 'Central Station', toPlatform: 'Platform 16', startAt: T0, endAt: T0 + 53 * minute, line: 'T1', lateMinutes: 0 }),
      { mode: 'wait', label: 'Wait for the M1', durationMinutes: 4, distanceKm: null, state: 'SCHEDULED' },
      ride({ mode: 'metro', from: 'Central Station', fromPlatform: 'Platform 26', to: 'Martin Place Station', toPlatform: 'Platform 4', startAt: T0 + 57 * minute, endAt: T0 + 61 * minute, line: 'M1', lateMinutes: null, state: 'SCHEDULED' }),
    ];
    const ends = boardEnds({ legs, departAt: T0 - 5 * minute, arriveAt: T0 + 61 * minute }, 'Home', 'Work');
    expect(ends.from).toEqual({ name: 'Schofields Station', platform: 'Platform 1', at: T0 });
    expect(ends.to).toEqual({ name: 'Martin Place Station', platform: 'Platform 4', at: T0 + 61 * minute });
    expect(boardEnds({ legs: [], departAt: 1, arriveAt: 2 }, 'Home', 'Work')).toEqual({ from: { name: 'Home', platform: null, at: 1 }, to: { name: 'Work', platform: null, at: 2 } });
    expect(bandMode({ modes: [], legs })).toBe('train');
    expect(legLine(legs[2]!)).toBe('4 mins wait');
    expect(legLine(legs[0]!)).toBe('Walk 5 min to Schofields Station');
    expect(legLine(legs[1]!)).toMatch(/^Schofields Platform 1 \d.* → Central Platform 16 \d/);
  });

  it('reports real-time status honestly: on time, late, or not tracked', () => {
    expect(legStatus({ mode: 'train', state: 'LIVE', lateMinutes: 0 })).toEqual({ text: 'On time', tone: 'good' });
    expect(legStatus({ mode: 'train', state: 'LIVE', lateMinutes: 4 })).toEqual({ text: '4 min late', tone: 'warn' });
    expect(legStatus({ mode: 'train', state: 'LIVE', lateMinutes: 12 })).toEqual({ text: '12 min late', tone: 'bad' });
    expect(legStatus({ mode: 'bus', state: 'SCHEDULED', lateMinutes: null })).toEqual({ text: 'Real-time data unavailable', tone: 'faint' });
    expect(boardStatus({ live: false, legs: [ride({ state: 'SCHEDULED', lateMinutes: null })] })).toEqual({ text: 'Real-time data unavailable', tone: 'faint' });
    expect(boardStatus({ live: true, legs: [ride({ lateMinutes: 0 }), ride({ mode: 'metro', lateMinutes: 3 })] })).toEqual({ text: '3 min late', tone: 'warn' });
    expect(boardStatus({ live: true, legs: [ride({ lateMinutes: 0 }), ride({ mode: 'metro', state: 'SCHEDULED', lateMinutes: null })] })).toEqual({ text: 'On time (some services not tracked)', tone: 'good' });
  });

  it('lists each alert once and leaves driving off the Trips tab', () => {
    const alert = { id: 'a', kind: 'service_alert' as const, severity: 'minor' as const, title: 'Lifts out', detail: null, location: null, isClosure: false, expectedClearanceAt: null, synthetic: false, source: 'TfNSW' };
    const option = { departAt: 0, arriveAt: 1, totalMinutes: 1, legs: [], lines: [], modes: [], fare: { kind: 'fare' as const, label: 'Fare', amountCents: null, certainty: 'UNKNOWN' as const, optional: false, explanation: '' }, disruptions: [alert], live: false, trackwork: false };
    const transit = { kind: 'public_transport' as const, title: 'Public transport', available: true, reason: null, journey: null, lines: [], disruptions: [alert], basis: '', synthetic: false };
    expect(boardAlerts({ disruptions: [alert, { ...alert, id: 'b', kind: 'congestion' }] }, transit, [option, option])).toHaveLength(1);
    const modes = [{ ...transit, kind: 'drive' as const }, transit, { ...transit, kind: 'walk' as const }, { ...transit, kind: 'park_and_ride' as const }];
    expect(otherWays({ modes }).map((mode) => mode.kind)).toEqual(['walk', 'park_and_ride']);
  });
});

import { changesOf, journeySegments, leaveBy, smartLabels, versusNext, walkMinutes } from './board';
import type { TransitOption } from './api';

const fare = (cents: number | null) => ({ kind: 'fare' as const, label: 'Fare', amountCents: cents, certainty: 'ESTIMATED' as const, optional: false, explanation: '' });
const journey = (departAt: number, legs: JourneyLeg[], cents: number | null = 500, trackwork = false): TransitOption => {
  const totalMinutes = legs.reduce((sum, leg) => sum + leg.durationMinutes, 0);
  return { departAt, arriveAt: departAt + totalMinutes * 60_000, totalMinutes, legs, lines: [], modes: [], fare: fare(cents), disruptions: [], live: false, trackwork };
};
const walk = (minutes: number): JourneyLeg => ({ mode: 'walk', label: 'Walk', durationMinutes: minutes, distanceKm: null, state: 'ESTIMATED' });
const train = (minutes: number, live = true): JourneyLeg => ({ mode: 'train', label: 'T1', durationMinutes: minutes, distanceKm: null, state: live ? 'LIVE' : 'SCHEDULED', line: 'T1', lateMinutes: live ? 0 : null });
const wait = (minutes: number): JourneyLeg => ({ mode: 'wait', label: 'Wait', durationMinutes: minutes, distanceKm: null, state: 'SCHEDULED' });

describe('smart departures', () => {
  const direct = journey(0, [walk(6), train(40), walk(4)]);
  const change = journey(5 * 60_000, [walk(2), train(20), wait(4), { ...train(10), mode: 'metro', line: 'M1' }, walk(1)], 400);
  const untracked = journey(10 * 60_000, [walk(6), train(45, false)], 500, true);

  it('draws the journey as shares of its time and counts changes and walking', () => {
    expect(journeySegments(direct).map((segment) => [segment.mode, Math.round(segment.share * 100)])).toEqual([['walk', 12], ['train', 80], ['walk', 8]]);
    expect(changesOf(direct)).toBe(0);
    expect(changesOf(change)).toBe(1);
    expect(walkMinutes(change)).toBe(3);
    expect(leaveBy(direct)).toMatchObject({ at: 0, walk: 6 });
    expect(leaveBy(direct).first?.line).toBe('T1');
  });

  it('labels what helps choose and says why a later journey may still be better', () => {
    expect(smartLabels([direct, change, untracked])).toEqual([
      ['Direct', 'All tracked', 'Avoids trackwork'],
      ['Quickest', 'Cheapest', 'Least walking', 'All tracked', 'Avoids trackwork'],
      ['Direct', 'Trackwork'],
    ]);
    expect(versusNext(change, direct)).toEqual(['arrives 8 min earlier', 'saves $1.00', '7 min less walking']);
    expect(versusNext(direct, change)).toEqual(['no changes']);
    expect(versusNext(direct, direct)).toEqual([]);
  });
});

describe('step by step', () => {
  const stop = (name: string, at: number | null, live = true, platform: string | null = null) => ({ name, platform, at, live });
  // Schofields to Burwood: an all-stops train and a limited-stops one, then the walk.
  const allStops = ride({
    from: 'Schofields Station', fromPlatform: 'Platform 2', to: 'Burwood Station', toPlatform: 'Platform 3', line: 'T1', towards: 'Central', startAt: T0, endAt: T0 + 60 * minute,
    stops: [stop('Schofields Station', T0, true, 'Platform 2'), stop('Riverstone Station', T0 + 4 * minute), stop('Blacktown Station', T0 + 15 * minute), stop('Strathfield Station', T0 + 50 * minute), stop('Burwood Station', T0 + 60 * minute)],
  });
  const limited = ride({
    from: 'Schofields Station', to: 'Burwood Station', line: 'T1', startAt: T0 + 10 * minute, endAt: T0 + 55 * minute,
    stops: [stop('Schofields Station', T0 + 10 * minute), stop('Blacktown Station', T0 + 20 * minute), stop('Burwood Station', T0 + 55 * minute)],
  });
  const walkIn = { mode: 'walk' as const, label: 'Walk to Schofields Station', durationMinutes: 12, distanceKm: 0.85, state: 'ESTIMATED' as const, to: 'Schofields Station' };
  const walkOut = { mode: 'walk' as const, label: 'Walk', durationMinutes: 4, distanceKm: 0.3, state: 'ESTIMATED' as const, to: null };

  it('says which train calls at every stop and which has limited stops, only when two of them compare', () => {
    expect(stopPatterns([{ legs: [walkIn, allStops] }, { legs: [walkIn, limited] }])).toEqual([['All stops'], ['Limited stops']]);
    expect(stopPatterns([{ legs: [allStops] }])).toEqual([[null]]);
    // A bus between other stops does not compare with the train.
    const bus = ride({ mode: 'bus', from: 'Schofields Station', to: 'Tallawong Station', line: '601', stops: [stop('Schofields Station', T0), stop('Tallawong Station', T0 + 9 * minute)] });
    expect(stopPatterns([{ legs: [allStops] }, { legs: [bus] }])).toEqual([[null], [null]]);
  });

  it('knows where the service is now from its stop times', () => {
    expect(ridePosition(allStops, T0 - 6 * minute)).toEqual({ kind: 'before', minutes: 6 });
    expect(ridePosition(allStops, T0 + 4 * minute)).toEqual({ kind: 'at', index: 1 });
    expect(ridePosition(allStops, T0 + 8 * minute)).toEqual({ kind: 'between', index: 1 });
    expect(ridePosition(allStops, T0 + 61 * minute)).toEqual({ kind: 'arrived' });
    expect(ridePosition({ stops: [], startAt: undefined, endAt: undefined }, T0)).toEqual({ kind: 'unknown' });
  });

  it('writes the journey as steps a person would follow, and as one line', () => {
    const steps = journeySteps({ legs: [walkIn, { mode: 'wait', label: 'Wait', durationMinutes: 3, distanceKm: null, state: 'SCHEDULED', from: 'Schofields Station', fromPlatform: 'Platform 2' }, allStops, walkOut] }, ['All stops']);
    expect(steps.map((step) => [step.kind, step.text, step.pattern ?? null])).toEqual([
      ['walk', 'Walk 12 min (850 m) to Schofields Platform 2', null],
      ['wait', 'Wait 3 min on Platform 2', null],
      ['ride', allStops.label, 'All stops'],
      ['walk', 'Walk 4 min (300 m) to your destination', null],
    ]);
    const bus = ride({ mode: 'bus', line: '601' });
    const metro = ride({ mode: 'metro', line: 'M1' });
    expect(journeyLine({ legs: [walkIn, bus, metro, walkOut] })).toBe('12 min walk → Bus 601 → Metro M1 → 4 min walk');
  });
});

import { dayClock, journeyCountdown, lateNotice, leavesNow, nextReplanAt, stillToLeave } from './board';

describe('departures on another day', () => {
  const night = Date.parse('2026-12-16T21:00:00+11:00');
  const morning = Date.parse('2026-12-17T07:55:00+11:00');
  it('says tomorrow, and says plainly that nothing leaves until then', () => {
    expect(dayClock(morning, night)).toMatch(/^Tomorrow 7:55/);
    expect(dayClock(night + 10 * 60_000, night)).toMatch(/^9:10/);
    expect(countdown(morning, night)).toMatch(/^Tomorrow/);
    expect(lateNotice({ departAt: morning }, night, 47, true)).toMatch(/^Nothing leaves near you until tomorrow at 7:55.*Driving takes about 47 min\.$/);
    expect(lateNotice({ departAt: night + 20 * 60_000 }, night, 47, true)).toBeNull();
  });
  it('says nothing of the kind about a trip planned for another time', () => {
    expect(leavesNow({ at: new Date(night - 60_000).toISOString(), timeKind: 'depart' }, night)).toBe(true);
    expect(leavesNow({ at: new Date(morning).toISOString(), timeKind: 'depart' }, night)).toBe(false);
    expect(leavesNow({ at: new Date(morning).toISOString(), timeKind: 'arrive' }, night)).toBe(false);
    expect(lateNotice({ departAt: morning }, night, 47, false)).toBeNull();
  });
});

describe('a board left open', () => {
  const at = (minutes: number) => T0 + minutes * minute;
  // Set off at 0, 10 and 20; a 6 min walk, then the train.
  const options = [0, 10, 20].map((start) => journey(at(start), [walk(6), { ...train(40), startAt: at(start + 6) }]));
  const transit = { options } as unknown as Parameters<typeof stillToLeave>[0];
  it('moves on a few minutes after the time to set off, when the walk no longer fits before the service leaves', () => {
    expect(stillToLeave(transit, options, at(0))).toEqual([0, 1, 2]);
    expect(stillToLeave(transit, options, at(2))).toEqual([0, 1, 2]);
    expect(journeyCountdown(options[0]!, at(2))).toBe('4 mins');
    // Four minutes after the time to set off, a six-minute walk cannot be made: the next journey is the one to show.
    expect(stillToLeave(transit, options, at(4))).toEqual([1, 2]);
    expect(stillToLeave(transit, options, at(60))).toEqual([]);
    // A board of journeys leaving now plans again as its earliest journey slips away.
    expect(nextReplanAt(options, at(0))).toBe(at(3) + 1_000);
    expect(nextReplanAt(options, at(60))).toBeNull();
  });
  it('keeps the one answer of a planner that gives no departures', () => {
    expect(stillToLeave({} as Parameters<typeof stillToLeave>[0], options.slice(0, 1), at(60))).toEqual([0]);
  });
});
