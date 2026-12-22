import { straightMetres } from '@moveau/journey-planner';
import type { LngLat } from '@moveau/shared-types';
import { overpassFailed, type OverpassElement } from './food-places';

/**
 * Accessible (disabled) parking from OpenStreetMap, through the Overpass API.
 *
 * None of MoveAU's live parking feeds counts accessible bays: Transport for
 * NSW's Car Park API counts standard bays only and leaves accessible bays out
 * of "spots", and the City of Melbourne sensors say whether a bay is taken,
 * not what kind of bay it is. So the live free counts in the app are for
 * standard bays, and the accessible side of the split comes from what mappers
 * have recorded in OpenStreetMap:
 *   amenity=parking with capacity:disabled=N   -> a car park with N accessible bays
 *   amenity=parking_space + parking_space=disabled -> a marked accessible bay, or a group of them
 * That tells the traveller where the bays are, never whether one is free.
 * Every answer says so, and nothing here is ever a count of free spaces.
 *
 * Free data (ODbL): the app credits © OpenStreetMap contributors.
 */

export const ACCESSIBLE_ATTRIBUTION = 'Accessible bays: © OpenStreetMap contributors (ODbL).';
export const ACCESSIBLE_NO_LIVE_COUNT = 'OpenStreetMap maps where accessible bays are, not whether they are free. Live free counts cover standard bays only.';
export const ACCESSIBLE_GAP = "OpenStreetMap didn't answer just now, so accessible bays can't be shown. Try again in a moment.";

export interface AccessibleSpot {
  /** "osm:way/123": stable across calls, so the app can save it. */
  id: string;
  /** The car park's name, or a plain description when the bays are unnamed. */
  name: string;
  location: LngLat;
  /**
   * 'car_park': a car park that has accessible bays among its others.
   * 'bays': an accessible bay, or a group of them, marked by itself (a street bay, a shopping-centre row).
   */
  kind: 'car_park' | 'bays';
  /** Accessible bays mapped, or null when OpenStreetMap says there are some but not how many. */
  bays: number | null;
  /** All bays of the car park, when mapped. Null for a group of accessible bays. */
  totalSpaces: number | null;
  /** True when OpenStreetMap says a fee applies, false when it says parking is free, null when unknown. */
  fee: boolean | null;
  operator: string | null;
  /** Straight-line distance from the point asked about. */
  distanceMetres: number;
}

/** A whole number from an OSM capacity-style value ("12", "12 bays"); null for "yes", "no" or anything else. */
export function capacityOf(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^\s*(\d{1,4})\b/.exec(value);
  if (!match) return null;
  return Number(match[1]);
}

/** An AccessibleSpot from an Overpass element, or null when it has no accessible bays or no position. */
export function spotOf(element: OverpassElement, from: LngLat): AccessibleSpot | null {
  const tags = element.tags ?? {};
  const lat = element.lat ?? element.center?.lat;
  const lng = element.lon ?? element.center?.lon;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  const location = { lng, lat };
  const fee = tags.fee === 'yes' ? true : tags.fee === 'no' ? false : null;
  const operator = tags.operator?.trim().slice(0, 80) || null;
  const base = { id: `osm:${element.type}/${element.id}`, location, fee, operator, distanceMetres: Math.round(straightMetres(from, location)) };

  if (tags.amenity === 'parking') {
    const raw = (tags['capacity:disabled'] ?? '').trim().toLowerCase();
    if (!raw || raw === 'no' || raw === '0') return null;
    const bays = capacityOf(raw);
    if (bays === 0) return null;
    const name = tags.name?.trim().slice(0, 80) || (tags.parking === 'multi-storey' ? 'Multi-storey car park' : tags.parking === 'underground' ? 'Underground car park' : 'Car park');
    return { ...base, name, kind: 'car_park', bays, totalSpaces: capacityOf(tags.capacity) };
  }
  if (tags.amenity === 'parking_space' && tags.parking_space === 'disabled') {
    const bays = capacityOf(tags.capacity) ?? 1;
    const name = tags.name?.trim().slice(0, 80) || (bays === 1 ? 'Accessible bay' : `${bays} accessible bays`);
    return { ...base, name, kind: 'bays', bays, totalSpaces: null };
  }
  return null;
}

