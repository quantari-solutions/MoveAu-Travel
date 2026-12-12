/**
 * Every trip the traveller planned and every place they asked for directions
 * to, kept on this device only (never sent anywhere). The History tab lists
 * them so a trip is one tap away next time, and the Trips tab offers the last
 * few. "My location" is kept by name, without coordinates: it is found again
 * when the trip is picked.
 */

export interface RecentSpot {
  name: string;
  /** Null for the traveller's own location, which is looked up afresh. */
  location: { lng: number; lat: number } | null;
  /** Transport for NSW's stop id when the place is a station or stop. */
  stopId?: string | null;
}

export interface RecentTrip {
  from: RecentSpot;
  to: RecentSpot;
  /** When it was last planned (epoch ms). */
  at: number;
  /** How it was asked for: public transport on the Trips tab, or driving directions on the map. Older entries have none and count as transit. */
  kind?: 'transit' | 'drive';
  /** How many times it has been planned. */
  count?: number;
}

export const RECENT_TRIPS_KEY = 'moveau.recentTrips.v1';
export const HISTORY_KEY = 'moveau.history.v1';
export const RECENT_TRIPS_MAX = 5;
export const HISTORY_MAX = 300;

const sameSpot = (a: RecentSpot, b: RecentSpot) => a.name === b.name && (a.location === null) === (b.location === null);
export const sameTrip = (a: RecentTrip, b: RecentTrip) => sameSpot(a.from, b.from) && sameSpot(a.to, b.to) && (a.kind ?? 'transit') === (b.kind ?? 'transit');

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const local = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

function readList(storage: Pick<Storage, 'getItem'> | null, key: string, max: number): RecentTrip[] {
  try {
    const raw = storage?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is RecentTrip => typeof item?.from?.name === 'string' && typeof item?.to?.name === 'string' && typeof item?.at === 'number').slice(0, max);
  } catch {
    return [];
  }
}

/** The last few trips, for the Trips tab. */
export function readRecentTrips(storage: Pick<Storage, 'getItem'> | null = local()): RecentTrip[] {
  return readList(storage, RECENT_TRIPS_KEY, RECENT_TRIPS_MAX);
}

/** Every trip and destination, latest first. */
export function readHistory(storage: Pick<Storage, 'getItem'> | null = local()): RecentTrip[] {
  const history = readList(storage, HISTORY_KEY, HISTORY_MAX);
  // Trips planned before History existed are not lost: the Trips tab's list seeds it.
  return history.length ? history : readList(storage, RECENT_TRIPS_KEY, RECENT_TRIPS_MAX);
}

/** The list with this trip first, without an earlier copy of it (its count carried on), at most `max` long. */
export function withRecentTrip(list: RecentTrip[], trip: RecentTrip, max = RECENT_TRIPS_MAX): RecentTrip[] {
  const earlier = list.find((item) => sameTrip(item, trip));
  return [{ ...trip, count: (earlier?.count ?? 0) + 1 }, ...list.filter((item) => !sameTrip(item, trip))].slice(0, max);
}

const write = (storage: Store | null, key: string, list: RecentTrip[]) => {
  try {
    storage?.setItem(key, JSON.stringify(list));
  } catch {
    // Remembered for this visit only.
  }
};

/** Records a trip in the history and the short list; the short list comes back for the Trips tab. */
export function rememberTrip(trip: RecentTrip, storage: Store | null = local()): RecentTrip[] {
  write(storage, HISTORY_KEY, withRecentTrip(readHistory(storage), trip, HISTORY_MAX));
  const recent = withRecentTrip(readRecentTrips(storage), trip);
  write(storage, RECENT_TRIPS_KEY, recent);
  return recent;
}

/** Takes one trip out of the history (and the short list), by when it was planned. */
export function forgetTrip(at: number, storage: Store | null = local()): RecentTrip[] {
  const history = readHistory(storage).filter((item) => item.at !== at);
  write(storage, HISTORY_KEY, history);
  write(storage, RECENT_TRIPS_KEY, readRecentTrips(storage).filter((item) => item.at !== at));
  return history;
}

export function clearHistory(storage: Store | null = local()): void {
  try {
    storage?.removeItem(HISTORY_KEY);
    storage?.removeItem(RECENT_TRIPS_KEY);
  } catch {
    // Nothing to clear.
  }
}
