import { overpassFailed, type OverpassElement } from './food-places';
import type { OfficialLights } from './traffic-lights';
import type { OfflineSigns } from './offline-signs';

/**
 * Road signs and road features: traffic lights, stop and give way signs, pedestrian crossings, railway level crossings,
 * roundabouts and speed humps. In NSW the traffic lights are Transport for NSW's official list (traffic-lights.ts);
 * everything else comes from the OpenStreetMap database: a file built offline each week from Geofabrik's Australia
 * extract (offline-signs.ts), or, until that has loaded, the public Overpass API. Google offers no such data to apps.
 * Nothing is read from satellite imagery, and a sign missing from the data is not shown.
 *
 * The world is cut into squares of 0.02° (about 2 km); each square is asked for once and kept a day, so every
 * traveller passing through shares the answer and Overpass is asked rarely. Free data (ODbL).
 */

export const ROAD_SIGNS_ATTRIBUTION = 'Stop, give way, crossings and other signs: © OpenStreetMap contributors (ODbL). Some signs may be missing; always obey the signs on the road.';

export type RoadSignKind = 'signals' | 'stop' | 'give_way' | 'crossing' | 'rail' | 'roundabout' | 'bump';

export interface RoadSign {
  /** "n123" for a node, "w456" for a way (a roundabout's ring). */
  id: string;
  kind: RoadSignKind;
  lng: number;
  lat: number;
  /** Where it comes from: Transport for NSW's official list, or OpenStreetMap. */
  source: 'tfnsw' | 'osm';
  /**
   * For a stop, give way sign or crossing: the bearing of the road it stands on, 0–179, so it is shown only to
   * traffic along that road and not to a driver passing the end of the side street it is on. Absent when not known.
   */
  axis?: number;
  /** For a sign that is for one direction of travel only: the bearing of that travel, 0–359. */
  dir?: number;
  /** For a roundabout: about how far from the centre its ring runs, in metres (0 for a mini roundabout). */
  radius?: number;
  /** For a roundabout: the bearing from its centre of each road leaving it, 0–359, so exits can be counted. */
  exits?: number[];
}

/** The size of a square, in degrees. */
export const CELL_DEGREES = 0.02;
/** At most this many signs per square: a dense city centre stays drawable. */
const CELL_LIMIT = 1500;

/** The square a point falls in. */
export const cellOf = (lng: number, lat: number): { x: number; y: number } => ({ x: Math.floor(lng / CELL_DEGREES), y: Math.floor(lat / CELL_DEGREES) });

/** The Overpass query for one square. */
export function signsQuery(x: number, y: number): string {
  const south = (y * CELL_DEGREES).toFixed(4);
  const west = (x * CELL_DEGREES).toFixed(4);
  const north = ((y + 1) * CELL_DEGREES).toFixed(4);
  const east = ((x + 1) * CELL_DEGREES).toFixed(4);
  const box = `(${south},${west},${north},${east})`;
  return (
    `[out:json][timeout:25];(` +
    `node["highway"~"^(traffic_signals|stop|give_way|crossing|mini_roundabout)$"]${box};` +
    `node["railway"="level_crossing"]${box};` +
    `node["traffic_calming"~"^(bump|hump|table|cushion)$"]${box};` +
    `way["junction"="roundabout"]${box};` +
    `);out tags center ${CELL_LIMIT};`
  );
}

/** What a mapped element is, or null when it is nothing the driver needs (an unmarked crossing, a crossing at lights). */
export function signKind(tags: Record<string, string>): RoadSignKind | null {
  if (tags.junction === 'roundabout' || tags.highway === 'mini_roundabout') return 'roundabout';
  if (tags.highway === 'traffic_signals') return 'signals';
  if (tags.highway === 'stop') return 'stop';
  if (tags.highway === 'give_way') return 'give_way';
  if (tags.railway === 'level_crossing') return 'rail';
  if (tags.highway === 'crossing') {
    const crossing = tags.crossing ?? '';
    // A crossing at lights is shown as the lights; an unmarked one is no sign at all.
    if (crossing === 'traffic_signals' || crossing === 'unmarked' || crossing === 'no' || crossing === 'informal') return null;
    if (['zebra', 'marked', 'uncontrolled'].includes(crossing) || tags.crossing_ref === 'zebra' || tags['crossing:markings'] === 'zebra') return 'crossing';
    return null;
  }
  if (tags.traffic_calming && ['bump', 'hump', 'table', 'cushion'].includes(tags.traffic_calming)) return 'bump';
  return null;
}

export function signOf(element: OverpassElement): RoadSign | null {
  const lat = element.lat ?? element.center?.lat;
  const lng = element.lon ?? element.center?.lon;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  const kind = signKind(element.tags ?? {});
  if (!kind) return null;
  return { id: `${element.type === 'way' ? 'w' : element.type === 'relation' ? 'r' : 'n'}${element.id}`, kind, lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)), source: 'osm' };
}

