import { describe, expect, it } from 'vitest';
import type { CostItem, JourneyLeg } from '@moveau/shared-types';
import { compareJourneys, departBy, evaluateJourney, type JourneyOptionInput } from '../src';

const leg = (mode: JourneyLeg['mode'], minutes: number, overrides: Partial<JourneyLeg> = {}): JourneyLeg => ({ mode, label: mode, durationMinutes: minutes, distanceKm: mode === 'walk' ? 0.4 : null, state: 'SCHEDULED', ...overrides });
const cost = (label: string, cents: number | null, overrides: Partial<CostItem> = {}): CostItem => ({ kind: 'fuel', label, amountCents: cents, certainty: cents === null ? 'UNKNOWN' : 'ESTIMATED', optional: false, explanation: '', ...overrides });
const t0 = Date.parse('2026-12-07T07:30:00+11:00');

const drive: JourneyOptionInput = { id: 'A', title: 'Drive to CBD', kind: 'drive', legs: [leg('drive', 58), leg('walk', 5)], costItems: [cost('Fuel', 650), cost('Tolls', 1100, { kind: 'toll' }), cost('CBD parking', 2600, { kind: 'parking' })], departAt: t0, reliability: null, parking: null, disruptions: [] };
const metro: JourneyOptionInput = { id: 'B', title: 'Drive + Metro', kind: 'drive_park_ride', legs: [leg('drive', 12), leg('walk', 4), leg('wait', 3), leg('metro', 46)], costItems: [cost('Fuel', 140), cost('Metro fare', 480, { kind: 'fare', certainty: 'CONFIRMED' })], departAt: t0, reliability: null, parking: { facilityId: 'tallawong', availableSpaces: 124, state: 'LIVE' }, disruptions: [] };
const train: JourneyOptionInput = { id: 'C', title: 'Drive + Train', kind: 'drive_park_ride', legs: [leg('drive', 15), leg('walk', 6), leg('wait', 5), leg('train', 40), leg('walk', 2), leg('bus', 4)], costItems: [cost('Fuel', 160), cost('Fare', null, { kind: 'fare' })], departAt: t0, reliability: null, parking: { facilityId: 'x', availableSpaces: null, state: 'UNKNOWN' }, disruptions: [] };

describe('evaluateJourney', () => {
  it('sums durations and counts transfers', () => {
    const result = evaluateJourney(train);
    expect(result.totalMinutes).toBe(72);
    expect(result.transfers).toBe(1);
    expect(result.walkingMinutes).toBe(8);
    expect(result.cost.totalCents).toBeNull();
  });
  it('rejects a journey with no legs', () => expect(() => evaluateJourney({ ...drive, legs: [] })).toThrow());
});

describe('compareJourneys', () => {
  it('labels fastest and cheapest only with evidence', () => {
    const { journeys, notes } = compareJourneys([drive, metro, train]);
    const byId = Object.fromEntries(journeys.map((journey) => [journey.id, journey]));
    expect(byId.A!.labels).toContain('fastest');
    expect(byId.B!.labels).toContain('cheapest');
    expect(byId.C!.labels).not.toContain('cheapest'); // unknown fare
    expect(byId.B!.labels).toContain('best_park_and_ride');
    expect(byId.C!.labels).not.toContain('best_park_and_ride'); // unknown spaces
    expect(journeys.flatMap((journey) => journey.labels)).not.toContain('most_reliable');
    expect(notes.join(' ')).toMatch(/unknown cost/);
  });

  it('excludes options that arrive too late or include a cancelled leg', () => {
    const late = compareJourneys([drive, metro], { arriveBy: t0 + 64 * 60_000 });
    expect(late.journeys.map((journey) => journey.id)).toEqual(['A']);
    const cancelled = compareJourneys([{ ...metro, legs: [...metro.legs.slice(0, 3), leg('metro', 46, { state: 'CANCELLED' })] }]);
    expect(cancelled.journeys).toHaveLength(0);
    expect(cancelled.excluded[0]!.reason).toMatch(/cancelled/);
  });

  it('sorts by the chosen priority', () => {
    expect(compareJourneys([drive, metro, train], { sortBy: 'cheapest' }).journeys.map((journey) => journey.id)).toEqual(['B', 'A', 'C']);
  });

  it('works out when to leave', () => expect(departBy(Date.parse('2026-12-07T09:00:00+11:00'), 65)).toBe(Date.parse('2026-12-07T07:55:00+11:00')));
});
