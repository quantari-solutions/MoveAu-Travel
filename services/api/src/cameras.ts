import { readFile } from 'node:fs/promises';
import type { LngLat } from '@moveau/shared-types';
import { nearestOnLine, type RouteStep } from './routing';

/**
 * Speed and red-light cameras from Transport for NSW's "NSW Speed Cameras"
 * dataset (Open Data Hub, CC BY 4.0): fixed speed cameras and red-light
 * speed cameras with their positions, and the roads where mobile speed
 * cameras operate (by suburb and street, with no position). The server reads
 * the copies kept in services/api/data/cameras at start-up and tries to
 * refresh them from the Open Data Hub once a week. Routes are then marked
 * with the cameras on them so the app can warn the driver, the way Waze and
 * Google Maps do, but from the official list rather than driver reports.
 *
 * The lists carry no camera direction, so a camera counts for both
 * directions of its road. NSW and the ACT border town of Queanbeyan only:
 * other states publish no such list that MoveAU reads yet.
 */

export type CameraKind = 'fixed' | 'red_light';

export interface SpeedCamera {
  id: string;
  kind: CameraKind;
  /** The road, as TfNSW words it, e.g. "Hume Highway, between Murrell Street and Queen Street". */
  road: string;
  suburb: string;
  schoolZone: boolean;
  location: LngLat;
}

/** A road where mobile speed cameras operate, from TfNSW's list of enforcement locations. */
export interface MobileCameraRoad {
  street: string;
  suburbs: string[];
}

export interface RouteCamera {
  camera: SpeedCamera;
  metresAlongRoute: number;
  metresFromRoute: number;
}

/** A stretch of the route on a road where mobile speed cameras operate. */
export interface RouteCameraRoad {
  street: string;
  suburbs: string[];
  /** Where the route joins the road. */
  metresAlongRoute: number;
  /** How far the route follows it. */
  lengthMetres: number;
}

export const CAMERA_URLS = {
  fixed: 'https://opendata.transport.nsw.gov.au/data/dataset/fb34bd89-443a-448c-a4a5-7c8caab70c44/resource/bcf2f6f4-ecfb-40e1-a807-0d5eb5f51507/download/fixed-speed-cameras_1.csv',
  red_light: 'https://opendata.transport.nsw.gov.au/data/dataset/fb34bd89-443a-448c-a4a5-7c8caab70c44/resource/debd70a9-f9f4-471c-81ae-c84098576ea6/download/red-light-speed-cameras_1.csv',
  mobile: 'https://opendata.transport.nsw.gov.au/data/dataset/fb34bd89-443a-448c-a4a5-7c8caab70c44/resource/b4e0c74e-10a6-48e8-8421-2cd0294af6ae/download/mobile-speed-camera-locations-january-2022.csv',
} as const;

export const CAMERA_FILES = {
  fixed: new URL('../data/cameras/fixed-speed-cameras.csv', import.meta.url),
  red_light: new URL('../data/cameras/red-light-speed-cameras.csv', import.meta.url),
  mobile: new URL('../data/cameras/mobile-speed-camera-locations.csv', import.meta.url),
} as const;

export const CAMERA_NOTICE = 'Speed and red-light cameras: Transport for NSW (NSW Speed Cameras dataset, CC BY 4.0). Mobile camera roads are where TfNSW says mobile cameras operate, not live sightings.';

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Splits CSV text into rows of fields (RFC 4180 quoting, \r\n or \n line ends). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const clean = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();

/**
 * Reads TfNSW's fixed or red-light camera list: one row per site with up to
 * three camera positions (Lat(1)/Long(1), Lat(2)/Long(2), ...). A site with
 * two positions becomes two cameras. Rows without a usable position are
 * skipped; a row without a suburb or road is kept, with what it has.
 */
export function parseCameraCsv(text: string, kind: CameraKind): SpeedCamera[] {
  const rows = parseCsv(text);
  const header = rows[0]?.map((cell) => clean(cell).toLowerCase()) ?? [];
  const column = (name: string) => header.findIndex((cell) => cell.startsWith(name));
  const schoolAt = column('sz');
  const suburbAt = column('suburb');
  const roadAt = column('road');
  const positions: Array<[number, number]> = [];
  for (let n = 1; n <= 6; n++) {
    const lat = column(`lat(${n})`);
    const lng = column(`long(${n})`);
    if (lat >= 0 && lng >= 0) positions.push([lat, lng]);
  }
  if (roadAt < 0 || positions.length === 0) throw new Error(`${kind} camera list: unexpected columns`);
  const cameras: SpeedCamera[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]!;
    const road = clean(row[roadAt]).replace(/\s*\(school zone\)\s*$/i, '').replace(/\.$/, '');
    const suburb = clean(row[suburbAt]).replace(/\s*\/\s*/g, ' / ');
    const schoolZone = clean(row[schoolAt]).toUpperCase() === 'Y' || /school zone/i.test(row[roadAt] ?? '');
    for (const [latAt, lngAt] of positions) {
      const lat = Number(clean(row[latAt]));
      const lng = Number(clean(row[lngAt]));
      if (!row[latAt]?.trim() || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -44 || lat > -10 || lng < 112 || lng > 154.5) continue;
      cameras.push({
        id: `${kind}:${lat.toFixed(6)},${lng.toFixed(6)}`,
        kind,
        road: road || 'Road not named by TfNSW',
        suburb,
        schoolZone,
        location: { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 },
      });
    }
  }
  return cameras;
}

