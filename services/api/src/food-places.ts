import { straightMetres } from '@moveau/journey-planner';
import { CUISINES, type Cuisine, type Diet, type FoodPlace, type LngLat, type OpeningPeriod } from '@moveau/shared-types';

/**
 * Places to eat from OpenStreetMap, through the Overpass API. Free data
 * (ODbL: the app credits © OpenStreetMap contributors). OSM has no ratings and
 * no prices, so MoveAU never shows a rating or a price level for these: a
 * "best" pick is one that matches the traveller's preferences, is open when
 * they pass (where the hours are mapped) and is closest to the way.
 *
 * Public Overpass servers are for light use: every answer is cached, queries
 * are small, and a slow or failed answer leaves the trip without food
 * suggestions rather than retrying.
 */

export const OVERPASS_ATTRIBUTION = 'Places to eat: © OpenStreetMap contributors (ODbL). OpenStreetMap has no ratings or prices.';
export const FOOD_PLACES_GAP = "OpenStreetMap's places didn't answer just now, so there are no food suggestions for this trip.";

/** OSM `cuisine` values that MoveAU's cuisine list covers. Others are kept as a place with no known cuisine. */
const CUISINE_OF: Record<string, Cuisine> = {
  australian: 'australian', modern_australian: 'australian', steak_house: 'australian', pub: 'australian', barbecue: 'australian',
  coffee_shop: 'cafe', cafe: 'cafe', sandwich: 'cafe', breakfast: 'cafe', brunch: 'cafe', tea: 'cafe', bubble_tea: 'cafe', donut: 'cafe', ice_cream: 'cafe', dessert: 'cafe',
  bakery: 'bakery', pastry: 'bakery', pie: 'bakery',
  thai: 'thai', indian: 'indian', nepalese: 'indian', pakistani: 'indian', sri_lankan: 'indian',
  chinese: 'chinese', cantonese: 'chinese', sichuan: 'chinese', dumpling: 'chinese', dim_sum: 'chinese', yum_cha: 'chinese', hot_pot: 'chinese', noodle: 'chinese', malaysian: 'chinese', taiwanese: 'chinese',
  japanese: 'japanese', sushi: 'japanese', ramen: 'japanese', izakaya: 'japanese', korean: 'korean', vietnamese: 'vietnamese', pho: 'vietnamese',
  italian: 'italian', pasta: 'italian', pizza: 'pizza', burger: 'burgers', burgers: 'burgers', american: 'burgers', chicken: 'burgers', fried_chicken: 'burgers',
  mexican: 'mexican', tex_mex: 'mexican', lebanese: 'lebanese', middle_eastern: 'lebanese', turkish: 'lebanese', kebab: 'lebanese', falafel: 'lebanese', arab: 'lebanese', persian: 'lebanese', greek: 'greek', mediterranean: 'greek',
  seafood: 'seafood', fish_and_chips: 'seafood', fish: 'seafood', healthy: 'healthy', salad: 'healthy', juice: 'healthy', vegan: 'healthy', vegetarian: 'healthy', poke: 'healthy', acai: 'healthy',
};
const DIET_TAGS: Array<[string, Diet]> = [['diet:vegetarian', 'vegetarian'], ['diet:vegan', 'vegan'], ['diet:halal', 'halal'], ['diet:kosher', 'kosher'], ['diet:gluten_free', 'gluten_free']];
const DAYS: Record<string, number> = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/** MoveAU cuisines from an OSM `cuisine` tag (semicolon list), in the tag's order, without repeats. */
export function cuisinesOf(tags: Record<string, string>): Cuisine[] {
  const found: Cuisine[] = [];
  const add = (cuisine: Cuisine | undefined) => {
    if (cuisine && !found.includes(cuisine)) found.push(cuisine);
  };
  for (const raw of (tags.cuisine ?? '').split(/[;,]/)) add(CUISINE_OF[raw.trim().toLowerCase().replace(/[\s-]+/g, '_')]);
  if (tags.shop === 'bakery') add('bakery');
  if (tags.amenity === 'cafe' && !found.length) add('cafe');
  if (tags.amenity === 'ice_cream') add('cafe');
  return found.filter((cuisine) => (CUISINES as readonly string[]).includes(cuisine));
}

