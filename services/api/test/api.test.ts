import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore, seedStore, syncAllProviders } from '@moveau/database';
import { demoParking } from '@moveau/provider-adapters';
import { buildServer, DEMO_NOTICE } from '../src/index';

const NOW = Date.parse('2026-12-07T22:00:00.000Z'); // Tuesday 9 am in Sydney
const TOKEN = 'test-admin-token-0123456789abcdef';
const TALLAWONG = 'lng=150.906022&lat=-33.69163';

let app: FastifyInstance;
let store: MemoryStore;

beforeAll(async () => {
  store = new MemoryStore({ now: () => NOW });
  await seedStore(store, NOW, { historyDays: 28 });
  app = await buildServer({ config: loadConfig({ ADMIN_API_TOKEN: TOKEN }), store, storeNotices: ['In memory.'], now: () => NOW });
});
afterAll(async () => app.close());

const get = async (url: string, headers: Record<string, string> = {}) => {
  const response = await app.inject({ method: 'GET', url, headers });
  return { status: response.statusCode, body: response.headers['content-type']?.includes('json') ? response.json() : response.body, headers: response.headers };
};
const post = async (url: string, payload: unknown) => {
  const response = await app.inject({ method: 'POST', url, payload: payload as object });
  return { status: response.statusCode, body: response.json() };
};

describe('envelope and labelling', () => {
  it('labels demo data in every response that carries it', async () => {
    const { status, body } = await get(`/api/v1/parking/nearby?${TALLAWONG}&radius=2500`);
    expect(status).toBe(200);
    expect(body.meta).toMatchObject({ mode: 'demo', containsSyntheticData: true });
    expect(body.meta.notices).toContain(DEMO_NOTICE);
    expect(body.meta.notices).toContain('In memory.');
  });

  it('does not add the demo notice to data that is not synthetic', async () => {
    const { body } = await get('/api/v1/costs/register');
    expect(body.meta.containsSyntheticData).toBe(false);
    expect(body.meta.notices).not.toContain(DEMO_NOTICE);
  });

  it('reports mode "mixed" when synthetic data appears in a live deployment', async () => {
    const live = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store, now: () => NOW });
    const response = await live.inject({ method: 'GET', url: `/api/v1/parking/nearby?${TALLAWONG}` });
    expect(response.json().meta.mode).toBe('mixed');
    await live.close();
  });

  it('sets security headers and serves OpenAPI', async () => {
    const { headers, body } = await get('/api/v1/openapi.json');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(body.openapi).toBe('3.1.0');
    expect(Object.keys(body.paths)).toEqual(expect.arrayContaining(['/api/v1/parking/nearby', '/api/v1/fuel/savings', '/api/v1/admin/budget']));
  });
});

