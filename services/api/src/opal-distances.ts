import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import type { FareStop, RailDistances } from './opal-fares';

/**
 * Transport for NSW's "Opal Distance Tables" (Opal Fares dataset, Open Data
 * Hub, CC BY 4.0): the shortest track distance between every pair of metro
 * and train stations, which is what Opal charges by. The server reads a copy
 * kept in the repository (services/api/data), or else tries to download it;
 * on 8 Dec 2026 TfNSW refused the download without a login. It reads only
 * the rail table. Until it has the table, fares fall back to the distance
 * along the planned route and say so.
 *
 * The table is a grid: a header row with "TSN" (the station number),
 * "Station Name" and one column per station, then a row per station with
 * its distances in km.
 */

export const OPAL_DISTANCES_URL =
  'https://opendata.transport.nsw.gov.au/data/dataset/a0f8e50d-aa28-4c5a-8aca-818d920244c9/resource/08722006-fcc6-4398-9549-b16f9529090f/download/open-data-opal-distance-tables-2026-06.xlsx';

// ---------------------------------------------------------------------------
// Reading an .xlsx file: a zip of XML parts
// ---------------------------------------------------------------------------

const MAX_PART_BYTES = 64 * 1024 * 1024;

/** The parts of a zip file, inflated when read. */
export function unzip(buffer: Buffer): Map<string, () => Buffer> {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip file');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const parts = new Map<string, () => Buffer>();
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('broken zip directory');
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('broken zip entry');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + size);
    if (method !== 0 && method !== 8) continue;
    parts.set(name, () => (method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES })));
  }
  return parts;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) =>
    code[0] === '#' ? String.fromCodePoint(code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1))) : (ENTITIES[code] ?? whole),
  );
const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const textOf = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decode(match[1]!)).join('');

