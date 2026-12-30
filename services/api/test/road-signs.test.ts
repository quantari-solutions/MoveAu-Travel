import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { createOfflineSigns, OFFLINE_KINDS, readDataFile, unpackCell } from '../src/offline-signs';
import { build, clusterLights, facing } from '../scripts/build-road-signs';
import { exitNumber } from '../src/sign-geometry';
import { cellOf, createRoadSigns, signKind, signOf, signsQuery } from '../src/road-signs';
import { createOfficialLights, csvFields, isTfnswHost, lightsFromCsv } from '../src/traffic-lights';

const elements = [
  { type: 'node', id: 1, lat: -33.87, lon: 151.21, tags: { highway: 'traffic_signals' } },
  { type: 'node', id: 2, lat: -33.871, lon: 151.211, tags: { highway: 'stop' } },
  { type: 'node', id: 3, lat: -33.872, lon: 151.212, tags: { highway: 'crossing', crossing: 'traffic_signals' } },
  { type: 'node', id: 4, lat: -33.873, lon: 151.213, tags: { highway: 'crossing', crossing: 'uncontrolled', crossing_ref: 'zebra' } },
  { type: 'way', id: 5, center: { lat: -33.874, lon: 151.214 }, tags: { highway: 'primary', junction: 'roundabout' } },
  { type: 'node', id: 6, lat: -33.875, lon: 151.215, tags: { railway: 'level_crossing' } },
];