/** Diets a place says it caters for. "yes" or "only" is true, "no" is false; a missing tag is unknown and left out. */
export function dietsOf(tags: Record<string, string>): Partial<Record<Diet, boolean>> {
  const diets: Partial<Record<Diet, boolean>> = {};
  for (const [tag, diet] of DIET_TAGS) {
    const value = tags[tag]?.toLowerCase();
    if (value === 'yes' || value === 'only') diets[diet] = true;
    else if (value === 'no') diets[diet] = false;
  }
  if (tags.cuisine?.split(/[;,]/).some((item) => item.trim() === 'vegan')) diets.vegan = true;
  if (tags.cuisine?.split(/[;,]/).some((item) => item.trim() === 'vegetarian' || item.trim() === 'vegan')) diets.vegetarian = true;
  return diets;
}

function dayRange(token: string): number[] | null {
  const days: number[] = [];
  for (const part of token.split(',')) {
    const range = /^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/.exec(part.trim());
    if (!range) return null;
    const start = DAYS[range[1]!]!;
    const end = range[2] ? DAYS[range[2]]! : start;
    for (let day = start; ; day = (day + 1) % 7) {
      if (!days.includes(day)) days.push(day);
      if (day === end) break;
    }
  }
  return days;
}

/**
 * Opening hours from OSM's `opening_hours`, for the common simple forms:
 * "Mo-Fr 07:00-17:00; Sa,Su 08:00-14:00", "24/7", several time ranges a day,
 * and "off" days. Anything with months, holidays, weeks or words is unknown
 * (null): MoveAU would rather say "hours unknown" than guess.
 */
export function openingHoursOf(value: string | undefined): OpeningPeriod[] | null {
  if (!value) return null;
  const text = value.trim();
  if (text === '24/7') return [{ days: [0, 1, 2, 3, 4, 5, 6], open: '00:00', close: '23:59' }];
  const periods: OpeningPeriod[] = [];
  for (const rule of text.split(';')) {
    const part = rule.trim();
    if (!part || /^PH\b|^SH\b/.test(part)) continue;
    const match = /^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?,?)+)?\s*(off|closed|\d{1,2}:\d{2}-\d{1,2}:\d{2}(?:,\s*\d{1,2}:\d{2}-\d{1,2}:\d{2})*)$/.exec(part);
    if (!match) return null;
    const days = match[1] ? dayRange(match[1]) : [0, 1, 2, 3, 4, 5, 6];
    if (!days) return null;
    if (match[2] === 'off' || match[2] === 'closed') {
      for (const period of periods) period.days = period.days.filter((day) => !days.includes(day));
      continue;
    }
    // A later rule for the same day replaces an earlier one, as OSM reads it.
    for (const period of periods) period.days = period.days.filter((day) => !days.includes(day));
    for (const span of match[2]!.split(',')) {
      const [open, close] = span.trim().split('-') as [string, string];
      const pad = (time: string) => (time.length === 4 ? `0${time}` : time);
      periods.push({ days: [...days], open: pad(open), close: pad(close) === '24:00' ? '23:59' : pad(close) });
    }
  }
  const kept = periods.filter((period) => period.days.length);
  return kept.length ? kept : null;
}

