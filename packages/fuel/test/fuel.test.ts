import { describe, expect, it } from 'vitest';
import { calculateFuelSavings, classifyFuelPrice, dollars, effectivePrice, fuelWatchWindow, mapFuelCode, normaliseFuelPrice, rankStations } from '../src';

describe('normaliseFuelPrice', () => {
  it('keeps cents per litre', () => expect(normaliseFuelPrice(189.9, 'cents_per_litre')).toEqual({ ok: true, centsPerLitre: 189.9, assumedUnit: 'cents_per_litre' }));
  it('converts dollars per litre', () => expect(normaliseFuelPrice(1.899, 'dollars_per_litre')).toMatchObject({ ok: true, centsPerLitre: 189.9 }));
  it('infers dollars when the value is below 10', () => expect(normaliseFuelPrice(1.899, 'unknown')).toMatchObject({ ok: true, centsPerLitre: 189.9, assumedUnit: 'dollars_per_litre' }));
  it('infers tenths of a cent (1899)', () => expect(normaliseFuelPrice(1899, 'unknown')).toMatchObject({ ok: true, centsPerLitre: 189.9 }));
  it('rejects an implausible price', () => expect(normaliseFuelPrice(18.99, 'cents_per_litre').ok).toBe(false));
  it('rejects an ambiguous value', () => expect(normaliseFuelPrice(25, 'unknown').ok).toBe(false));
  it('rejects zero and negatives', () => {
    expect(normaliseFuelPrice(0, 'cents_per_litre').ok).toBe(false);
    expect(normaliseFuelPrice(-150, 'cents_per_litre').ok).toBe(false);
  });
});

describe('mapFuelCode', () => {
  it('maps known codes', () => {
    expect(mapFuelCode('U91')).toBe('U91');
    expect(mapFuelCode('e10')).toBe('E10');
    expect(mapFuelCode('PDL')).toBe('PDL');
  });
  it('returns null for unknown codes instead of guessing', () => expect(mapFuelCode('B20')).toBeNull());
});

describe('effective price windows', () => {
  it('maps a WA FuelWatch date to 06:00-06:00 AWST', () => {
    expect(fuelWatchWindow('2026-12-08')).toEqual({ effectiveFrom: '2026-12-07T22:00:00.000Z', effectiveUntil: '2026-12-08T22:00:00.000Z' });
  });

  it("never presents tomorrow's price as today's", () => {
    const today = { ...fuelWatchWindow('2026-12-07'), centsPerLitre: 189.9 };
    const tomorrow = { ...fuelWatchWindow('2026-12-08'), centsPerLitre: 175.9 };
    // 15:00 AWST on 7 Dec: tomorrow's price is already published.
    const now = Date.parse('2026-12-07T15:00:00+08:00');
    const { current, upcoming } = effectivePrice([tomorrow, today], now);
    expect(current?.centsPerLitre).toBe(189.9);
    expect(upcoming?.centsPerLitre).toBe(175.9);
  });

  it('switches at 06:00 AWST', () => {
    const today = { ...fuelWatchWindow('2026-12-07'), centsPerLitre: 189.9 };
    const tomorrow = { ...fuelWatchWindow('2026-12-08'), centsPerLitre: 175.9 };
    expect(effectivePrice([today, tomorrow], Date.parse('2026-12-08T05:59:00+08:00')).current?.centsPerLitre).toBe(189.9);
    expect(effectivePrice([today, tomorrow], Date.parse('2026-12-08T06:00:00+08:00')).current?.centsPerLitre).toBe(175.9);
  });

  it('classifies report age', () => {
    const now = Date.parse('2026-12-07T10:00:00Z');
    expect(classifyFuelPrice(now - 3600_000, now)).toBe('REPORTED');
    expect(classifyFuelPrice(now - 100 * 3600_000, now)).toBe('REPORTED'); // four days: still the price at the pump
    expect(classifyFuelPrice(now - 200 * 3600_000, now)).toBe('STALE');
    expect(classifyFuelPrice(null, now)).toBe('UNKNOWN');
  });
});