describe('parking', () => {
  it('returns nearest first with indicator, walking time and "~" for estimated counts', async () => {
    const { body } = await get(`/api/v1/parking/nearby?${TALLAWONG}&radius=2500`);
    expect(body.data.map((item: { facility: { id: string } }) => item.facility.id)).toEqual(['demo-carpark:26', 'demo-carpark:27', 'demo-carpark:28']);
    const first = body.data[0];
    expect(first.walkingMinutes).toBe(0);
    expect(first.indicator.label).toMatch(/^P (~\d+|FULL)$/);
    expect(first.facility.prices.hourlyCents).toBeNull();
  });

  it('shows unknown availability as "P ?", never as zero', async () => {
    const { body } = await get('/api/v1/parking/facilities/demo-norwest-street');
    expect(body.data.occupancy.available).toBeNull();
    expect(body.data.indicator.label).toBe('P ?');
  });

  it('marks a reading STALE at read time when the worker has stopped updating it', async () => {
    const later = await buildServer({ config: loadConfig({}), store, now: () => NOW + 3 * 3_600_000 });
    const response = await later.inject({ method: 'GET', url: '/api/v1/parking/facilities/demo-carpark:27' });
    expect(response.json().data.occupancy.state).toBe('STALE');
    expect(response.json().data.indicator.label).toBe('P ?');
    await later.close();
  });

  it('predicts from history and says it is an estimate', async () => {
    const { body } = await get(`/api/v1/parking/facilities/demo-carpark:27/prediction?arriveAt=${new Date(NOW + 7 * 86_400_000 - 600_000).toISOString()}`);
    expect(body.data.prediction.status).toBe('OK');
    expect(body.data.prediction.modelVersion).toBe('slot-quantile-v1');
    expect(body.meta.notices.join(' ')).toMatch(/not live availability/);
  });

  it('refuses to predict without enough history', async () => {
    const empty = new MemoryStore({ now: () => NOW });
    await syncAllProviders(empty);
    const snapshot = demoParking(NOW);
    await empty.saveParking(snapshot.facilities, snapshot.occupancy);
    const server = await buildServer({ config: loadConfig({}), store: empty, now: () => NOW });
    const response = await server.inject({ method: 'GET', url: `/api/v1/parking/facilities/demo-carpark:27/prediction?arriveAt=${new Date(NOW + 3_600_000).toISOString()}` });
    expect(response.json().data.prediction).toMatchObject({ status: 'INSUFFICIENT_DATA', message: 'Insufficient data for prediction' });
    await server.close();
  });

  it('validates coordinates, radius, categories and ids', async () => {
    expect((await get('/api/v1/parking/nearby?lng=-0.12&lat=51.5')).status).toBe(400); // London
    expect((await get(`/api/v1/parking/nearby?${TALLAWONG}&radius=999999`)).status).toBe(400);
    expect((await get(`/api/v1/parking/nearby?${TALLAWONG}&categories=helipad`)).body.error.code).toBe('BAD_CATEGORY');
    expect((await get('/api/v1/parking/facilities/nope')).status).toBe(404);
    expect((await get(`/api/v1/parking/facilities/demo-carpark:27/prediction?arriveAt=${new Date(NOW + 30 * 86_400_000).toISOString()}`)).status).toBe(400);
  });
});

describe('fuel', () => {
  it('lists current prices per fuel type with state', async () => {
    const { body } = await get('/api/v1/fuel/stations?lng=150.9541&lat=-33.7066&radius=1000');
    expect(body.data[0].station.name).toBe('Demo Fuel Kellyville');
    const u91 = body.data[0].prices.find((p: { fuelType: string }) => p.fuelType === 'U91');
    expect(u91.current.centsPerLitre).toBeGreaterThan(100);
    expect(u91.current.state).toBe('REPORTED');
  });

  it('ranks the cheapest stations including the detour fuel', async () => {
    const { body } = await get('/api/v1/fuel/cheapest?lng=150.9541&lat=-33.7066&radius=15000&fuelType=U91&litres=50');
    const stations = body.data.stations;
    expect(stations.length).toBeGreaterThan(3);
    for (let i = 1; i < stations.length; i++) expect(stations[i].effectiveCostCents).toBeGreaterThanOrEqual(stations[i - 1].effectiveCostCents);
    expect(body.meta.notices.join(' ')).toMatch(/straight-line distance x 1.3/);
  });

  it('finds the cheapest in the whole radius, not the cheapest of the nearest few', async () => {
    const query = '/api/v1/fuel/cheapest?lng=150.9541&lat=-33.7066&radius=15000&fuelType=U91&litres=50';
    const all = (await get(`${query}&limit=200`)).body.data.stations;
    const nearest = (await get('/api/v1/fuel/stations?lng=150.9541&lat=-33.7066&radius=15000&fuelType=U91&limit=1')).body.data[0].station.id;
    // The sample data must make the point: the best station is not simply the nearest one.
    expect(all[0].stationId).not.toBe(nearest);
    const one = (await get(`${query}&limit=1`)).body.data.stations;
    expect(one).toHaveLength(1);
    expect(one[0].stationId).toBe(all[0].stationId);
    const three = (await get(`${query}&limit=3`)).body.data.stations;
    expect(three.map((station: { stationId: string }) => station.stationId)).toEqual(all.slice(0, 3).map((station: { stationId: string }) => station.stationId));
  });

  it('calculates savings, and an unknown toll makes the net unknown', async () => {
    const input = { currentCentsPerLitre: 189.9, alternativeCentsPerLitre: 169.9, litres: 60, additionalDistanceKm: 8, consumptionLitresPer100Km: 8.5 };
    const known = await post('/api/v1/fuel/savings', { ...input, additionalTollsCents: 0 });
    expect(known.body.data).toMatchObject({ grossSavingsCents: 1200, netSavingsCents: 1084, worthwhile: true });
    const unknown = await post('/api/v1/fuel/savings', { ...input, additionalTollsCents: null });
    expect(unknown.body.data.netSavingsCents).toBeNull();
    expect((await post('/api/v1/fuel/savings', { ...input, litres: -5 })).status).toBe(400);
    expect((await post('/api/v1/fuel/savings', { ...input, extra: 1 })).status).toBe(400);
  });
});

