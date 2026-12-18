import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYERS, MAP_LAYERS_KEY, readLayers } from './mapLayers';
import { SAVED_TRIPS_KEY, isTripSaved, readSavedTrips, renameTrip, saveTrip, tripTitle, unsaveTrip } from './savedTrips';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), data };
};
const at = (name: string, lng: number) => ({ name, location: { lng, lat: -33.8 } });

describe('saved trips', () => {
  it('keeps up to three, newest first, and refuses a fourth until one is removed', () => {
    const store = memory();
    saveTrip(at('Burwood', 151.1), 1, store);
    saveTrip(at('Parramatta', 151.0), 2, store);
    expect(saveTrip(at('Burwood', 151.1), 3, store).list).toHaveLength(2);
    saveTrip({ ...at('Tallawong', 150.9), stopId: '2155384' }, 4, store);
    expect(readSavedTrips(store).map((trip) => trip.name)).toEqual(['Tallawong', 'Parramatta', 'Burwood']);
    const fourth = saveTrip(at('Bella Vista', 150.95), 5, store);
    expect(fourth.full).toBe(true);
    expect(fourth.list).toHaveLength(3);
    unsaveTrip(at('Parramatta', 151.0), store);
    expect(saveTrip(at('Bella Vista', 150.95), 6, store).full).toBe(false);
    expect(isTripSaved(readSavedTrips(store), at('Bella Vista', 150.95))).toBe(true);
    expect(readSavedTrips(store)[0]).toEqual({ name: 'Bella Vista', location: { lng: 150.95, lat: -33.8 }, savedAt: 6 });
  });

  it('renames a saved trip to the traveller own name, and back', () => {
    const store = memory();
    const swordfish = at('24 Swordfish St, Nirimba Fields', 150.91);
    saveTrip(swordfish, 1, store);
    const [named] = renameTrip(swordfish, '  Home  ', store);
    expect(tripTitle(named!)).toBe('Home');
    expect(named!.name).toBe('24 Swordfish St, Nirimba Fields');
    expect(isTripSaved(readSavedTrips(store), swordfish)).toBe(true);
    expect(tripTitle(renameTrip(swordfish, '', store)[0]!)).toBe('24 Swordfish St, Nirimba Fields');
    expect(readSavedTrips(store)[0]).not.toHaveProperty('label');
  });

  it('ignores a broken list', () => {
    const store = memory();
    store.setItem(SAVED_TRIPS_KEY, '{"oops":1}');
    expect(readSavedTrips(store)).toEqual([]);
  });
});

describe('map layers', () => {
  it('reads the saved choice, with the defaults for anything missing', () => {
    const store = memory();
    expect(readLayers(store)).toEqual(DEFAULT_LAYERS);
    store.setItem(MAP_LAYERS_KEY, JSON.stringify({ fuel: true, traffic: false, bays: 'accessible', transport: 'yes' }));
    expect(readLayers(store)).toEqual({ parking: true, fuel: true, traffic: false, transport: false, bays: 'accessible' });
  });
});
