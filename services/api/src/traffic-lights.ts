import { CELL_DEGREES, type RoadSign } from './road-signs';

/**
 * Every set of traffic lights Transport for NSW manages, from its official "Traffic Lights Location" open dataset
 * (Creative Commons Attribution). The server downloads it itself, through the data.gov.au catalogue, when it starts
 * and once a week after. In NSW these replace OpenStreetMap's traffic lights; elsewhere OpenStreetMap's are used.
 *
 * The file's columns are found by name (latitude/longitude); if the file cannot be read as positions in NSW, nothing
 * is made up: the log says so and OpenStreetMap's lights stay.
 */

export const TRAFFIC_LIGHTS_ATTRIBUTION = 'Traffic lights in NSW: Transport for NSW, Traffic Lights Location (CC BY).';
export const TRAFFIC_LIGHTS_PACKAGE = 'https://data.gov.au/data/api/3/action/package_show?id=nsw-2-traffic-lights-location';

/** NSW and the ACT, roughly: a light outside is a misread column, not a light. */
const NSW = { west: 140.9, east: 153.7, south: -37.6, north: -28.1 };
export const inNsw = (lng: number, lat: number) => lng >= NSW.west && lng <= NSW.east && lat >= NSW.south && lat <= NSW.north;

/** One CSV line split into fields, with quoted fields and doubled quotes. */
export function csvFields(line: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      out.push(field);
      field = '';
    } else field += char;
  }
  out.push(field);
  return out.map((value) => value.trim());
}

/** Positions from the CSV: the columns named like latitude and longitude. Null when there are none. */
export function lightsFromCsv(text: string): { lights: Array<[number, number]>; columns: string[] } | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return null;
  const columns = csvFields(lines[0]!);
  const find = (pattern: RegExp) => columns.findIndex((name) => pattern.test(name.trim()));
  const latAt = find(/^(lat|latitude|y_?lat|.*_lat|.*latitude.*)$/i);
  const lngAt = find(/^(lon|lng|long|longitude|x_?lon|.*_lon|.*_lng|.*longitude.*)$/i);
  if (latAt < 0 || lngAt < 0) return { lights: [], columns };
  const lights: Array<[number, number]> = [];
  for (const line of lines.slice(1)) {
    const fields = csvFields(line);
    const lat = Number(fields[latAt]);
    const lng = Number(fields[lngAt]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && inNsw(lng, lat)) lights.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  }
  return { lights, columns };
}

/** Positions from GeoJSON points. */
export function lightsFromGeoJson(body: unknown): Array<[number, number]> {
  const features = (body as { features?: Array<{ geometry?: { type?: string; coordinates?: unknown } }> })?.features ?? [];
  const lights: Array<[number, number]> = [];
  for (const feature of features) {
    const coordinates = feature.geometry?.type === 'Point' ? (feature.geometry.coordinates as number[]) : null;
    if (coordinates && inNsw(coordinates[0]!, coordinates[1]!)) lights.push([Number(coordinates[0]!.toFixed(6)), Number(coordinates[1]!.toFixed(6))]);
  }
  return lights;
}

export interface OfficialLights {
  /** The official lights in one 0.02° square: null while the list is not loaded, or for a square outside NSW. */
  cell(x: number, y: number): RoadSign[] | null;
  load(): Promise<number>;
}

interface Deps {
  fetch: typeof fetch;
  userAgent: string;
  log: (event: Record<string, unknown>) => void;
  packageUrl?: string;
  /** The Transport for NSW key: its Open Data Hub wants it for downloads. Sent to Transport for NSW's own sites only. */
  tfnswKey?: string | null;
}

/** Only Transport for NSW's own sites are given its key. */
export const isTfnswHost = (url: string) => {
  try {
    const host = new URL(url).host.toLowerCase();
    return host === 'transport.nsw.gov.au' || host.endsWith('.transport.nsw.gov.au');
  } catch {
    return false;
  }
};

const WEEK_MS = 7 * 24 * 60 * 60_000;

export function createOfficialLights(deps: Deps): OfficialLights {
  let cells: Map<string, RoadSign[]> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  async function get(url: string): Promise<Response> {
    const headers: Record<string, string> = { 'User-Agent': deps.userAgent, Accept: 'application/json, text/csv, */*' };
    if (deps.tfnswKey && isTfnswHost(url)) headers.Authorization = `apikey ${deps.tfnswKey}`;
    return deps.fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
  }

  async function load(): Promise<number> {
    const started = Date.now();
    try {
      const catalogue = await get(deps.packageUrl ?? TRAFFIC_LIGHTS_PACKAGE);
      if (!catalogue.ok) {
        deps.log({ event: 'traffic-lights', ok: false, step: 'catalogue', status: catalogue.status });
        return 0;
      }
      const resources = ((await catalogue.json()) as { result?: { resources?: Array<{ format?: string; url?: string }> } }).result?.resources ?? [];
      const files = [...resources.filter((item) => (item.format ?? '').toLowerCase() === 'csv'), ...resources.filter((item) => (item.format ?? '').toLowerCase() === 'geojson')].filter((item) => item.url);
      if (!files.length) {
        deps.log({ event: 'traffic-lights', ok: false, step: 'no-file', formats: resources.map((item) => item.format ?? '?') });
        return 0;
      }
      // Each file the catalogue lists is tried in turn, until one reads as lights.
      let lights: Array<[number, number]> = [];
      let columns: string[] = [];
      for (const file of files) {
        const response = await get(file.url!);
        if (!response.ok) {
          deps.log({ event: 'traffic-lights', ok: false, step: 'download', status: response.status, host: new URL(file.url!).host, keyed: Boolean(deps.tfnswKey && isTfnswHost(file.url!)) });
          continue;
        }
        if ((file.format ?? '').toLowerCase() === 'csv') {
          const read = lightsFromCsv(await response.text());
          lights = read?.lights ?? [];
          columns = read?.columns ?? [];
        } else lights = lightsFromGeoJson(await response.json());
        if (lights.length) break;
      }
      if (!lights.length) {
        // The column names help put this right; they hold no traveller's data.
        deps.log({ event: 'traffic-lights', ok: false, step: 'unreadable', columns: columns.slice(0, 20) });
        return 0;
      }
      const next = new Map<string, RoadSign[]>();
      lights.forEach(([lng, lat], index) => {
        const key = `${Math.floor(lng / CELL_DEGREES)},${Math.floor(lat / CELL_DEGREES)}`;
        const list = next.get(key) ?? [];
        list.push({ id: `tfnsw${index}`, kind: 'signals', lng, lat, source: 'tfnsw' });
        next.set(key, list);
      });
      cells = next;
      deps.log({ event: 'traffic-lights', ok: true, lights: lights.length, ms: Date.now() - started });
      return lights.length;
    } catch (error) {
      deps.log({ event: 'traffic-lights', ok: false, failure: error instanceof Error ? error.name : 'error' });
      return 0;
    }
  }

  return {
    cell(x, y) {
      if (!cells) return null;
      const lng = (x + 0.5) * CELL_DEGREES;
      const lat = (y + 0.5) * CELL_DEGREES;
      if (!inNsw(lng, lat)) return null;
      return cells.get(`${x},${y}`) ?? [];
    },
    async load() {
      const count = await load();
      if (!timer) {
        timer = setInterval(() => void load(), WEEK_MS);
        timer.unref?.();
      }
      return count;
    },
  };
}