export interface RoadSignsDeps {
  fetch: typeof fetch;
  /** The Overpass server, or several separated by commas: the next is tried when one fails or is busy. */
  url: string;
  now: () => number;
  userAgent: string;
  log: (event: Record<string, unknown>) => void;
  cacheMs?: number;
  /** Transport for NSW's traffic lights: in NSW they replace OpenStreetMap's. */
  official?: OfficialLights | null;
  /** Signs built offline from an OpenStreetMap extract: when loaded, Overpass is not asked at all. */
  offline?: OfflineSigns | null;
}

export interface RoadSigns {
  /** The signs in one square; null when OpenStreetMap could not be asked and nothing is kept for it. */
  cell(x: number, y: number): Promise<RoadSign[] | null>;
  /** The mapped signs of one square already in memory (the offline file, or a square asked for before); null when neither has it. Never asks anyone. */
  cellNow(x: number, y: number): RoadSign[] | null;
}

const FRESH_MS = 24 * 60 * 60_000;
/** Kept this long to stand in when every Overpass server fails. Signs change slowly. */
const STALE_MS = 7 * 24 * 60 * 60_000;
const MAX_CELLS = 1500;
const FETCH_TIMEOUT_MS = 25_000;
/** Overpass's public servers allow a couple of requests at once per address: squares are asked for two at a time. */
const AT_ONCE = 2;

export function createRoadSigns(deps: RoadSignsDeps): RoadSigns {
  const fresh = deps.cacheMs ?? FRESH_MS;
  const cache = new Map<string, { at: number; signs: RoadSign[] }>();
  const pending = new Map<string, Promise<RoadSign[] | null>>();
  let running = 0;
  const queue: Array<() => void> = [];
  const slot = async () => {
    if (running >= AT_ONCE) await new Promise<void>((resolve) => queue.push(resolve));
    running += 1;
  };
  const release = () => {
    running -= 1;
    queue.shift()?.();
  };

  async function fetchCell(x: number, y: number): Promise<RoadSign[] | null> {
    const servers = deps.url.split(',').map((url) => url.trim()).filter(Boolean);
    const query = signsQuery(x, y);
    const started = Date.now();
    for (const [index, server] of servers.entries()) {
      try {
        const response = await deps.fetch(server, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': deps.userAgent },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!response.ok) {
          deps.log({ event: 'road-signs', server: index, ok: false, status: response.status, ms: Date.now() - started });
          continue;
        }
        const body = (await response.json()) as { elements?: OverpassElement[] };
        // HTTP 200, but the server gave up part way: not an answer.
        if (overpassFailed(body)) {
          deps.log({ event: 'road-signs', server: index, ok: false, failure: 'remark', ms: Date.now() - started });
          continue;
        }
        const signs = (body.elements ?? []).map(signOf).filter((sign): sign is RoadSign => sign !== null);
        // Counts only: never which square or where.
        deps.log({ event: 'road-signs', server: index, ok: true, signs: signs.length, ms: Date.now() - started });
        return signs;
      } catch (error) {
        deps.log({ event: 'road-signs', server: index, ok: false, failure: error instanceof Error ? error.name : 'error', ms: Date.now() - started });
      }
    }
    return null;
  }

  return {
    async cell(x, y) {
      // The offline file first; the live Overpass servers only until it has loaded (they are often busy).
      const mapped = deps.offline?.cell(x, y) ?? (await osmCell(x, y));
      const official = deps.official?.cell(x, y) ?? null;
      if (!official) return mapped;
      // Official lights in place of mapped ones; with OpenStreetMap down the official lights still show.
      return [...(mapped ?? []).filter((sign) => sign.kind !== 'signals'), ...official];
    },
    cellNow(x, y) {
      return deps.offline?.cell(x, y) ?? cache.get(`${x},${y}`)?.signs ?? null;
    },
  };

  async function osmCell(x: number, y: number): Promise<RoadSign[] | null> {
    const key = `${x},${y}`;
    const hit = cache.get(key);
    if (hit && deps.now() - hit.at < fresh) return hit.signs;
    const waiting = pending.get(key);
    if (waiting) return waiting;
    const promise = (async () => {
      await slot();
      try {
        const signs = await fetchCell(x, y);
        if (!signs) return hit && deps.now() - hit.at < STALE_MS ? hit.signs : null;
        cache.delete(key);
        if (cache.size >= MAX_CELLS) cache.delete(cache.keys().next().value!);
        cache.set(key, { at: deps.now(), signs });
        return signs;
      } finally {
        release();
        pending.delete(key);
      }
    })();
    pending.set(key, promise);
    return promise;
  }
}