describe('road signs from OpenStreetMap', () => {
  it('knows what each mapped thing is and leaves out what no driver needs', () => {
    expect(signKind({ highway: 'give_way' })).toBe('give_way');
    expect(signKind({ highway: 'crossing', crossing: 'unmarked' })).toBeNull();
    expect(signKind({ highway: 'crossing', crossing: 'traffic_signals' })).toBeNull();
    expect(signKind({ highway: 'crossing', crossing: 'zebra' })).toBe('crossing');
    expect(signKind({ traffic_calming: 'hump' })).toBe('bump');
    expect(signKind({ traffic_calming: 'chicane' })).toBeNull();
    expect(signKind({ highway: 'mini_roundabout' })).toBe('roundabout');
    expect(signOf(elements[4] as never)).toEqual({ id: 'w5', kind: 'roundabout', lng: 151.214, lat: -33.874, source: 'osm' });
  });

  it('cuts the map into 0.02° squares', () => {
    expect(cellOf(151.21, -33.87)).toEqual({ x: 7560, y: -1694 });
    expect(signsQuery(7560, -1694)).toContain('(-33.8800,151.2000,-33.8600,151.2200)');
  });

  it('asks Overpass once per square, falls back to the next server, and serves the endpoint', async () => {
    const calls: string[] = [];
    const fetcher = (async (url: string) => {
      calls.push(url);
      if (url.includes('busy')) return new Response('busy', { status: 429 });
      return new Response(JSON.stringify({ elements }), { status: 200 });
    }) as unknown as typeof fetch;
    const logs: Array<Record<string, unknown>> = [];
    const signs = createRoadSigns({ fetch: fetcher, url: 'https://busy.example/api, https://ok.example/api', now: () => 1_000, userAgent: 'test', log: (event) => logs.push(event) });
    const app = await buildServer({ config: loadConfig({ APP_ENV: 'development', DATA_MODE: 'live' }), store: new MemoryStore(), now: () => 1_000, assistantUnderstander: null, roadSigns: signs });
    const response = await app.inject({ method: 'GET', url: '/api/v1/road-signs?x=7560&y=-1694' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toContain('max-age=3600');
    const body = response.json() as { data: { signs: Array<{ kind: string }> }; meta: { notices: string[] } };
    expect(body.data.signs.map((sign) => sign.kind)).toEqual(['signals', 'stop', 'crossing', 'roundabout', 'rail']);
    expect(body.meta.notices.join(' ')).toContain('OpenStreetMap');
    await app.inject({ method: 'GET', url: '/api/v1/road-signs?x=7560&y=-1694' });
    expect(calls).toEqual(['https://busy.example/api', 'https://ok.example/api']);
    // Counts only: no square or position in the log.
    expect(JSON.stringify(logs)).not.toMatch(/7560|151\.2|-33\.8/);
    const outside = await app.inject({ method: 'GET', url: '/api/v1/road-signs?x=100&y=-1694' });
    expect(outside.statusCode).toBe(400);
    await app.close();

    const off = await buildServer({ config: loadConfig({ APP_ENV: 'development', DATA_MODE: 'live' }), store: new MemoryStore(), now: () => 1_000, assistantUnderstander: null, roadSigns: null });
    expect((await off.inject({ method: 'GET', url: '/api/v1/road-signs?x=7560&y=-1694' })).statusCode).toBe(503);
    await off.close();
  });
});

describe('official NSW traffic lights', () => {
  it('reads positions by column name and drops anything outside NSW', () => {
    const csv = '\uFEFFTSC,"Location, suburb",Latitude,Longitude\n101,"George St, Sydney",-33.8700,151.2070\n102,Bad,0,0\n103,Pitt St,-33.871,151.208\n';
    expect(csvFields('a,"b, c","d ""e"""')).toEqual(['a', 'b, c', 'd "e"']);
    expect(lightsFromCsv(csv)?.lights).toEqual([[151.207, -33.87], [151.208, -33.871]]);
    expect(lightsFromCsv('id,easting,northing\n1,334000,6250000\n')?.lights).toEqual([]);
  });

  it('puts the official lights in place of the mapped ones in NSW, and keeps them when OpenStreetMap is down', async () => {
    const catalogue = { result: { resources: [{ format: 'PDF', url: 'https://x.example/info.pdf' }, { format: 'CSV', url: 'https://files.example/lights.csv' }] } };
    let overpassUp = true;
    const fetcher = (async (url: string) => {
      if (url.includes('package_show')) return new Response(JSON.stringify(catalogue), { status: 200 });
      if (url.includes('lights.csv')) return new Response('id,lat,lon\n1,-33.865,151.205\n', { status: 200 });
      return overpassUp ? new Response(JSON.stringify({ elements }), { status: 200 }) : new Response('down', { status: 504 });
    }) as unknown as typeof fetch;
    const logs: Array<Record<string, unknown>> = [];
    const official = createOfficialLights({ fetch: fetcher, userAgent: 'test', log: (event) => logs.push(event) });
    expect(official.cell(7560, -1694)).toBeNull();
    expect(isTfnswHost('https://opendata.transport.nsw.gov.au/x.csv')).toBe(true);
    expect(isTfnswHost('https://transport.nsw.gov.au.evil.example/x')).toBe(false);
    expect(await official.load()).toBe(1);
    expect(logs.at(-1)).toMatchObject({ event: 'traffic-lights', ok: true, lights: 1 });
    // Outside NSW (Melbourne) there is no official list: OpenStreetMap's lights stay.
    expect(official.cell(7248, -1891)).toBeNull();
    const signs = createRoadSigns({ fetch: fetcher, url: 'https://ok.example/api', now: () => 1_000, userAgent: 'test', log: () => undefined, official });
    const sydney = await signs.cell(7560, -1694);
    expect(sydney?.filter((sign) => sign.kind === 'signals')).toEqual([{ id: 'tfnsw0', kind: 'signals', lng: 151.205, lat: -33.865, source: 'tfnsw' }]);
    expect(sydney?.some((sign) => sign.kind === 'stop' && sign.source === 'osm')).toBe(true);
    overpassUp = false;
    const fresh = createRoadSigns({ fetch: fetcher, url: 'https://ok.example/api', now: () => 1_000, userAgent: 'test', log: () => undefined, official });
    expect((await fresh.cell(7560, -1694))?.map((sign) => sign.source)).toEqual(['tfnsw']);
  });
});

describe('official lights download', () => {
  it('gives the Transport for NSW key to its own site only, and tries the next file when one is refused', async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const catalogue = { result: { resources: [{ format: 'CSV', url: 'https://mirror.example/lights.csv' }, { format: 'CSV', url: 'https://opendata.transport.nsw.gov.au/lights.csv' }] } };
    const fetcher = (async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, auth: init.headers.Authorization ?? null });
      if (url.includes('package_show')) return new Response(JSON.stringify(catalogue), { status: 200 });
      if (url.includes('mirror')) return new Response('no', { status: 403 });
      return init.headers.Authorization === 'apikey k' ? new Response('lat,lon\n-33.86,151.2\n', { status: 200 }) : new Response('no', { status: 403 });
    }) as unknown as typeof fetch;
    const official = createOfficialLights({ fetch: fetcher, userAgent: 'test', log: () => undefined, tfnswKey: 'k' });
    expect(await official.load()).toBe(1);
    expect(seen.map((item) => item.auth)).toEqual([null, null, 'apikey k']);
  });
});