describe('calculateFuelSavings', () => {
  it('reproduces the master requirements example exactly', () => {
    const result = calculateFuelSavings({ currentCentsPerLitre: 189.9, alternativeCentsPerLitre: 169.9, litres: 60, additionalDistanceKm: 10, consumptionLitresPer100Km: 8 });
    expect(result.grossSavingsCents).toBe(1200); // $12.00
    expect(result.additionalFuelLitres).toBe(0.8);
    expect(result.additionalFuelCostCents).toBe(136); // $1.36 (135.92c)
    expect(result.netSavingsCents).toBe(1064); // $10.64
    expect(result.breakEvenLitres).toBe(6.8);
    expect(result.worthwhile).toBe(true);
  });

  it('avoids floating-point drift', () => {
    // 0.1 + 0.2 style traps: 3 x 0.1 c/L differences over 30 L.
    const result = calculateFuelSavings({ currentCentsPerLitre: 170.3, alternativeCentsPerLitre: 170.0, litres: 30, additionalDistanceKm: 0, consumptionLitresPer100Km: 8 });
    expect(result.grossSavingsCents).toBe(9);
  });

  it('subtracts tolls and running costs', () => {
    const result = calculateFuelSavings({ currentCentsPerLitre: 189.9, alternativeCentsPerLitre: 169.9, litres: 60, additionalDistanceKm: 10, consumptionLitresPer100Km: 8, additionalTollsCents: 850, runningCostCentsPerKm: 10 });
    expect(result.netSavingsCents).toBe(1200 - 136 - 850 - 100);
  });

  it('reports net savings as unknown when tolls are unknown', () => {
    const result = calculateFuelSavings({ currentCentsPerLitre: 189.9, alternativeCentsPerLitre: 169.9, litres: 60, additionalDistanceKm: 10, consumptionLitresPer100Km: 8, additionalTollsCents: null });
    expect(result.netSavingsCents).toBeNull();
    expect(result.worthwhile).toBeNull();
    expect(result.explanation.join(' ')).toMatch(/unknown/);
  });

  it('says a long detour for a small fill is not worthwhile', () => {
    const result = calculateFuelSavings({ currentCentsPerLitre: 185.9, alternativeCentsPerLitre: 179.9, litres: 20, additionalDistanceKm: 30, consumptionLitresPer100Km: 10 });
    expect(result.worthwhile).toBe(false);
    expect(result.netSavingsCents).toBeLessThan(0);
  });

  it('has no break-even when the alternative is not cheaper', () => {
    expect(calculateFuelSavings({ currentCentsPerLitre: 170, alternativeCentsPerLitre: 175, litres: 40, additionalDistanceKm: 2, consumptionLitresPer100Km: 8 }).breakEvenLitres).toBeNull();
  });

  it('rejects invalid input', () => {
    expect(() => calculateFuelSavings({ currentCentsPerLitre: 0, alternativeCentsPerLitre: 170, litres: 40, additionalDistanceKm: 2, consumptionLitresPer100Km: 8 })).toThrow();
    expect(() => calculateFuelSavings({ currentCentsPerLitre: 180, alternativeCentsPerLitre: 170, litres: -1, additionalDistanceKm: 2, consumptionLitresPer100Km: 8 })).toThrow();
  });
});

describe('rankStations', () => {
  it('ranks by effective cost, not pump price', () => {
    const ranked = rankStations(
      [
        { stationId: 'near', name: 'Near', location: { lng: 0, lat: 0 }, centsPerLitre: 185.9, detourKm: 0.5, routed: false },
        { stationId: 'cheap-far', name: 'Cheap but far', location: { lng: 0, lat: 0 }, centsPerLitre: 179.9, detourKm: 40, routed: false },
        { stationId: 'cheap-close', name: 'Cheap and close', location: { lng: 0, lat: 0 }, centsPerLitre: 181.9, detourKm: 3, routed: false },
      ],
      40,
      8,
    );
    expect(ranked.map((station) => station.stationId)).toEqual(['cheap-close', 'near', 'cheap-far']);
    expect(ranked[0]!.savingsVersusNearestCents).toBeGreaterThan(0);
    expect(ranked.at(-1)!.savingsVersusNearestCents).toBeLessThan(0);
  });
});

describe('dollars', () => {
  it('formats cents', () => {
    expect(dollars(1064)).toBe('$10.64');
    expect(dollars(-250)).toBe('-$2.50');
  });
});
