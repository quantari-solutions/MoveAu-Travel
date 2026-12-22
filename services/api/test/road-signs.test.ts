import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { createOfflineSigns, OFFLINE_KINDS, readDataFile, unpackCell } from '../src/offline-signs';
import { build, clusterLights } from '../scripts/build-road-signs';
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

  it('builds the file from an osmium export: one site per junction, ring centres, nothing unneeded', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'signs-'));
    const input = join(dir, 'signs.geojsonseq');
    const feature = (geometry: unknown, properties: Record<string, string>) => `\u001e${JSON.stringify({ type: 'Feature', geometry, properties })}\n`;
    writeFileSync(
      input,
      feature({ type: 'Point', coordinates: [151.207, -33.87] }, { highway: 'traffic_signals' }) +
        feature({ type: 'Point', coordinates: [151.2071, -33.8701] }, { highway: 'traffic_signals' }) +
        feature({ type: 'Point', coordinates: [151.211, -33.876] }, { highway: 'crossing', crossing: 'unmarked' }) +
        feature({ type: 'LineString', coordinates: [[151.22, -33.89], [151.2204, -33.89], [151.2204, -33.8904], [151.22, -33.8904], [151.22, -33.89]] }, { junction: 'roundabout', highway: 'primary' }),
    );
    const { file, counts } = await build(input);
    expect(counts).toEqual({ signals: 1, roundabout: 1 });
    const data = readDataFile(file)!;
    expect(unpackCell(7561, -1695, data.cells['7561,-1695']!, data.kinds)[0]).toMatchObject({ kind: 'roundabout', lng: 151.2202, lat: -33.8902 });
    expect(clusterLights([[151.2, -33.87], [151.2003, -33.87], [151.21, -33.87]])).toHaveLength(2);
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