describe('road signs built offline', () => {
  it('answers from the prepared file without asking Overpass, also when Overpass is down', async () => {
    const file = gzipSync(JSON.stringify({ version: 1, generatedAt: '2026-12-20T00:00:00Z', cellDegrees: 0.02, kinds: OFFLINE_KINDS, counts: { signals: 1, stop: 1 }, cells: { '7560,-1694': [0, 7000, 10000, 1, 10000, 5000] } }));
    let overpassCalls = 0;
    const fetcher = (async (url: string) => {
      if (url.includes('road-signs-au.json.gz')) return new Response(file, { status: 200 });
      overpassCalls += 1;
      return new Response('<html>rate limited</html>', { status: 200 });
    }) as unknown as typeof fetch;
    const logs: Array<Record<string, unknown>> = [];
    const offline = createOfflineSigns({ fetch: fetcher, userAgent: 'test', log: (event) => logs.push(event) });
    expect(offline.cell(7560, -1694)).toBeNull();
    expect(await offline.load()).toBe(true);
    expect(logs.at(-1)).toMatchObject({ event: 'road-signs-data', ok: true, cells: 1 });
    const signs = createRoadSigns({ fetch: fetcher, url: 'https://busy.example/api', now: () => 1_000, userAgent: 'test', log: () => undefined, offline });
    expect(await signs.cell(7560, -1694)).toEqual([
      { id: 'o7560_-1694_0', kind: 'signals', lng: 151.207, lat: -33.87, source: 'osm' },
      { id: 'o7560_-1694_1', kind: 'stop', lng: 151.21, lat: -33.875, source: 'osm' },
    ]);
    // A square with nothing mapped is an empty answer, not an error.
    expect(await signs.cell(7300, -1900)).toEqual([]);
    expect(overpassCalls).toBe(0);
    expect(readDataFile(Buffer.from('not gzip'))).toBeNull();
  });

  it('builds the file from an osmium OPL export: one site per junction, which way each sign faces, rings with their exits', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'signs-'));
    const input = join(dir, 'signs.opl');
    writeFileSync(input, readFileSync(join(__dirname, 'fixtures', 'road-signs.opl')));
    const { file, counts } = await build(input);
    expect(counts).toEqual({ crossing: 1, give_way: 1, stop: 1, roundabout: 2, signals: 1 });
    const data = readDataFile(file)!;
    expect(data.version).toBe(2);
    const cell = (x: number, y: number) => unpackCell(x, y, data.cells[`${x},${y}`]!, data.kinds, data.cellDegrees, 4, data.rings);
    const main = cell(7560, -1694);
    // The zebra crossing is across the east–west main road; the give way sign is at the end of the side street, for traffic heading north
    // to the main road; the stop sign is tagged for the backward direction of the main road, so west.
    expect(main.find((sign) => sign.kind === 'crossing')).toMatchObject({ lng: 151.201, lat: -33.87, axis: 90 });
    expect(main.find((sign) => sign.kind === 'give_way')).toMatchObject({ lng: 151.202, dir: 0 });
    expect(main.find((sign) => sign.kind === 'stop')).toMatchObject({ lng: 151.203, dir: 270 });
    // A ring: its centre, its radius, and the exits (east, south, west); the north arm is a one-way in only.
    expect(main.find((sign) => sign.kind === 'roundabout')).toMatchObject({ lng: 151.21, lat: -33.88, radius: 20, exits: [90, 180, 270] });
    // A mini roundabout: its exits are the roads leading away (north, the one-way east, south).
    expect(cell(7561, -1695)[0]).toMatchObject({ kind: 'roundabout', lng: 151.22, lat: -33.89, radius: 0, exits: [0, 90, 180] });
    // Two mapped lights at one junction are one, with nothing more known.
    expect(cell(7559, -1693)).toEqual([{ id: 'o7559_-1693_0', kind: 'signals', lng: 151.2, lat: -33.86, source: 'osm' }]);
    expect(clusterLights([[151.2, -33.87], [151.2003, -33.87], [151.21, -33.87]])).toHaveLength(2);
    // The server reads the new file, and still the old one.
    expect(unpackCell(7560, -1694, [1, 10000, 5000], OFFLINE_KINDS)).toEqual([{ id: 'o7560_-1694_0', kind: 'stop', lng: 151.21, lat: -33.875, source: 'osm' }]);
  });

  it('knows which way a sign faces from the road it stands on', () => {
    const coords = new Map<number, [number, number]>([
      [1, [151.2, -33.87]],
      [2, [151.201, -33.87]],
      [3, [151.202, -33.87]],
      [7, [151.201, -33.871]],
    ]);
    const main = { id: 100, tags: { highway: 'primary' }, nodes: [1, 2, 3] };
    const side = { id: 200, tags: { highway: 'residential' }, nodes: [7, 2] };
    const node = (id: number, tags: Record<string, string> = {}) => ({ id, lng: coords.get(id)![0], lat: coords.get(id)![1], tags });
    // At the end of the side street, meeting the main road: for traffic heading north up the side street.
    expect(facing(node(2), [main, side], coords, 'give_way')).toEqual({ dir: 0 });
    // In the middle of a two-way road: along it, both ways.
    expect(facing(node(2), [main], coords, 'stop')).toEqual({ axis: 90 });
    expect(facing(node(2, { direction: 'forward' }), [main], coords, 'stop')).toEqual({ dir: 90 });
    expect(facing(node(2), [{ ...main, tags: { highway: 'primary', oneway: '-1' } }], coords, 'stop')).toEqual({ dir: 270 });
    // A crossing is for both directions of the road it crosses, never of the footpath.
    expect(facing(node(2), [main, { id: 300, tags: { highway: 'footway' }, nodes: [7, 2] }], coords, 'crossing')).toEqual({ axis: 90 });
    // Two roads that do not line up, neither ending here: for everyone.
    expect(facing(node(2), [main, { ...side, nodes: [7, 2, 1] }], coords, 'stop')).toEqual({});
    expect(exitNumber(180, 90, [90, 180, 270])).toBe(2);
    expect(exitNumber(180, 270, [90, 180, 270])).toBe(1);
    expect(exitNumber(180, 0, [0, 90, 180])).toBe(1);
    // Leaving where no road leaves: not through the roundabout at all.
    expect(exitNumber(180, 30, [90, 180, 270])).toBeNull();
  });
});

describe('an Overpass answer that carries an error', () => {
  it('tries the next server, and never keeps the empty answer for the square', async () => {
    const calls: string[] = [];
    let secondUp = false;
    const fetcher = (async (url: string) => {
      calls.push(url);
      return Response.json(url.includes('second') && secondUp ? { elements } : { elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 26 seconds.' });
    }) as unknown as typeof fetch;
    const signs = createRoadSigns({ fetch: fetcher, url: 'https://first.example/api, https://second.example/api', now: () => 1_000, userAgent: 'test', log: () => undefined });
    expect(await signs.cell(7560, -1694)).toBeNull();
    expect(calls).toHaveLength(2);
    secondUp = true;
    expect(await signs.cell(7560, -1694)).toHaveLength(5);
    expect(calls).toHaveLength(4);
  });
});