function columnIndex(reference: string): number {
  let index = 0;
  for (const letter of reference.replace(/\d+$/, '').toUpperCase()) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

export type Cell = string | number;
export interface Sheet {
  name: string;
  /** Rows by index, each a sparse array of cells. */
  rows: Cell[][];
}

/** Every sheet of a workbook, as text and numbers. */
export function readWorkbook(buffer: Buffer): Sheet[] {
  const parts = unzip(buffer);
  const part = (name: string) => parts.get(name)?.().toString('utf8') ?? null;
  const workbook = part('xl/workbook.xml');
  if (!workbook) throw new Error('no workbook in the file');
  const relations = new Map<string, string>();
  for (const match of (part('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attribute(match[0], 'Id');
    const target = attribute(match[0], 'Target');
    if (id && target) relations.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const shared = [...(part('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => textOf(match[1]!));

  const sheets: Sheet[] = [];
  for (const match of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = decode(attribute(match[0], 'name') ?? '');
    const target = relations.get(attribute(match[0], 'r:id') ?? '');
    const xml = target ? part(target) : null;
    if (!xml) continue;
    const rows: Cell[][] = [];
    for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rowIndex = Number(attribute(row[1]!, 'r') ?? rows.length + 1) - 1;
      const cells: Cell[] = [];
      for (const cell of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const reference = attribute(cell[1]!, 'r');
        const type = attribute(cell[1]!, 't');
        const body = cell[2] ?? '';
        const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value: Cell | null = null;
        if (type === 's' && raw !== undefined) value = shared[Number(raw)] ?? null;
        else if (type === 'inlineStr') value = textOf(body);
        else if (type === 'str' && raw !== undefined) value = decode(raw);
        else if (raw !== undefined && raw.trim() !== '') value = Number.isFinite(Number(raw)) ? Number(raw) : decode(raw);
        if (value === null || reference === null) continue;
        cells[columnIndex(reference)] = value;
      }
      rows[rowIndex] = cells;
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

// ---------------------------------------------------------------------------
// The rail distance grid
// ---------------------------------------------------------------------------

/** "Central Station, Sydney" and "Central" are the same station. */
export function stationKey(name: string): string {
  return name
    .split(',')[0]!
    .toLowerCase()
    .replace(/\b(station|stn)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface DistanceGrid {
  sheet: string;
  stations: number;
  pairs: number;
  /** How the header row was laid out, by its labels; station names are left out. */
  header: string[];
}

export interface RailTable extends RailDistances {
  grid: DistanceGrid;
}

const cellText = (cell: Cell | undefined) => (cell === undefined ? '' : String(cell).trim());

/**
 * Finds a station-by-station grid in a sheet: a header row with TSN, then one
 * row per station. The names are in a "Station Name" column or, as in TfNSW's
 * 2026 workbook ("Rail Distances (over the track in Km)"), the column straight
 * after the TSN.
 */
function findGrid(sheet: Sheet): { header: number; tsn: number; name: number } | null {
  for (let r = 0; r < Math.min(sheet.rows.length, 20); r++) {
    const row = sheet.rows[r] ?? [];
    const tsn = row.findIndex((cell) => /^tsn$/i.test(cellText(cell)));
    if (tsn < 0) continue;
    const named = row.findIndex((cell) => /^(station|stop|wharf) name$/i.test(cellText(cell)));
    if (named >= 0) return { header: r, tsn, name: named };
    const next = sheet.rows[r + 1]?.[tsn + 1];
    if (typeof next === 'string' && /[a-z]/i.test(next)) return { header: r, tsn, name: tsn + 1 };
  }
  return null;
}

/** Prefers the newest track distance sheet: "2026 New Rail Track Distance" over an older "Rail". */
function sheetRank(name: string): number {
  const kind = /track/i.test(name) ? 2 : /rail|train/i.test(name) ? 1 : 0;
  const year = Math.max(0, ...(name.match(/\b20\d\d\b/g) ?? []).map(Number));
  return kind * 10_000 + year;
}

/** Reads the rail track distance grid from TfNSW's workbook. */
export function railTableFrom(sheets: Sheet[]): RailTable | null {
  const candidates = sheets
    .map((sheet) => ({ sheet, grid: findGrid(sheet) }))
    .filter((entry): entry is { sheet: Sheet; grid: NonNullable<ReturnType<typeof findGrid>> } => entry.grid !== null && !/ferry|wharf|light/i.test(entry.sheet.name));
  const chosen = [...candidates].sort((a, b) => sheetRank(b.sheet.name) - sheetRank(a.sheet.name))[0];
  if (!chosen) return null;
  const { sheet, grid } = chosen;
  const headerRow = sheet.rows[grid.header] ?? [];

  const tsnOf: string[] = [];
  const indexOfKey = new Map<string, number>();
  const keyOf: string[] = [];
  const indexOfTsn = new Map<string, number>();
  const rowOfStation: Cell[][] = [];
  for (let r = grid.header + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r];
    if (!row) continue;
    const name = cellText(row[grid.name]);
    const tsn = cellText(row[grid.tsn]).replace(/\.0+$/, '');
    if (!name || !/^\d+$/.test(tsn)) continue;
    const index = tsnOf.length;
    tsnOf.push(tsn);
    rowOfStation.push(row);
    indexOfTsn.set(tsn, index);
    keyOf.push(stationKey(name));
    if (!indexOfKey.has(stationKey(name))) indexOfKey.set(stationKey(name), index);
  }
  const n = tsnOf.length;
  if (n < 2) return null;

  // Columns after the name column are stations, by name.
  const columnStation: Array<number | undefined> = [];
  for (let c = grid.name + 1; c < headerRow.length; c++) {
    const label = cellText(headerRow[c]);
    if (label) columnStation[c] = indexOfKey.get(stationKey(label));
  }
  const grid2 = new Float32Array(n * n).fill(Number.NaN);
  let pairs = 0;
  rowOfStation.forEach((row, i) => {
    for (let c = grid.name + 1; c < row.length; c++) {
      const j = columnStation[c];
      const cell = row[c];
      const value = typeof cell === 'number' ? cell : cell === undefined ? Number.NaN : Number(cell.replace(/,/g, '').trim() || Number.NaN);
      if (j === undefined || j === i || !(value > 0) || value > 2000) continue;
      if (Number.isNaN(grid2[i * n + j]!)) pairs++;
      grid2[i * n + j] = value;
      grid2[j * n + i] = value;
    }
  });
  if (!pairs) return null;

  // A platform's number can be another station's number (the newer stations have 7 digits, like
  // platforms), so a number counts only when the station's name agrees, or there is no name.
  const agrees = (index: number, key: string | null) => key === null || keyOf[index] === key || keyOf[index]!.includes(key) || key.includes(keyOf[index]!);
  const find = (stop: FareStop): number | null => {
    const key = stop.name ? stationKey(stop.name) : null;
    for (const id of stop.ids) {
      const index = indexOfTsn.get(id);
      if (index !== undefined && agrees(index, key)) return index;
    }
    return key === null ? null : indexOfKey.get(key) ?? null;
  };
  const header = headerRow.slice(0, grid.name + 1).map((cell) => cellText(cell).slice(0, 30));
  return {
    grid: { sheet: sheet.name.slice(0, 40), stations: n, pairs, header },
    has: (stop) => find(stop) !== null,
    km(from, to) {
      const i = find(from);
      const j = find(to);
      if (i === null || j === null) return null;
      if (i === j) return 0;
      const value = grid2[i * n + j]!;
      return Number.isNaN(value) ? null : Math.round(value * 100) / 100;
    },
  };
}

// ---------------------------------------------------------------------------
// Downloading it
// ---------------------------------------------------------------------------

export type DistanceFailure = 'login_required' | 'http_error' | 'unreachable' | 'too_big' | 'bad_file' | 'no_rail_table';

/**
 * Where the spreadsheet is kept in the repository. TfNSW's Open Data Hub asks
 * for a login to download it, so a copy downloaded by hand (free account) is
 * read from here first; the server only downloads it when there's no copy.
 */
export const OPAL_DISTANCES_FILE = new URL('../data/opal-distance-tables.xlsx', import.meta.url);

export interface DistanceStatus {
  ok: boolean;
  /** 'file': the copy in the repository; 'download': TfNSW's Open Data Hub. */
  from: 'file' | 'download';
  failure: DistanceFailure | null;
  status: number | null;
  contentType: string | null;
  bytes: number | null;
  sheets: string[];
  grid: DistanceGrid | null;
  ms: number;
}

export interface OpalDistances {
  /** The table, or null while it isn't loaded. Asks for a reload in the background when it is due. */
  table(): RailDistances | null;
  /** Downloads and reads the table now. */
  load(): Promise<DistanceStatus>;
  last(): DistanceStatus | null;
}

export interface OpalDistanceOptions {
  fetch: typeof fetch;
  url: string;
  /** A copy of the spreadsheet to read instead of downloading; skipped when it isn't there. */
  file?: URL | string | null;
  now: () => number;
  userAgent: string;
  log: (event: Record<string, unknown>) => void;
  maxBytes?: number;
}

const REFRESH_MS = 7 * 86_400_000;
const RETRY_MS = 6 * 3_600_000;

export function createOpalDistances(options: OpalDistanceOptions): OpalDistances {
  const maxBytes = options.maxBytes ?? 12 * 1024 * 1024;
  let table: RailTable | null = null;
  let status: DistanceStatus | null = null;
  let loadedAt = 0;
  let triedAt = 0;
  let loading: Promise<DistanceStatus> | null = null;

  function read(buffer: Buffer, result: (fields: Partial<DistanceStatus>) => DistanceStatus, fields: Partial<DistanceStatus>): DistanceStatus {
    let sheets: Sheet[];
    try {
      sheets = readWorkbook(buffer);
    } catch {
      return result({ ...fields, failure: 'bad_file', bytes: buffer.length });
    }
    const names = sheets.map((sheet) => sheet.name.slice(0, 40)).slice(0, 20);
    const found = railTableFrom(sheets);
    if (!found) return result({ ...fields, failure: 'no_rail_table', bytes: buffer.length, sheets: names });
    table = found;
    return result({ ...fields, ok: true, bytes: buffer.length, sheets: names, grid: found.grid });
  }

  async function attempt(): Promise<DistanceStatus> {
    const started = options.now();
    const base = (from: DistanceStatus['from']) => (fields: Partial<DistanceStatus>): DistanceStatus => ({ ok: false, from, failure: null, status: null, contentType: null, bytes: null, sheets: [], grid: null, ms: options.now() - started, ...fields });
    if (options.file) {
      const copy = await readFile(options.file).catch(() => null);
      if (copy && copy.length <= maxBytes) return read(copy, base('file'), {});
    }
    const result = base('download');
    let response: Response;
    try {
      response = await options.fetch(options.url, {
        headers: { 'User-Agent': options.userAgent, Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream;q=0.9, */*;q=0.1' },
        redirect: 'follow',
        signal: AbortSignal.timeout(45_000),
      });
    } catch {
      return result({ failure: 'unreachable' });
    }
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().slice(0, 80) ?? null;
    if (response.status === 401 || response.status === 403 || /html/i.test(contentType ?? '') || /\/user\/login/.test(response.url)) {
      return result({ failure: 'login_required', status: response.status, contentType });
    }
    if (!response.ok) return result({ failure: 'http_error', status: response.status, contentType });
    const declared = Number(response.headers.get('content-length'));
    if (declared > maxBytes) return result({ failure: 'too_big', status: response.status, contentType, bytes: declared });
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) return result({ failure: 'too_big', status: response.status, contentType, bytes: buffer.length });
    return read(buffer, result, { status: response.status, contentType });
  }

  async function load(): Promise<DistanceStatus> {
    if (loading) return loading;
    triedAt = options.now();
    loading = attempt()
      .then((outcome) => {
        status = outcome;
        if (outcome.ok) loadedAt = options.now();
        // Field names, counts and status only.
        options.log({ event: 'opal-distances', ...outcome });
        return outcome;
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  }

  return {
    table() {
      const now = options.now();
      const due = table ? now - loadedAt > REFRESH_MS : now - triedAt > RETRY_MS;
      if (due && !loading) void load();
      return table;
    },
    load,
    last: () => status,
  };
}