/** Reads TfNSW's mobile camera list: "Suburb,Street", either field may hold several names separated by commas. */
export function parseMobileCsv(text: string): MobileCameraRoad[] {
  const rows = parseCsv(text);
  const header = rows[0]?.map((cell) => clean(cell).toLowerCase()) ?? [];
  const suburbAt = header.findIndex((cell) => cell.startsWith('suburb'));
  const streetAt = header.findIndex((cell) => cell.startsWith('street'));
  if (suburbAt < 0 || streetAt < 0) throw new Error('mobile camera list: unexpected columns');
  const byStreet = new Map<string, MobileCameraRoad>();
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]!;
    const suburbs = clean(row[suburbAt]).split(',').map(clean).filter(Boolean);
    for (const street of clean(row[streetAt]).split(',').map(clean).filter(Boolean)) {
      const key = roadKey(street);
      if (!key) continue;
      const entry = byStreet.get(key) ?? { street, suburbs: [] };
      for (const suburb of suburbs) if (!entry.suburbs.includes(suburb)) entry.suburbs.push(suburb);
      byStreet.set(key, entry);
    }
  }
  return [...byStreet.values()];
}

const ROAD_WORDS: Record<string, string> = {
  rd: 'road', st: 'street', hwy: 'highway', ave: 'avenue', av: 'avenue', dr: 'drive', pde: 'parade', bvd: 'boulevard', blvd: 'boulevard', cr: 'crescent', cres: 'crescent', pl: 'place', ln: 'lane', mwy: 'motorway', fwy: 'freeway', tce: 'terrace', esp: 'esplanade', cct: 'circuit', ct: 'court', gr: 'grove', cl: 'close', pky: 'parkway', pkwy: 'parkway', nth: 'north', sth: 'south', mt: 'mount',
};

/** A road name reduced to what matters for matching: lower case, abbreviations spelt out, no punctuation or route numbers. */
export function roadKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ROAD_WORDS[word] ?? word)
    .filter((word) => !/^(the|[a-z]\d+|m\d+)$/.test(word))
    .join(' ');
}

// ---------------------------------------------------------------------------
// Along a route
// ---------------------------------------------------------------------------

/** Cameras within `withinMetres` of the route line, in the order they are reached. */
export function camerasAlong(line: Array<[number, number]>, cameras: SpeedCamera[], withinMetres = 45): RouteCamera[] {
  if (line.length < 2 || cameras.length === 0) return [];
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of line) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const pad = 0.002;
  const found: RouteCamera[] = [];
  for (const camera of cameras) {
    const { lng, lat } = camera.location;
    if (lng < west - pad || lng > east + pad || lat < south - pad || lat > north + pad) continue;
    const near = nearestOnLine(line, [lng, lat]);
    if (near.metresFromLine <= withinMetres) found.push({ camera, metresAlongRoute: Math.round(near.metresAlong), metresFromRoute: Math.round(near.metresFromLine) });
  }
  return found.sort((a, b) => a.metresAlongRoute - b.metresAlongRoute);
}

/**
 * The stretches of the route on roads where mobile speed cameras operate:
 * each step's street names are matched against TfNSW's list. Neighbouring
 * steps on the same road become one stretch.
 */
