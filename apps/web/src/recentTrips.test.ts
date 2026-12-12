import { describe, expect, it } from 'vitest';
import { clearHistory, forgetTrip, HISTORY_KEY, readHistory, readRecentTrips, RECENT_TRIPS_KEY, rememberTrip, withRecentTrip, type RecentTrip } from './recentTrips';

const trip = (from: string, to: string, at = 1, kind?: 'transit' | 'drive'): RecentTrip => ({ from: { name: from, location: from === 'My location' ? null : { lng: 151, lat: -33 } }, to: { name: to, location: { lng: 151.2, lat: -33.9 } }, at, ...(kind ? { kind } : {}) });

const memory = () => {
  const store = new Map<string, string>();
  return { store, storage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) } };
};

describe('recent trips', () => {
  it('keeps the latest first, once each, five at most, counting repeats', () => {
    let list: RecentTrip[] = [];
    for (const [index, to] of ['A', 'B', 'C', 'D', 'E', 'F'].entries()) list = withRecentTrip(list, trip('My location', to, index));
    expect(list.map((item) => item.to.name)).toEqual(['F', 'E', 'D', 'C', 'B']);
    list = withRecentTrip(list, trip('My location', 'C', 9));
    expect(list.map((item) => item.to.name)).toEqual(['C', 'F', 'E', 'D', 'B']);
    expect(list[0]!.count).toBe(2);
  });

  it('reads back what it stored and ignores anything else', () => {
    const { store, storage } = memory();
    rememberTrip(trip('Schofields', 'Martin Place'), storage);
    expect(readRecentTrips(storage)).toEqual([{ ...trip('Schofields', 'Martin Place'), count: 1 }]);
    store.set(RECENT_TRIPS_KEY, '{"not":"a list"}');
    expect(readRecentTrips(storage)).toEqual([]);
    store.set(RECENT_TRIPS_KEY, 'nonsense');
    expect(readRecentTrips(storage)).toEqual([]);
  });

  it('keeps every trip and drive in the history, beyond the short list, and lets one or all be forgotten', () => {
    const { store, storage } = memory();
    for (const [index, to] of ['A', 'B', 'C', 'D', 'E', 'F', 'G'].entries()) rememberTrip(trip('My location', to, index + 1), storage);
    rememberTrip(trip('My location', 'A', 20, 'drive'), storage);
    expect(readRecentTrips(storage)).toHaveLength(5);
    const history = readHistory(storage);
    expect(history.map((item) => `${item.to.name}${item.kind === 'drive' ? ' (drive)' : ''}`)).toEqual(['A (drive)', 'G', 'F', 'E', 'D', 'C', 'B', 'A']);
    expect(forgetTrip(20, storage).map((item) => item.to.name)).toEqual(['G', 'F', 'E', 'D', 'C', 'B', 'A']);
    clearHistory(storage);
    expect(store.has(HISTORY_KEY)).toBe(false);
    expect(readHistory(storage)).toEqual([]);
  });

  it('shows the trips planned before History existed', () => {
    const { store, storage } = memory();
    store.set(RECENT_TRIPS_KEY, JSON.stringify([trip('Schofields', 'Martin Place', 5)]));
    expect(readHistory(storage).map((item) => item.to.name)).toEqual(['Martin Place']);
  });
});
