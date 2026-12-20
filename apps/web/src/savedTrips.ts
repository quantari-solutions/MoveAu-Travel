/**
 * Trips saved on the Where to screen: up to three places, each one tap from
 * Drive or Public transport. Kept on this phone only, never sent anywhere.
 */

export interface SavedTrip {
  name: string;
  location: { lng: number; lat: number };
  stopId?: string;
  googleId?: string;
  /** The traveller's own name for it, like "Home"; the place keeps its real name for directions. */
  label?: string;
  savedAt: number;
}

export const SAVED_TRIPS_KEY = 'moveau.savedTrips.v1';
export const SAVED_TRIPS_MAX = 3;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

const sameTrip = (a: { name: string; location: { lng: number; lat: number } }, b: { name: string; location: { lng: number; lat: number } }) =>
  a.name === b.name && Math.abs(a.location.lng - b.location.lng) < 1e-5 && Math.abs(a.location.lat - b.location.lat) < 1e-5;

export function readSavedTrips(storage: Pick<Storage, 'getItem'> | null = local()): SavedTrip[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(SAVED_TRIPS_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedTrip => typeof item?.name === 'string' && Number.isFinite(item?.location?.lng) && Number.isFinite(item?.location?.lat))
      .slice(0, SAVED_TRIPS_MAX);
  } catch {
    return [];
  }
}

const write = (storage: Store | null, list: SavedTrip[]) => {
  try {
    storage?.setItem(SAVED_TRIPS_KEY, JSON.stringify(list));
  } catch {
    // Kept for this visit only.
  }
  return list;
};

export const isTripSaved = (list: SavedTrip[], place: { name: string; location: { lng: number; lat: number } }) => list.some((item) => sameTrip(item, place));

/** Saves a place, newest first. Refused (the list comes back unchanged, `full` true) when three are already saved. */
export function saveTrip(place: Omit<SavedTrip, 'savedAt'>, now = Date.now(), storage: Store | null = local()): { list: SavedTrip[]; full: boolean } {
  const list = readSavedTrips(storage);
  if (isTripSaved(list, place)) return { list, full: false };
  if (list.length >= SAVED_TRIPS_MAX) return { list, full: true };
  const entry: SavedTrip = { name: place.name, location: place.location, ...(place.stopId ? { stopId: place.stopId } : {}), ...(place.googleId ? { googleId: place.googleId } : {}), savedAt: now };
  return { list: write(storage, [entry, ...list]), full: false };
}

/** The name to show: the traveller's own label, or the place's name. */
export const tripTitle = (trip: SavedTrip) => trip.label || trip.name;

/** Gives a saved trip the traveller's own name (at most 40 characters); an empty name goes back to the place's own. */
export function renameTrip(place: { name: string; location: { lng: number; lat: number } }, label: string, storage: Store | null = local()): SavedTrip[] {
  const clean = label.replace(/\s+/g, ' ').trim().slice(0, 40);
  return write(
    storage,
    readSavedTrips(storage).map((item) => {
      if (!sameTrip(item, place)) return item;
      const { label: _old, ...rest } = item;
      return clean && clean !== item.name ? { ...rest, label: clean } : rest;
    }),
  );
}

export function unsaveTrip(place: { name: string; location: { lng: number; lat: number } }, storage: Store | null = local()): SavedTrip[] {
  return write(storage, readSavedTrips(storage).filter((item) => !sameTrip(item, place)));
}
