import { describe, expect, it } from 'vitest';
import { classifyAvailability, deriveCounts, parkingIndicator, predictAvailability, walkingMinutes } from '../src';

describe('deriveCounts', () => {
  it('uses the TfNSW formula: available = spots - total', () => {
    expect(deriveCounts({ capacity: 121, occupied: 100 })).toEqual({ capacity: 121, occupied: 100, available: 21, occupancyPercent: 82.6, issues: [] });
  });

  it('keeps availability unknown when occupancy is unknown (never zero)', () => {
    const result = deriveCounts({ capacity: 455, occupied: null });
    expect(result.available).toBeNull();
    expect(result.occupancyPercent).toBeNull();
  });

  it('keeps availability unknown when capacity is unknown', () => {
    expect(deriveCounts({ capacity: null, occupied: 40 }).available).toBeNull();
  });

  it('flags occupancy above capacity and reports zero free, not a negative number', () => {
    const result = deriveCounts({ capacity: 121, occupied: 130 });
    expect(result.available).toBe(0);
    expect(result.issues).toContain('OCCUPANCY_EXCEEDS_CAPACITY');
  });

  it('rejects negative counts as data-quality issues', () => {
    const result = deriveCounts({ capacity: -5, occupied: -1 });
    expect(result.issues).toEqual(['NEGATIVE_CAPACITY', 'NEGATIVE_OCCUPANCY']);
    expect(result.available).toBeNull();
  });

  it('flags a provider-reported availability that disagrees with the counts', () => {
    expect(deriveCounts({ capacity: 100, occupied: 60, available: 50 }).issues).toContain('INCONSISTENT_COUNTS');
  });
});

describe('classifyAvailability', () => {
  const now = Date.parse('2026-12-07T21:00:00Z');
  const base = { now, freshnessMs: 10 * 60_000, authoritative: true };
  it('is CONFIRMED_AVAILABLE for a fresh authoritative reading with spaces', () => {
    expect(classifyAvailability({ ...base, available: 12, observedAt: now - 60_000 })).toBe('CONFIRMED_AVAILABLE');
  });
  it('is CONFIRMED_OCCUPIED when a fresh reading says zero', () => {
    expect(classifyAvailability({ ...base, available: 0, observedAt: now - 60_000 })).toBe('CONFIRMED_OCCUPIED');
  });
  it('is STALE when the reading is too old', () => {
    expect(classifyAvailability({ ...base, available: 12, observedAt: now - 30 * 60_000 })).toBe('STALE');
  });
  it('is LOCATION_ONLY for a static listing even if it has a capacity', () => {
    expect(classifyAvailability({ ...base, authoritative: false, available: 50, observedAt: now })).toBe('LOCATION_ONLY');
  });
  it('is ESTIMATED_AVAILABLE only from a prediction', () => {
    expect(classifyAvailability({ ...base, available: null, observedAt: null, predictedAvailable: 20 })).toBe('ESTIMATED_AVAILABLE');
  });
  it('treats a reading from the future as unusable', () => {
    expect(classifyAvailability({ ...base, available: 5, observedAt: now + 10 * 60_000 })).toBe('UNAVAILABLE');
  });
});

describe('parkingIndicator', () => {
  it('shows "P ~124" for approximate TfNSW counts', () => {
    expect(parkingIndicator('CONFIRMED_AVAILABLE', 124, 1004, null, { approximate: true }).label).toBe('P ~124');
  });
  it('shows "P FULL"', () => expect(parkingIndicator('CONFIRMED_OCCUPIED', 0, 100).label).toBe('P FULL'));
  it('marks almost full below 10%', () => {
    const indicator = parkingIndicator('CONFIRMED_AVAILABLE', 9, 100);
    expect(indicator.almostFull).toBe(true);
    expect(indicator.tone).toBe('limited');
  });
  it('labels predictions differently from live counts', () => {
    const indicator = parkingIndicator('ESTIMATED_AVAILABLE', null, 100, 20);
    expect(indicator.label).toBe('P ~20');
    expect(indicator.pattern).toBe('striped');
    expect(indicator.description).toMatch(/forecast/);
  });
  it('shows "P ?" for unknown availability', () => expect(parkingIndicator('LOCATION_ONLY', null, null).label).toBe('P ?'));
  it('never relies on colour alone: every tone has a pattern', () => {
    for (const state of ['CONFIRMED_AVAILABLE', 'CONFIRMED_OCCUPIED', 'ESTIMATED_AVAILABLE', 'LOCATION_ONLY', 'STALE', 'UNAVAILABLE'] as const) {
      expect(parkingIndicator(state, 5, 100, 5).pattern).toBeTruthy();
    }
  });
});