describe('traffic and transport', () => {
  it('returns active incidents without invented clearance times', async () => {
    const { body } = await get('/api/v1/traffic/incidents');
    expect(body.data).toHaveLength(3);
    expect(body.data.every((incident: { expectedClearanceAt: string | null }) => incident.expectedClearanceAt === null)).toBe(true);
    expect((await get('/api/v1/traffic/closures')).body.data).toHaveLength(1);
  });

  it('returns flow with a legend that has a symbol per level', async () => {
    const { body } = await get('/api/v1/traffic/flow');
    expect(body.data.segments).toHaveLength(5);
    expect(new Set(Object.values(body.data.legend).map((style) => (style as { symbol: string }).symbol)).size).toBe(6);
  });

  it('rejects oversized and inverted map boxes', async () => {
    expect((await get('/api/v1/traffic/incidents?bbox=140,-40,150,-30')).body.error.code).toBe('BBOX_TOO_LARGE');
    expect((await get('/api/v1/traffic/incidents?bbox=151,-33,150,-34')).body.error.code).toBe('BAD_BBOX');
    expect((await get('/api/v1/traffic/incidents?bbox=150.9,-33.8,151.1,-33.6')).status).toBe(200);
  });

  it('serves demo stops, departures and vehicles', async () => {
    const stops = await get(`/api/v1/transport/stops?${TALLAWONG}&radius=500`);
    expect(stops.body.data[0].name).toBe('Tallawong Station');
    const departures = await get(`/api/v1/transport/stops/${encodeURIComponent(stops.body.data[0].id)}/departures`);
    expect(departures.body.data.length).toBe(6);
    expect((await get('/api/v1/transport/vehicles')).body.data.length).toBeGreaterThan(0);
  });

  it('filters live vehicles by mode, nearest first, and says when the list was cut', async () => {
    const store = new MemoryStore();
    const at = (lng: number, lat: number, mode: 'bus' | 'ferry' | 'train', id: string) => ({
      vehicleId: id, tripId: null, routeId: null, mode, operator: mode === 'ferry' ? 'Sydney Ferries' : null, label: null, location: { lng, lat }, bearing: null, speedMetresPerSecond: null,
      occupancy: null, positionSource: 'GPS' as const, state: 'LIVE' as const,
      source: { providerId: 'tfnsw-vehicle-positions-sydney', providerName: 'TfNSW live positions: buses, ferries and light rail', synthetic: false, observedAt: null, ingestedAt: new Date(NOW).toISOString() },
    });
    await store.saveVehicles('tfnsw-vehicle-positions-sydney', [at(151.3, -33.9, 'bus', 'far'), at(151.21, -33.86, 'bus', 'near'), at(151.2, -33.85, 'ferry', 'boat'), at(151.0, -33.8, 'train', 'rail')]);
    const live = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store, now: () => NOW });
    const bbox = '151.0,-34.0,151.4,-33.7';
    const buses = (await live.inject({ method: 'GET', url: `/api/v1/transport/vehicles?bbox=${bbox}&modes=bus` })).json();
    expect(buses.data.map((vehicle: { vehicleId: string }) => vehicle.vehicleId)).toEqual(['near', 'far']);
    const ferries = (await live.inject({ method: 'GET', url: `/api/v1/transport/vehicles?bbox=${bbox}&modes=ferry,train` })).json();
    expect(ferries.data.map((vehicle: { vehicleId: string; operator: string | null }) => [vehicle.vehicleId, vehicle.operator])).toEqual([['boat', 'Sydney Ferries'], ['rail', null]]);
    const cut = (await live.inject({ method: 'GET', url: `/api/v1/transport/vehicles?bbox=${bbox}&limit=2` })).json();
    expect(cut.data).toHaveLength(2);
    expect(cut.meta.notices.join(' ')).toMatch(/nearest 2 services. Zoom in/);
    expect((await live.inject({ method: 'GET', url: '/api/v1/transport/vehicles?modes=rocket' })).statusCode).toBe(400);
    await live.close();
  });

  it('marks a vehicle position STALE at read time when the worker has stopped updating it', async () => {
    const store = new MemoryStore();
    const seen = (id: string, state: 'LIVE' | 'ESTIMATED', minutesAgo: number) => ({
      vehicleId: id, tripId: null, routeId: null, mode: 'bus' as const, operator: null, label: null, location: { lng: 151.2, lat: -33.86 }, bearing: null, speedMetresPerSecond: null,
      occupancy: null, positionSource: 'GPS' as const, state,
      source: { providerId: 'tfnsw-vehicle-positions-sydney', providerName: 'TfNSW', synthetic: false, observedAt: new Date(NOW - minutesAgo * 60_000).toISOString(), ingestedAt: new Date(NOW - minutesAgo * 60_000).toISOString() },
    });
    await store.saveVehicles('tfnsw-vehicle-positions-sydney', [seen('now', 'LIVE', 1), seen('hours', 'LIVE', 180), seen('minutes', 'LIVE', 6), seen('feed-time', 'ESTIMATED', 180), seen('feed-now', 'ESTIMATED', 1)]);
    const live = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store, now: () => NOW });
    const { data } = (await live.inject({ method: 'GET', url: '/api/v1/transport/vehicles' })).json();
    expect(Object.fromEntries(data.map((vehicle: { vehicleId: string; state: string }) => [vehicle.vehicleId, vehicle.state]))).toEqual({ now: 'LIVE', hours: 'STALE', minutes: 'STALE', 'feed-time': 'STALE', 'feed-now': 'ESTIMATED' });
    await live.close();
  });

  it('says stops are not connected in live mode instead of inventing them', async () => {
    const live = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store: new MemoryStore(), now: () => NOW });
    const response = await live.inject({ method: 'GET', url: `/api/v1/transport/stops?${TALLAWONG}` });
    expect(response.json().data).toEqual([]);
    expect(response.json().meta.notices.join(' ')).toMatch(/not connected yet/);
    await live.close();
  });
});

