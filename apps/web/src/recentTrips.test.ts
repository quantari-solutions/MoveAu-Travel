import { describe, expect, it } from 'vitest';
import { readRecentTrips, RECENT_TRIPS_KEY, rememberTrip, withRecentTrip, type RecentTrip } from './recentTrips';

const trip = (from: string, to: string, at = 1): RecentTrip => ({ from: { name: from, location: from === 'My location' ? null : { lng: 151, lat: -33 } }, to: { name: to, location: { lng: 151.2, lat: -33.9 } }, at });

describe('recent trips', () => {
  it('keeps the latest first, once each, five at most', () => {
    let list: RecentTrip[] = [];
    for (const [index, to] of ['A', 'B', 'C', 'D', 'E', 'F'].entries()) list = withRecentTrip(list, trip('My location', to, index));
    expect(list.map((item) => item.to.name)).toEqual(['F', 'E', 'D', 'C', 'B']);
    list = withRecentTrip(list, trip('My location', 'C', 9));
    expect(list.map((item) => item.to.name)).toEqual(['C', 'F', 'E', 'D', 'B']);
  });

  it('reads back what it stored and ignores anything else', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
    rememberTrip(trip('Schofields', 'Martin Place'), storage);
    expect(readRecentTrips(storage)).toEqual([trip('Schofields', 'Martin Place')]);
    store.set(RECENT_TRIPS_KEY, '{"not":"a list"}');
    expect(readRecentTrips(storage)).toEqual([]);
    store.set(RECENT_TRIPS_KEY, 'nonsense');
    expect(readRecentTrips(storage)).toEqual([]);
  });
});
