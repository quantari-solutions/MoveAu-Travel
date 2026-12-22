import { describe, expect, it } from 'vitest';
import type { EvCharger, EvPrice } from './api';
import { chargeCost, cheapestFirst, energyLabel, evPinPrice, evPriceText, priceTiers, showsChargers, showsFuel, suitsCar, listingAge, priceIsStale } from './ev';
import { DEFAULT_EV_NEEDS } from './settings';

const charger = (id: string, price: EvPrice, plugs: EvCharger['plugs'] = [{ kind: 'type2', name: 'Type 2', kw: 22, count: 2 }], extra: Partial<EvCharger> = {}): EvCharger => ({
  id,
  name: id,
  operator: null,
  address: '',
  location: { lng: 151.2, lat: -33.8 },
  plugs,
  maxKw: Math.max(0, ...plugs.map((plug) => plug.kw ?? 0)) || null,
  price,
  priceText: null,
  operational: true,
  membership: null,
  distanceMetres: null,
  updatedAt: null,
  ...extra,
});

describe('EV chargers on the phone', () => {
  it('shows fuel, chargers or both by the car', () => {
    expect([showsFuel('fuel'), showsChargers('fuel')]).toEqual([true, false]);
    expect([showsFuel('electric'), showsChargers('electric')]).toEqual([false, true]);
    expect([showsFuel('hybrid'), showsChargers('hybrid')]).toEqual([true, true]);
    expect(energyLabel('electric')).toBe('Charging');
    expect(energyLabel('hybrid')).toBe('Fuel & EV');
  });

  it('writes prices plainly and never guesses one', () => {
    expect(evPriceText({ kind: 'per_kwh', min: 0.45, max: 0.45 })).toBe('$0.45/kWh');
    expect(evPriceText({ kind: 'per_kwh', min: 0.3, max: 0.69 })).toBe('$0.30–0.69/kWh');
    expect(evPriceText({ kind: 'free' })).toBe('Free');
    expect(evPriceText({ kind: 'not_listed' })).toBe('Price not listed');
    expect(evPinPrice({ kind: 'per_kwh', min: 0.45, max: 0.6 })).toBe('45¢');
    expect(evPinPrice({ kind: 'not_listed' })).toBe('—');
  });

  it('keeps only chargers that suit the car', () => {
    const fast = charger('fast', { kind: 'per_kwh', min: 0.6, max: 0.6 }, [{ kind: 'ccs2', name: 'CCS2', kw: 150, count: 4 }]);
    const slow = charger('slow', { kind: 'per_kwh', min: 0.3, max: 0.3 });
    const unpriced = charger('unpriced', { kind: 'not_listed' });
    const down = charger('down', { kind: 'free' }, undefined, { operational: false });
    expect(suitsCar(down, DEFAULT_EV_NEEDS)).toBe(false);
    expect(suitsCar(fast, { ...DEFAULT_EV_NEEDS, plug: 'ccs2', minKw: 50 })).toBe(true);
    expect(suitsCar(slow, { ...DEFAULT_EV_NEEDS, plug: 'ccs2' })).toBe(false);
    expect(suitsCar(slow, { ...DEFAULT_EV_NEEDS, minKw: 50 })).toBe(false);
    expect(suitsCar(fast, { ...DEFAULT_EV_NEEDS, maxPricePerKwh: 0.5 })).toBe(false);
    expect(suitsCar(unpriced, { ...DEFAULT_EV_NEEDS, maxPricePerKwh: 0.5 })).toBe(true);
    expect(suitsCar(unpriced, { ...DEFAULT_EV_NEEDS, showUnpriced: false })).toBe(false);
  });

  it('puts the cheapest first and colours it green', () => {
    const list = [
      charger('dear', { kind: 'per_kwh', min: 0.79, max: 0.79 }),
      charger('none', { kind: 'not_listed' }),
      charger('cheap', { kind: 'per_kwh', min: 0.3, max: 0.3 }),
      charger('mid', { kind: 'per_kwh', min: 0.55, max: 0.55 }),
      charger('free', { kind: 'free' }),
    ];
    expect(cheapestFirst(list).map((item) => item.id)).toEqual(['free', 'cheap', 'mid', 'dear', 'none']);
    const tiers = priceTiers(list);
    expect(tiers.get('free')).toBe('cheap');
    expect(tiers.get('dear')).toBe('dear');
    expect(tiers.get('mid')).toBe('mid');
    expect(tiers.get('none')).toBe('unknown');
  });

  it('works out a 10–80% top-up only from a per-kWh price', () => {
    expect(chargeCost({ kind: 'per_kwh', min: 0.5, max: 0.5 }, 60)).toEqual({ kwh: 42, min: 21, max: 21 });
    expect(chargeCost({ kind: 'free' }, 60)).toEqual({ kwh: 42, min: 0, max: 0 });
    expect(chargeCost({ kind: 'per_minute', min: 0.3, max: 0.3 }, 60)).toBeNull();
    expect(chargeCost({ kind: 'not_listed' }, 60)).toBeNull();
  });
  it('never passes off an old price as today\'s', () => {
    const now = Date.parse('2026-12-22T00:00:00Z');
    const old = { ...charger('old', { kind: 'per_kwh', min: 0.4, max: 0.4 }), updatedAt: '2023-07-14T00:00:00Z' };
    const fresh = { ...charger('fresh', { kind: 'per_kwh', min: 0.65, max: 0.65 }), updatedAt: '2026-11-01T00:00:00Z' };
    const undated = { ...charger('undated', { kind: 'per_kwh', min: 0.5, max: 0.5 }), updatedAt: null };
    expect(priceIsStale(old, now)).toBe(true);
    expect(priceIsStale(fresh, now)).toBe(false);
    expect(priceIsStale(undated, now)).toBe(false);
    expect(priceIsStale({ price: { kind: 'not_listed' }, updatedAt: '2020-01-01T00:00:00Z' }, now)).toBe(false);
    // The old 40c is not called cheap, and does not go ahead of a price that is current.
    expect(priceTiers([old, fresh], now).get('old')).toBe('unknown');
    expect(priceTiers([old, fresh], now).get('fresh')).toBe('cheap');
    expect(cheapestFirst([old, fresh], now).map((item) => item.id)).toEqual(['fresh', 'old']);
    expect(listingAge('2023-07-14T00:00:00Z', now)).toBe('3 years ago');
    expect(listingAge('2025-10-22T00:00:00Z', now)).toBe('14 months ago');
  });
});
