import { describe, expect, it } from 'vitest';
import type { JourneyLeg } from '@moveau/shared-types';
import { bandMode, boardAlerts, boardEnds, boardStatus, countdown, legLine, legStatus, otherWays, stopText } from './board';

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
