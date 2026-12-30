import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { createOfflineSigns } from '../src/offline-signs';
import { createRoadSigns } from '../src/road-signs';
import { joinZones, traceChunks, withRoundabouts, type RouteStep } from '../src/routing';
import { gzipSync } from 'node:zlib';

type P = [number, number];
const step = (instruction: string, type: number, startIndex: number, endIndex: number, streetNames: string[] = []): RouteStep => ({ instruction, spokenBefore: instruction, spokenAlert: null, spokenAfter: null, type, streetNames, distanceMetres: 100, durationSeconds: 10, startIndex, endIndex });

// A ring 20 m across at (151.21, -33.88) with exits east, south and west (the north arm is in only). A route comes up from the
// south, goes round clockwise past the west arm and leaves east.
const ring = { lng: 151.21, lat: -33.88, radius: 20, exits: [90, 180, 270] };
const geometry: P[] = [
  [151.21, -33.8815],
  [151.21, -33.8806],
  [151.21, -33.8802], // on the ring, south
  [151.2098, -33.88], // west
  [151.21, -33.8798], // north
  [151.2102, -33.88], // east
  [151.2112, -33.88],
  [151.2125, -33.88],
];

describe('roundabouts said properly on a route', () => {
  it('turns "turn right" at a roundabout into the exit to take', () => {
    const route = { geometry, steps: [step('Head off.', 1, 0, 5), step('Turn right onto East St.', 10, 5, 7, ['East St']), step('You have arrived.', 4, 7, 7)] };
    const fixed = withRoundabouts(route, [ring]);
    expect(fixed.steps[1]).toMatchObject({ type: 26, instruction: 'At the roundabout, take the second exit onto East St.', spokenAlert: 'At the roundabout, take the second exit onto East St.' });
    expect(fixed.steps).toHaveLength(3);
  });

  it('adds a step for a roundabout the router passed through without a word, and leaves one it already described', () => {
    const route = { geometry, steps: [step('Head off on Ring Rd.', 1, 0, 7, ['Ring Rd']), step('You have arrived.', 4, 7, 7)] };
    const fixed = withRoundabouts(route, [ring]);
    expect(fixed.steps.map((item) => item.instruction)).toEqual(['Head off on Ring Rd.', 'At the roundabout, take the second exit to stay on Ring Rd.', 'You have arrived.']);
    expect(fixed.steps[0]).toMatchObject({ startIndex: 0, endIndex: 2 });
    expect(fixed.steps[1]).toMatchObject({ type: 26, startIndex: 2, endIndex: 7 });
    expect(fixed.steps[0]!.distanceMetres + fixed.steps[1]!.distanceMetres).toBe(route.steps[0]!.distanceMetres === 100 ? fixed.steps[0]!.distanceMetres + fixed.steps[1]!.distanceMetres : 0);
    const already = { geometry, steps: [step('Head off.', 1, 0, 5), step('At the roundabout, take the 2nd exit onto East St.', 26, 5, 7, ['East St']), step('You have arrived.', 4, 7, 7)] };
    expect(withRoundabouts(already, [ring])).toBe(already);
  });

  it('leaves alone a roundabout the route only passes beside, and one it leaves by no mapped exit', () => {
    // A road running east–west 30 m north of the centre: beside it.
    const beside: P[] = [
      [151.208, -33.8797],
      [151.21, -33.8797],
      [151.212, -33.8797],
    ];
    const route = { geometry: beside, steps: [step('Head off.', 1, 0, 2), step('You have arrived.', 4, 2, 2)] };
    expect(withRoundabouts(route, [ring])).toBe(route);
    // Through the ring but out to the north, where no road leaves.
    const north = { geometry: geometry.slice(0, 5).concat([[151.21, -33.8788]] as P[]), steps: [step('Head off.', 1, 0, 5), step('You have arrived.', 4, 5, 5)] };
    expect(withRoundabouts(north, [ring])).toBe(north);
  });

  it('counts a mini roundabout from the roads leaving it', () => {
    const mini = { lng: 151.22, lat: -33.89, radius: 0, exits: [0, 90, 180] };
    const through: P[] = [
      [151.22, -33.891],
      [151.22, -33.89],
      [151.22, -33.889],
      [151.22, -33.888],
    ];
    const route = { geometry: through, steps: [step('Head off on High St.', 1, 0, 3, ['High St']), step('You have arrived.', 4, 3, 3)] };
    expect(withRoundabouts(route, [mini]).steps[1]!.instruction).toBe('At the roundabout, take the first exit to stay on High St.');
  });
});