/** A FoodPlace from an Overpass element, or null when it has no name or position. */
export function placeOf(element: OverpassElement, ingestedAt: string): FoodPlace | null {
  const tags = element.tags ?? {};
  const name = tags.name?.trim();
  const lat = element.lat ?? element.center?.lat;
  const lng = element.lon ?? element.center?.lon;
  if (!name || typeof lat !== 'number' || typeof lng !== 'number') return null;
  const takeaway = tags.takeaway === 'yes' || tags.takeaway === 'only' ? true : tags.takeaway === 'no' ? false : tags.amenity === 'fast_food' ? true : null;
  return {
    id: `osm:${element.type}/${element.id}`,
    providerId: 'openstreetmap',
    name: name.slice(0, 80),
    location: { lng, lat },
    cuisines: cuisinesOf(tags),
    diets: dietsOf(tags),
    priceLevel: null,
    openingHours: openingHoursOf(tags.opening_hours),
    takeaway,
    source: { providerId: 'openstreetmap', providerName: 'OpenStreetMap', synthetic: false, observedAt: null, ingestedAt },
  };
}

const PLACE_FILTER = '["name"]["amenity"~"^(restaurant|cafe|fast_food|food_court|ice_cream)$"]';
const BAKERY_FILTER = '["name"]["shop"="bakery"]';