describe('journeys', () => {
  it('compares the four demo commute options with commute totals', async () => {
    const { body } = await get('/api/v1/journeys/demo-commute');
    expect(body.data.journeys.map((j: { id: string }) => j.id).sort()).toEqual(['A', 'B', 'C', 'D']);
    const optionC = body.data.journeys.find((j: { id: string }) => j.id === 'C');
    expect(optionC.cost.totalCents).toBeNull(); // fare unknown
    expect(optionC.commute.annualCents).toBeNull();
    expect(optionC.labels).not.toContain('cheapest');
    const optionA = body.data.journeys.find((j: { id: string }) => j.id === 'A');
    // Parking is charged once: daily = outbound (with parking) + return (without).
    expect(optionA.commute.dailyCents).toBe(optionA.cost.totalCents * 2 - 3200);
    expect(body.data.notes.join(' ')).toMatch(/No reliability history/);
  });

  it('builds a cost breakdown and rejects inconsistent items', async () => {
    const fare = { kind: 'fare', label: 'Opal', amountCents: 520, certainty: 'ESTIMATED', optional: false, explanation: 'Peak' };
    const ok = await post('/api/v1/journeys/cost', { items: [fare] });
    expect(ok.body.data.commute).toMatchObject({ dailyCents: 1040, weeklyCents: 5200, annualCents: 228_800 });
    const bad = await post('/api/v1/journeys/cost', { items: [{ ...fare, amountCents: null }] });
    expect(bad.status).toBe(400);
  });
});

