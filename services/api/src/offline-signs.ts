import { gunzipSync } from 'node:zlib';
import { CELL_DEGREES, type RoadSign, type RoadSignKind } from './road-signs';

/**
 * Road signs built offline from an OpenStreetMap extract of Australia (see scripts/build-road-signs.ts and the
 * road-signs-data GitHub workflow) and published as one file on the repository's "road-signs-data" release. The server
 * downloads it at start and once a day, and answers every square from memory: no Overpass call while people drive.
 */

export const OFFLINE_KINDS: RoadSignKind[] = ['signals', 'stop', 'give_way', 'crossing', 'rail', 'roundabout', 'bump'];
export const ROAD_SIGNS_DATA_URL = 'https://github.com/quantari-solutions/MoveAu-Travel/releases/download/road-signs-data/road-signs-au.json.gz';

/**
 * The file. Version 1 packs each sign as three numbers: kind, and its position in millionths of a degree from the
 * square's south-west corner. Version 2 adds a fourth: -1 for nothing more; 0–179 the axis of the road a stop, give
 * way or crossing stands on; 1000 + a bearing for a sign that is for one direction of travel; 2000 + an index into
 * `rings` for a roundabout, where a ring is [radius in metres, ...bearings of its exits].
 */
export interface DataFile {
  version: number;
  generatedAt: string;
  cellDegrees: number;
  kinds: RoadSignKind[];
  counts: Record<string, number>;
  cells: Record<string, number[]>;
  rings?: number[][];
}

export const EXTRA_NONE = -1;
export const EXTRA_DIR = 1000;
export const EXTRA_RING = 2000;

export interface OfflineSigns {
  /** The signs in one square; null until the file is loaded. A square with nothing mapped is an empty list. */
  cell(x: number, y: number): RoadSign[] | null;
  load(): Promise<boolean>;
}

/** The signs of one square from the file's packed numbers. */
export function unpackCell(x: number, y: number, packed: number[], kinds: RoadSignKind[], cellDegrees = CELL_DEGREES, stride: 3 | 4 = 3, rings: number[][] = []): RoadSign[] {
  const signs: RoadSign[] = [];
  for (let i = 0; i + 2 < packed.length; i += stride) {
    const kind = kinds[packed[i]!];
    if (!kind) continue;
    const sign: RoadSign = { id: `o${x}_${y}_${i / stride}`, kind, lng: Number((x * cellDegrees + packed[i + 1]! / 1e6).toFixed(6)), lat: Number((y * cellDegrees + packed[i + 2]! / 1e6).toFixed(6)), source: 'osm' };
    const extra = stride === 4 ? (packed[i + 3] ?? EXTRA_NONE) : EXTRA_NONE;
    if (extra >= EXTRA_RING) {
      const ring = rings[extra - EXTRA_RING];
      if (ring) {
        sign.radius = ring[0]!;
        sign.exits = ring.slice(1);
      }
    } else if (extra >= EXTRA_DIR) sign.dir = extra - EXTRA_DIR;
    else if (extra >= 0) sign.axis = extra;
    signs.push(sign);
  }
  return signs;
}

export function readDataFile(gzipped: Buffer): DataFile | null {
  try {
    const body = JSON.parse(gunzipSync(gzipped).toString('utf8')) as DataFile;
    if ((body.version !== 1 && body.version !== 2) || body.cellDegrees !== CELL_DEGREES || !Array.isArray(body.kinds) || typeof body.cells !== 'object') return null;
    return body;
  } catch {
    return null;
  }
}

interface Deps {
  fetch: typeof fetch;
  userAgent: string;
  log: (event: Record<string, unknown>) => void;
  url?: string;
}

const DAY_MS = 24 * 60 * 60_000;

export function createOfflineSigns(deps: Deps): OfflineSigns {
  let data: DataFile | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  async function load(): Promise<boolean> {
    const started = Date.now();
    try {
      const response = await deps.fetch(deps.url ?? ROAD_SIGNS_DATA_URL, { headers: { 'User-Agent': deps.userAgent }, signal: AbortSignal.timeout(120_000) });
      if (!response.ok) {
        deps.log({ event: 'road-signs-data', ok: false, status: response.status });
        return false;
      }
      const next = readDataFile(Buffer.from(await response.arrayBuffer()));
      if (!next) {
        deps.log({ event: 'road-signs-data', ok: false, failure: 'unreadable' });
        return false;
      }
      if (data && data.generatedAt === next.generatedAt) return true;
      data = next;
      deps.log({ event: 'road-signs-data', ok: true, generatedAt: next.generatedAt, cells: Object.keys(next.cells).length, counts: next.counts, ms: Date.now() - started });
      return true;
    } catch (error) {
      deps.log({ event: 'road-signs-data', ok: false, failure: error instanceof Error ? error.name : 'error' });
      return false;
    }
  }

  return {
    cell(x, y) {
      if (!data) return null;
      const packed = data.cells[`${x},${y}`];
      return packed ? unpackCell(x, y, packed, data.kinds, data.cellDegrees, data.version === 2 ? 4 : 3, data.rings ?? []) : [];
    },
    async load() {
      const ok = await load();
      if (!timer) {
        timer = setInterval(() => void load(), DAY_MS);
        timer.unref?.();
      }
      return ok;
    },
  };
}
