/**
 * The trips a traveller planned lately, kept on this device only (never sent
 * anywhere), so the Trips tab can offer them with one tap the way a departures
 * app lists saved trips. "My location" is kept by name, without coordinates:
 * it is found again when the trip is picked.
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
}

export const RECENT_TRIPS_KEY = 'moveau.recentTrips.v1';
export const RECENT_TRIPS_MAX = 5;

const sameSpot = (a: RecentSpot, b: RecentSpot) => a.name === b.name && (a.location === null) === (b.location === null);

export function readRecentTrips(storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): RecentTrip[] {
  try {
    const raw = storage?.getItem(RECENT_TRIPS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is RecentTrip => typeof item?.from?.name === 'string' && typeof item?.to?.name === 'string' && typeof item?.at === 'number').slice(0, RECENT_TRIPS_MAX);
  } catch {
    return [];
  }
}

/** The list with this trip first, without an earlier copy of it, at most five long. */
export function withRecentTrip(list: RecentTrip[], trip: RecentTrip): RecentTrip[] {
  return [trip, ...list.filter((item) => !(sameSpot(item.from, trip.from) && sameSpot(item.to, trip.to)))].slice(0, RECENT_TRIPS_MAX);
}

export function rememberTrip(trip: RecentTrip, storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): RecentTrip[] {
  const next = withRecentTrip(readRecentTrips(storage), trip);
  try {
    storage?.setItem(RECENT_TRIPS_KEY, JSON.stringify(next));
  } catch {
    // Remembered for this visit only.
  }
  return next;
}