export function mobileRoadsAlong(steps: RouteStep[], along: number[], roads: MobileCameraRoad[]): RouteCameraRoad[] {
  if (steps.length === 0 || roads.length === 0) return [];
  const byKey = new Map(roads.map((road) => [roadKey(road.street), road] as const));
  const found: RouteCameraRoad[] = [];
  for (const step of steps) {
    const road = step.streetNames.map((name) => byKey.get(roadKey(name))).find((item): item is MobileCameraRoad => Boolean(item));
    if (!road) continue;
    const start = along[step.startIndex] ?? 0;
    const end = along[step.endIndex] ?? start;
    const last = found[found.length - 1];
    if (last && last.street === road.street && Math.abs(last.metresAlongRoute + last.lengthMetres - start) < 5) last.lengthMetres = Math.round(end - last.metresAlongRoute);
    else found.push({ street: road.street, suburbs: road.suburbs, metresAlongRoute: Math.round(start), lengthMetres: Math.round(end - start) });
  }
  return found.filter((item) => item.lengthMetres >= 20);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export interface CameraStatus {
  /** Where each list came from: a repository file, the Open Data Hub, or nowhere. */
  from: Record<'fixed' | 'red_light' | 'mobile', 'file' | 'download' | 'none'>;
  fixed: number;
  redLight: number;
  mobileRoads: number;
  failures: string[];
  ms: number;
}

export interface Cameras {
  cameras(): SpeedCamera[];
  mobileRoads(): MobileCameraRoad[];
  load(): Promise<CameraStatus>;
  status(): CameraStatus | null;
}

export interface CameraOptions {
  fetch: typeof fetch;
  urls: Record<keyof typeof CAMERA_URLS, string>;
  files: Record<keyof typeof CAMERA_URLS, URL | string> | null;
  now: () => number;
  userAgent: string;
  log: (event: Record<string, unknown>) => void;
}

const REFRESH_MS = 7 * 86_400_000;
const RETRY_MS = 6 * 3_600_000;
const MAX_BYTES = 4 * 1024 * 1024;
/** A download with fewer rows than this is taken for a broken or login page, and the file copy is kept. */
const MIN_ROWS = { fixed: 50, red_light: 50, mobile: 200 } as const;

export function createCameras(options: CameraOptions): Cameras {
  let fixed: SpeedCamera[] = [];
  let redLight: SpeedCamera[] = [];
  let mobile: MobileCameraRoad[] = [];
  let status: CameraStatus | null = null;
  let loadedAt = 0;
  let triedAt = 0;
  let loading: Promise<CameraStatus> | null = null;

  async function download(url: string): Promise<string | null> {
    try {
      const response = await options.fetch(url, { headers: { 'User-Agent': options.userAgent, Accept: 'text/csv, text/plain;q=0.9, */*;q=0.1' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
      const type = response.headers.get('content-type') ?? '';
      if (!response.ok || /html/i.test(type) || /\/user\/login/.test(response.url)) return null;
      const text = await response.text();
      return text.length <= MAX_BYTES ? text : null;
    } catch {
      return null;
    }
  }

  async function attempt(): Promise<CameraStatus> {
    const started = options.now();
    const result: CameraStatus = { from: { fixed: 'none', red_light: 'none', mobile: 'none' }, fixed: 0, redLight: 0, mobileRoads: 0, failures: [], ms: 0 };
    for (const kind of ['fixed', 'red_light', 'mobile'] as const) {
      const file = options.files?.[kind];
      const copy = file ? await readFile(file, 'utf8').catch(() => null) : null;
      const fresh = await download(options.urls[kind]);
      const apply = (text: string, from: 'file' | 'download'): boolean => {
        try {
          if (kind === 'mobile') {
            const roads = parseMobileCsv(text);
            if (roads.length < MIN_ROWS.mobile) return false;
            mobile = roads;
          } else {
            const cameras = parseCameraCsv(text, kind);
            if (cameras.length < MIN_ROWS[kind]) return false;
            if (kind === 'fixed') fixed = cameras;
            else redLight = cameras;
          }
          result.from[kind] = from;
          return true;
        } catch {
          return false;
        }
      };
      // The download is used when it reads well, else the file; a short or odd download is reported, not used.
      const used = (fresh !== null && apply(fresh, 'download')) || (copy !== null && apply(copy, 'file'));
      if (!used) result.failures.push(kind);
      else if (fresh === null) result.failures.push(`${kind}_download`);
    }
    result.fixed = fixed.length;
    result.redLight = redLight.length;
    result.mobileRoads = mobile.length;
    result.ms = options.now() - started;
    return result;
  }

  async function load(): Promise<CameraStatus> {
    if (loading) return loading;
    triedAt = options.now();
    loading = attempt()
      .then((outcome) => {
        status = outcome;
        if (outcome.fixed && outcome.redLight && outcome.mobileRoads) loadedAt = options.now();
        // Counts, sources and which lists failed only.
        options.log({ event: 'speed-cameras', ...outcome });
        return outcome;
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  }

  const refresh = () => {
    const now = options.now();
    const due = loadedAt ? now - loadedAt > REFRESH_MS : now - triedAt > RETRY_MS;
    if (due && !loading) void load();
  };

  return {
    cameras() {
      refresh();
      return fixed.length || redLight.length ? [...fixed, ...redLight] : [];
    },
    mobileRoads() {
      refresh();
      return mobile;
    },
    load,
    status: () => status,
  };
}