/** The Overpass query for accessible bays within `metres` of a point. */
export function accessibleQuery(center: LngLat, metres: number, limit = 200): string {
  const at = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`;
  const around = `(around:${Math.round(metres)},${at})`;
  return `[out:json][timeout:15];(nwr["amenity"="parking"]["capacity:disabled"]${around};nwr["amenity"="parking_space"]["parking_space"="disabled"]${around};);out center ${limit};`;
}

export interface AccessibleParkingDeps {
  fetch: typeof fetch;
  /** The Overpass server, or several separated by commas: the next is tried when one fails or is busy. */
  url: string;
  now: () => number;
  userAgent: string;
  log: (event: Record<string, unknown>) => void;
  /** How long an answer is reused. */
  cacheMs?: number;
}

export interface AccessibleParking {
  /** Accessible bays within `metres` of a point, nearest first; null when OpenStreetMap could not be asked. */
  near(center: LngLat, metres: number): Promise<AccessibleSpot[] | null>;
}

/** Nearby requests share an answer: the centre is rounded to about 1 km and the radius to a few steps. */
const CELL = 0.01;
const RADII = [500, 1000, 2000, 5000, 10_000, 20_000];
/** How long an answer is kept after it goes stale, to stand in when every Overpass server fails. Bays change slowly. */
const STALE_MS = 24 * 60 * 60_000;
const FETCH_TIMEOUT_MS = 20_000;

export function createAccessibleParking(deps: AccessibleParkingDeps): AccessibleParking {
  const cacheMs = deps.cacheMs ?? 6 * 60 * 60_000;
  const cache = new Map<string, { at: number; elements: OverpassElement[] }>();
  const pending = new Map<string, Promise<OverpassElement[] | null>>();

  async function ask(key: string, query: string): Promise<OverpassElement[] | null> {
    const hit = cache.get(key);
    if (hit && deps.now() - hit.at < cacheMs) return hit.elements;
    const running = pending.get(key);
    if (running) return running;
    const started = Date.now();
    const promise = (async (): Promise<OverpassElement[] | null> => {
      const servers = deps.url.split(',').map((url) => url.trim()).filter(Boolean);
      let body: { elements?: OverpassElement[] } | null = null;
      for (const [index, server] of servers.entries()) {
        const last = index === servers.length - 1;
        try {
          const response = await deps.fetch(server, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': deps.userAgent },
            body: `data=${encodeURIComponent(query)}`,
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (!response.ok) {
            deps.log({ event: 'accessible-parking', server: index, ok: false, status: response.status, ms: Date.now() - started, ...(last ? {} : { next: true }) });
            continue;
          }
          const text = await response.text();
          try {
            body = JSON.parse(text) as { elements?: OverpassElement[] };
          } catch {
            deps.log({ event: 'accessible-parking', server: index, ok: false, failure: 'not-json', ms: Date.now() - started, ...(last ? {} : { next: true }) });
            continue;
          }
          // HTTP 200, but the server gave up part way: not an answer.
          if (overpassFailed(body)) {
            body = null;
            deps.log({ event: 'accessible-parking', server: index, ok: false, failure: 'remark', ms: Date.now() - started, ...(last ? {} : { next: true }) });
            continue;
          }
          break;
        } catch (error) {
          deps.log({ event: 'accessible-parking', server: index, ok: false, failure: error instanceof Error ? error.name : 'error', ms: Date.now() - started, ...(last ? {} : { next: true }) });
        }
      }
      try {
        if (!body) {
          if (hit && deps.now() - hit.at < STALE_MS) {
            deps.log({ event: 'accessible-parking', ok: true, stale: true, ageMinutes: Math.round((deps.now() - hit.at) / 60_000), elements: hit.elements.length, ms: Date.now() - started });
            return hit.elements;
          }
          return null;
        }
        const elements = (body.elements ?? []).filter((element) => element && typeof element === 'object');
        if (cache.size > 400) cache.delete(cache.keys().next().value!);
        cache.delete(key);
        cache.set(key, { at: deps.now(), elements });
        // Counts only: never a place or a position.
        deps.log({ event: 'accessible-parking', ok: true, elements: elements.length, ms: Date.now() - started });
        return elements;
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, promise);
    return promise;
  }

  return {
    async near(center, metres) {
      const radius = RADII.find((step) => step >= metres) ?? RADII[RADII.length - 1]!;
      const cell = { lng: Math.round(center.lng / CELL) * CELL, lat: Math.round(center.lat / CELL) * CELL };
      // The query covers the cell's rounding too, so a point at the cell's edge still sees everything within `metres`.
      const elements = await ask(`${cell.lng.toFixed(2)},${cell.lat.toFixed(2)},${radius}`, accessibleQuery(cell, radius + 800));
      if (!elements) return null;
      const spots = elements.map((element) => spotOf(element, center)).filter((spot): spot is AccessibleSpot => spot !== null && spot.distanceMetres <= metres);
      spots.sort((a, b) => a.distanceMetres - b.distanceMetres);
      return spots;
    },
  };
}

/**
 * The accessible bays OpenStreetMap maps at a known car park: the nearest
 * mapped car park with accessible bays within `withinMetres` of it, or a
 * group of accessible bays that close. Null when none is mapped, or when
 * OpenStreetMap could not be asked (the two are told apart by `asked`).
 */
export async function accessibleBaysAt(lookup: AccessibleParking | null, at: LngLat, withinMetres = 120): Promise<{ asked: boolean; bays: number | null; spotId: string | null }> {
  if (!lookup) return { asked: false, bays: null, spotId: null };
  const spots = await lookup.near(at, withinMetres);
  if (!spots) return { asked: false, bays: null, spotId: null };
  const carPark = spots.find((spot) => spot.kind === 'car_park');
  if (carPark) return { asked: true, bays: carPark.bays, spotId: carPark.id };
  const groups = spots.filter((spot) => spot.kind === 'bays');
  if (!groups.length) return { asked: true, bays: null, spotId: null };
  return { asked: true, bays: groups.reduce((sum, spot) => sum + (spot.bays ?? 1), 0), spotId: groups[0]!.id };
}