/** The Overpass query for places within `metres` of a point. */
export function nearQuery(center: LngLat, metres: number, limit = 120): string {
  const at = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`;
  return `[out:json][timeout:15];(nwr${PLACE_FILTER}(around:${Math.round(metres)},${at});nwr${BAKERY_FILTER}(around:${Math.round(metres)},${at}););out center ${limit};`;
}

/** Points of a path thinned to at most `max`, keeping the ends. */
export function thinPath(path: LngLat[], max = 60): LngLat[] {
  if (path.length <= max) return path;
  const step = (path.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, index) => path[Math.round(index * step)]!);
}

/** The Overpass query for places within `metres` of a path (Overpass takes `around` with a line). */
export function alongQuery(path: LngLat[], metres: number, limit = 160): string {
  const line = thinPath(path).map((point) => `${point.lat.toFixed(5)},${point.lng.toFixed(5)}`).join(',');
  return `[out:json][timeout:15];(nwr${PLACE_FILTER}(around:${Math.round(metres)},${line});nwr${BAKERY_FILTER}(around:${Math.round(metres)},${line}););out center ${limit};`;
}

/**
 * Whether an Overpass answer is a failure in disguise: HTTP 200 with a remark
 * such as "runtime error: Query timed out". Its elements are missing or cut
 * short, so it never means "nothing here".
 */
export function overpassFailed(body: unknown): boolean {
  const remark = (body as { remark?: unknown } | null)?.remark;
  return typeof remark === 'string' && /error|time[d-]?\s?out|out of memory|too many|rate.?limit/i.test(remark);
}

export interface FoodPlacesDeps {
  fetch: typeof fetch;
  /** The Overpass server, or several separated by commas: the next is tried when one fails or is busy. */
  url: string;
  now: () => number;
  userAgent: string;
  log: (event: Record<string, unknown>) => void;
  /** How long an answer is reused. */
  cacheMs?: number;
}

export interface FoodPlaces {
  /** Places within `metres` of a point; null when OpenStreetMap could not be asked. */
  near(center: LngLat, metres: number): Promise<FoodPlace[] | null>;
  /** Places within `metres` of a path; null when OpenStreetMap could not be asked. */
  along(path: LngLat[], metres: number): Promise<FoodPlace[] | null>;
}

const CELL = 0.01; // about 1 km: nearby requests share an answer
/** How long an answer is kept after it goes stale, to stand in when every Overpass server fails. Places change slowly. */
const STALE_MS = 24 * 60 * 60_000;
/** Overpass can take a while on the busy public server, so the wait allows for its own query timeout plus the queue. */
const FETCH_TIMEOUT_MS = 20_000;

export function createFoodPlaces(deps: FoodPlacesDeps): FoodPlaces {
  const cacheMs = deps.cacheMs ?? 60 * 60_000;
  const cache = new Map<string, { at: number; places: FoodPlace[] }>();
  const pending = new Map<string, Promise<FoodPlace[] | null>>();

  async function ask(key: string, query: string, purpose: string): Promise<FoodPlace[] | null> {
    const hit = cache.get(key);
    if (hit && deps.now() - hit.at < cacheMs) return hit.places;
    const running = pending.get(key);
    if (running) return running;
    const started = Date.now();
    const promise = (async (): Promise<FoodPlace[] | null> => {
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
            deps.log({ event: 'food-places', purpose, server: index, ok: false, status: response.status, ms: Date.now() - started, ...(last ? {} : { next: true }) });
            continue;
          }
          const text = await response.text();
          try {
            body = JSON.parse(text) as { elements?: OverpassElement[] };
          } catch {
            // Not the JSON asked for: an error page, logged by its first words only (an error page names no place).
            const words = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
            const at = words.search(/error|too many|rate limit|moved/i);
            deps.log({ event: 'food-places', purpose, server: index, ok: false, failure: 'not-json', message: words.slice(Math.max(0, at), Math.max(0, at) + 200), ms: Date.now() - started, ...(last ? {} : { next: true }) });
            continue;
          }
          if (overpassFailed(body)) {
            body = null;
            deps.log({ event: 'food-places', purpose, server: index, ok: false, failure: 'remark', ms: Date.now() - started, ...(last ? {} : { next: true }) });
            continue;
          }
          break;
        } catch (error) {
          // The error's name, its network cause and the start of its message: a failed request names no place.
          const cause = (error as { cause?: { code?: unknown; name?: unknown } } | null)?.cause;
          const code = cause && typeof cause.code === 'string' ? cause.code : cause && typeof cause.name === 'string' ? cause.name : null;
          deps.log({ event: 'food-places', purpose, server: index, ok: false, failure: error instanceof Error ? error.name : 'error', code, message: error instanceof Error ? error.message.slice(0, 80) : null, ms: Date.now() - started, ...(last ? {} : { next: true }) });
        }
      }
      try {
        if (!body) {
          // Every server failed: the last answer for this spot stands in for up to a day, said so in the log (counts only).
          if (hit && deps.now() - hit.at < STALE_MS) {
            deps.log({ event: 'food-places', purpose, ok: true, stale: true, ageMinutes: Math.round((deps.now() - hit.at) / 60_000), places: hit.places.length, ms: Date.now() - started });
            return hit.places;
          }
          return null;
        }
        const ingestedAt = new Date(deps.now()).toISOString();
        const places = (body.elements ?? []).map((element) => placeOf(element, ingestedAt)).filter((place): place is FoodPlace => place !== null);
        if (cache.size > 400) cache.delete(cache.keys().next().value!);
        cache.delete(key);
        cache.set(key, { at: deps.now(), places });
        // Counts only: never a place or a position.
        deps.log({ event: 'food-places', purpose, ok: true, places: places.length, withHours: places.filter((place) => place.openingHours).length, withCuisine: places.filter((place) => place.cuisines.length).length, ms: Date.now() - started });
        return places;
      } catch (error) {
        deps.log({ event: 'food-places', purpose, ok: false, failure: 'parse', message: error instanceof Error ? error.message.slice(0, 80) : null, ms: Date.now() - started });
        return null;
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, promise);
    return promise;
  }

  return {
    near(center, metres) {
      const key = `near:${Math.round(center.lng / CELL)}:${Math.round(center.lat / CELL)}:${Math.round(metres / 100)}`;
      return ask(key, nearQuery(center, metres), 'near');
    },
    along(path, metres) {
      if (path.length < 2) return path.length ? this.near(path[0]!, metres) : Promise.resolve([]);
      const thin = thinPath(path, 12);
      const key = `along:${thin.map((point) => `${Math.round(point.lng / CELL)}:${Math.round(point.lat / CELL)}`).join('|')}:${Math.round(metres / 100)}`;
      return ask(key, alongQuery(path, metres), 'along');
    },
  };
}

/** How far a place is from a path, in metres (the closest segment). */
export function metresFromPath(point: LngLat, path: LngLat[]): number {
  let best = Infinity;
  for (const vertex of path) best = Math.min(best, straightMetres(point, vertex));
  return best;
}