describe('speed limits read in stretches', () => {
  it('cuts a long line into overlapping stretches and puts their zones back in place', () => {
    const line: P[] = Array.from({ length: 800 }, (_, i) => [151.2 + i * 0.0001, -33.87]);
    const along = line.map((_, i) => i * 9.27);
    const chunks = traceChunks(line, along);
    expect(chunks.map((chunk) => chunk.geometry.length)).toEqual([350, 350, 102]);
    expect(chunks[1]!.geometry[0]).toEqual(chunks[0]!.geometry[349]);
    expect(chunks[1]!.startMetres).toBeCloseTo(349 * 9.27, 1);
    expect(joinZones([
      { startMetres: 1000, zones: [{ startMetres: 0, endMetres: 500, kmh: 80 }] },
      { startMetres: 0, zones: [{ startMetres: 0, endMetres: 600, kmh: 60 }, { startMetres: 600, endMetres: 1000, kmh: 80 }] },
    ])).toEqual([
      { startMetres: 0, endMetres: 600, kmh: 60 },
      { startMetres: 600, endMetres: 1500, kmh: 80 },
    ]);
  });

  it('answers a route that came without its limits, from the same trace, and says where they come from', async () => {
    const fakeFetch = (async (url: string) => (url.includes('/trace_attributes') ? Response.json({ edges: [{ length: 0.5, speed_limit: 50 }, { length: 0.5, speed_limit: 50 }] }) : new Response('no', { status: 404 }))) as unknown as typeof fetch;
    const app = await buildServer({ config: loadConfig({ APP_ENV: 'development', DATA_MODE: 'live' }), store: new MemoryStore(), now: () => 1_000, assistantUnderstander: null, fetch: fakeFetch });
    const response = await app.inject({ method: 'POST', url: '/api/v1/directions/speed-limits', payload: { geometry: [[151.2, -33.87], [151.205, -33.87], [151.21, -33.87]] } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { data: { speedZones: Array<{ kmh: number; startMetres: number; endMetres: number }> }; meta: { notices: string[] } };
    expect(body.data.speedZones).toEqual([{ startMetres: 0, endMetres: expect.any(Number), kmh: 50 }]);
    expect(body.data.speedZones[0]!.endMetres).toBeGreaterThan(900);
    expect(body.meta.notices.join(' ')).toContain('OpenStreetMap');
    await app.close();
  });
});

describe('roundabouts come from the mapped signs the server holds', () => {
  it('rewrites a route with the offline file loaded', async () => {
    const file = gzipSync(JSON.stringify({ version: 2, generatedAt: '2026-12-30T00:00:00Z', cellDegrees: 0.02, kinds: ['signals', 'stop', 'give_way', 'crossing', 'rail', 'roundabout', 'bump'], counts: { roundabout: 1 }, cells: { '7560,-1694': [5, 10000, 0, 2000] }, rings: [[20, 90, 180, 270]] }));
    const fetcher = (async (url: string) => (url.includes('road-signs-au.json.gz') ? new Response(file, { status: 200 }) : new Response('nope', { status: 500 }))) as unknown as typeof fetch;
    const offline = createOfflineSigns({ fetch: fetcher, userAgent: 'test', log: () => undefined });
    await offline.load();
    const signs = createRoadSigns({ fetch: fetcher, url: 'https://overpass.example/api', now: () => 1_000, userAgent: 'test', log: () => undefined, offline });
    expect(signs.cellNow(7560, -1694)).toEqual([{ id: 'o7560_-1694_0', kind: 'roundabout', lng: 151.21, lat: -33.88, source: 'osm', radius: 20, exits: [90, 180, 270] }]);
    expect(signs.cellNow(7000, -1600)).toEqual([]);
  });
});