describe('predictAvailability', () => {
  const zone = 'Australia/Sydney';
  // Mondays at 07:45 AEDT over 8 weeks. 2026-12-07 is a Monday.
  const monday0745 = (weeksAgo: number) => Date.parse('2026-12-07T07:45:00+11:00') - weeksAgo * 7 * 24 * 3600_000;

  it('returns "Insufficient data for prediction" with too few samples', () => {
    const result = predictAvailability({ history: [{ observedAt: monday0745(1), available: 30 }], arriveAt: monday0745(0), timeZone: zone });
    expect(result).toMatchObject({ status: 'INSUFFICIENT_DATA', message: 'Insufficient data for prediction', sampleSize: 1 });
  });

  it('uses only matching weekday and time-of-day samples', () => {
    const history = [1, 2, 3, 4, 5, 6, 7, 8].map((week) => ({ observedAt: monday0745(week), available: week * 5 }));
    // Noise on a Tuesday that must be ignored.
    history.push({ observedAt: monday0745(1) + 24 * 3600_000, available: 999 });
    const result = predictAvailability({ history, arriveAt: monday0745(0), timeZone: zone });
    if (result.status !== 'OK') throw new Error('expected a prediction');
    expect(result.sampleSize).toBe(8);
    expect(result.expectedAvailable).toBe(23); // median of 5..40 = 22.5 -> 23
    expect(result.probabilityAtLeastOne).toBe(1);
    expect(result.lowerAvailable).toBeLessThanOrEqual(result.expectedAvailable);
    expect(result.upperAvailable).toBeGreaterThanOrEqual(result.expectedAvailable);
    expect(result.confidence).toBe('low');
  });

  it('reports a low probability when the car park is usually full', () => {
    const history = [1, 2, 3, 4, 5, 6, 7, 8].map((week) => ({ observedAt: monday0745(week), available: week === 1 ? 3 : 0 }));
    const result = predictAvailability({ history, arriveAt: monday0745(0), timeZone: zone });
    if (result.status !== 'OK') throw new Error('expected a prediction');
    expect(result.probabilityAtLeastOne).toBe(0.13);
  });

  it('counts separate days, not readings: one day polled every minute is not enough', () => {
    const history = Array.from({ length: 31 }, (_, minute) => ({ observedAt: monday0745(1) + (minute - 15) * 60_000, available: 40 }));
    expect(predictAvailability({ history, arriveAt: monday0745(0), timeZone: zone })).toMatchObject({ status: 'INSUFFICIENT_DATA', sampleSize: 1 });
  });

  it('takes the reading nearest the arrival time from each day, so a day polled often weighs no more', () => {
    const history = [1, 2, 3, 4].flatMap((week) =>
      Array.from({ length: week === 1 ? 31 : 3 }, (_, index) => (week === 1 ? index - 15 : (index - 1) * 5)).map((offset) => ({ observedAt: monday0745(week) + offset * 60_000, available: offset === 0 ? week * 10 : 999 })),
    );
    const result = predictAvailability({ history, arriveAt: monday0745(0), timeZone: zone });
    if (result.status !== 'OK') throw new Error('expected a prediction');
    expect(result).toMatchObject({ sampleSize: 4, expectedAvailable: 25, confidence: 'low' });
    expect(result.upperAvailable).toBeLessThanOrEqual(40);
  });

  it('never uses samples from after the arrival time', () => {
    const history = [1, 2, 3, 4, 5, 6].map((week) => ({ observedAt: monday0745(-week), available: 10 }));
    expect(predictAvailability({ history, arriveAt: monday0745(0), timeZone: zone }).status).toBe('INSUFFICIENT_DATA');
  });
});

describe('walkingMinutes', () => {
  it('rounds up at 4.5 km/h', () => expect(walkingMinutes(400)).toBe(6));
  it('rejects negative distances', () => expect(() => walkingMinutes(-1)).toThrow());
});
