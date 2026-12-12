import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '@moveau/configuration';
import { createAdapters } from '@moveau/provider-adapters';
import { MemoryStore } from '../../../packages/database/src/memory-store';
import { seedStore, syncAllProviders } from '../../../packages/database/src/seed';
import { buildServer } from '../../../services/api/src/server';
import { IngestionWorker } from '../../../services/ingestion-worker/src/worker';
import { BrowserApi, startBrowserApi } from './browser-api';

const NOW = Date.parse('2026-12-07T22:00:00.000Z');
const now = () => NOW;
const notices = ['In memory.'];
let server: FastifyInstance;
let browser: BrowserApi;

beforeAll(async () => {
  const config = loadConfig({});
  const store = new MemoryStore({ now });
  await syncAllProviders(store);
  await seedStore(store, NOW, { historyDays: 14 });
  await new IngestionWorker({ store, config, now }).runAllOnce();
  // No upstream: the prototype has none either, so a place the bundled list does not know stays unknown on both sides.
  server = await buildServer({ config, store, storeNotices: notices, now, fetch: async () => { throw new Error('no network in tests'); } });
  browser = new BrowserApi({ config, store, adapters: createAdapters(), now, storeNotices: notices });
});
afterAll(() => server.close());

const TALLAWONG = 'lng=150.9065&lat=-33.6916';
const requests: Array<[string, string, unknown?]> = [
  ['GET', `/parking/nearby?${TALLAWONG}&radius=12000&categories=park_and_ride`],
  ['GET', '/parking/facilities/demo-carpark:27'],
  ['GET', '/parking/facilities/demo-carpark:27/history?hours=24'],
  ['GET', '/parking/facilities/demo-carpark:27/prediction?arriveAt=2026-12-08T20:30:00.000Z'],
  ['GET', '/traffic/incidents'],
  ['GET', '/traffic/flow'],
  ['GET', '/transport/vehicles'],
  ['GET', `/transport/stops?${TALLAWONG}&radius=20000`],
  ['GET', '/transport/alerts'],
  ['GET', `/fuel/stations?${TALLAWONG}&radius=50000&fuelType=E10`],
  ['GET', `/fuel/cheapest?${TALLAWONG}&radius=15000&fuelType=U91&litres=45&consumption=7.5`],
  ['POST', '/fuel/savings', { currentCentsPerLitre: 189.9, alternativeCentsPerLitre: 172.5, litres: 50, additionalDistanceKm: 6, consumptionLitresPer100Km: 8, additionalTollsCents: null }],
  ['GET', '/journeys/demo-commute?sortBy=cheapest'],
  ['GET', '/providers'],
  ['GET', '/providers/coverage'],
  ['GET', '/costs/register'],
  ['GET', '/costs/projections'],
  ['POST', '/assistant/query', { text: 'Where can I park at Tallawong at 8am tomorrow?' }],
  ['POST', '/assistant/query', { text: 'cheapest diesel near Castle Hill', defaults: { fuelType: 'U91', litres: 45, consumption: 7.5 } }],
  ['POST', '/assistant/query', { text: 'Fastest way to Martin Place by 9am' }],
  ['POST', '/assistant/query', { text: 'traffic near Glenhaven', near: { lng: 150.9065, lat: -33.6916 } }],
  ['POST', '/assistant/query', { text: 'parking at Bondi' }],
  ['POST', '/assistant/query', { text: 'From Castle Hill to Chatswood', food: { diets: ['vegetarian'], likes: ['thai'] } }],
  ['POST', '/assistant/query', { text: "I'm halal and love Lebanese" }],
  ['POST', '/trips/plan', { from: { name: 'Kellyville', location: { lng: 150.9353, lat: -33.7135 } }, to: { name: 'Parramatta', location: { lng: 151.0049, lat: -33.817 } } }],
  ['POST', '/trips/plan', { from: { location: { lng: 150.9244, lat: -33.6913 } }, to: { location: { lng: 151.2108, lat: -33.8679 } }, timeKind: 'arrive', at: '2026-12-08T09:00:00+11:00' }],
  // Errors must match too: out-of-range coordinates, unknown ids, bad bodies.
  ['GET', '/parking/nearby?lng=0&lat=0'],
  ['GET', '/parking/facilities/does-not-exist'],
  ['POST', '/fuel/savings', { litres: 'lots' }],
  ['POST', '/assistant/query', { text: '' }],
  ['POST', '/trips/plan', { from: { location: { lng: 150.9, lat: -33.7 } }, to: { location: { lng: 150.9, lat: -33.7 } } }],
];

describe('in-page API used by the prototype', () => {
  it.each(requests)('%s %s answers exactly as the Fastify server', async (method, path, body) => {
    const expected = await server.inject({ method: method as 'GET' | 'POST', url: `/api/v1${path}`, payload: body as object | undefined });
    const actual = await browser.handle(method, path, body === undefined ? undefined : JSON.stringify(body));
    expect(actual.status).toBe(expected.statusCode);
    expect(JSON.parse(actual.body)).toEqual(expected.json());
  });

  it('serves the cost projections CSV as text', async () => {
    const expected = await server.inject({ url: '/api/v1/costs/projections.csv' });
    const actual = await browser.handle('GET', '/costs/projections.csv');
    expect(actual.status).toBe(200);
    expect(actual.contentType).toMatch(/text\/csv/);
    expect(actual.body).toBe(expected.body);
  });

  it('refuses admin routes, which need the server', async () => {
    const result = await browser.handle('GET', '/admin/api-usage', undefined, { authorization: 'Bearer anything' });
    expect(result.status).toBe(503);
    expect(JSON.parse(result.body).error.code).toBe('ADMIN_DISABLED');
  });

  it('starts with demo data only, labelled as such', async () => {
    const { api, stop } = await startBrowserApi({ now, historyDays: 7 });
    const result = JSON.parse((await api.handle('GET', '/meta')).body);
    stop();
    expect(result.data.dataMode).toBe('demo');
    expect(result.meta.notices.join(' ')).toMatch(/Prototype/);
  });
});