describe('providers, costs and admin', () => {
  it('lists providers without exposing credential names or values', async () => {
    const { body } = await get('/api/v1/providers');
    const carpark = body.data.find((p: { id: string }) => p.id === 'tfnsw-carpark');
    expect(carpark.status).toBe('DISABLED');
    expect(carpark.credentialEnvVars).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it('never reports coverage as LIVE without a successful live fetch', async () => {
    const { body } = await get('/api/v1/providers/coverage');
    const statuses = Object.values(body.data).flatMap((row) => Object.values(row as Record<string, { status: string }>).map((cell) => cell.status));
    expect(statuses).not.toContain('LIVE');
    expect(body.data.NSW.parking.status).toBe('DEMO');
  });

  it('serves projections as JSON and CSV', async () => {
    expect((await get('/api/v1/costs/projections')).body.data).toHaveLength(18);
    const csv = await get('/api/v1/costs/projections.csv');
    expect(csv.headers['content-type']).toContain('text/csv');
  });

  it('protects admin endpoints with the bearer token', async () => {
    expect((await get('/api/v1/admin/budget')).status).toBe(401);
    expect((await get('/api/v1/admin/budget', { authorization: 'Bearer wrong' })).status).toBe(401);
    const budget = await get('/api/v1/admin/budget', { authorization: `Bearer ${TOKEN}` });
    expect(budget.status).toBe(200);
    expect(budget.headers['cache-control']).toBe('no-store');
    expect(budget.body.data.level).toBe('NO_BUDGET');
    const providers = await get('/api/v1/admin/providers', { authorization: `Bearer ${TOKEN}` });
    expect(providers.body.data.find((p: { id: string }) => p.id === 'tfnsw-carpark').credentials).toEqual({ TFNSW_API_KEY: false });
  });

  it('disables admin endpoints when no token is configured', async () => {
    const open = await buildServer({ config: loadConfig({}), store, now: () => NOW });
    const response = await open.inject({ method: 'GET', url: '/api/v1/admin/budget' });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('ADMIN_DISABLED');
    await open.close();
  });

  it('sets hardened security headers on every response', async () => {
    const { headers } = await get('/api/v1/meta');
    expect(headers['strict-transport-security']).toContain('max-age=');
    expect(headers['content-security-policy']).toContain("worker-src 'self' blob:");
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['permissions-policy']).toContain('geolocation=(self)');
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['x-content-type-options']).toBe('nosniff');
  });

  it('returns JSON errors for unknown routes', async () => {
    const { status, body } = await get('/api/v1/nothing-here');
    expect(status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
  });
});

describe('a database that is busy', () => {
  it('is told apart from a real fault', async () => {
    const { isDatabaseBusy } = await import('../src/server');
    expect(isDatabaseBusy(new Error('timeout exceeded when trying to connect'))).toBe(true);
    expect(isDatabaseBusy(Object.assign(new Error('lost'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isDatabaseBusy(new Error('insert or update on table "api_usage" violates foreign key constraint'))).toBe(false);
    expect(isDatabaseBusy(new TypeError('x is not a function'))).toBe(false);
  });
});
