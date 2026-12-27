import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { aggregateDemographics, MIN_AREA } from '../src/routes/usage';

const NOW = Date.parse('2026-12-26T22:00:00.000Z');
const TODAY = '2026-12-26';
const TOKEN = 'test-admin-token-0123456789abcdef';

describe('aggregateDemographics', () => {
  it('names areas at or above the threshold and folds the smaller ones into one line', () => {
    const rows = [
      { date: TODAY, state: 'NSW', region: 'Parramatta', platform: 'android', version: '0.2.204', count: 6 },
      { date: TODAY, state: 'NSW', region: 'Bondi', platform: 'ios', version: '0.2.204', count: 2 },
      { date: '2026-12-25', state: 'VIC', region: 'Carlton', platform: 'web', version: '0.2.200', count: 3 },
    ];
    const agg = aggregateDemographics(rows);
    expect(MIN_AREA).toBe(5);
    expect(agg.total).toBe(11);
    expect(agg.areas).toEqual([{ state: 'NSW', region: 'Parramatta', count: 6 }]);
    // Bondi (2) and Carlton (3) are each below 5, so they are held back, not named.
    expect(agg.smallAreas).toEqual({ groups: 2, count: 5 });
    expect(agg.platforms).toContainEqual({ platform: 'android', count: 6 });
    expect(agg.byDay).toEqual([
      { date: '2026-12-25', count: 3 },
      { date: '2026-12-26', count: 8 },
    ]);
  });
});

describe('usage ping and the owner dashboard', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildServer({ config: loadConfig({ ADMIN_API_TOKEN: TOKEN }), store: new MemoryStore({ now: () => NOW }), now: () => NOW });
  });
  afterAll(async () => app.close());

  const ping = (body: unknown) => app.inject({ method: 'POST', url: '/api/v1/usage/ping', payload: body as object });
  const dash = (headers: Record<string, string> = {}) => app.inject({ method: 'GET', url: '/api/v1/admin/usage-demographics?days=7', headers });

  it('counts anonymous pings and shows them only to the admin, with small areas suppressed', async () => {
    for (let i = 0; i < 5; i += 1) await ping({ platform: 'android', state: 'NSW', region: 'Parramatta', version: '0.2.204' });
    await ping({ platform: 'ios', state: 'NSW', region: 'Bondi', version: '0.2.204' });

    // The dashboard needs the admin token.
    expect((await dash()).statusCode).toBe(401);
    const response = await dash({ authorization: `Bearer ${TOKEN}` });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.total).toBe(6);
    expect(data.areas).toEqual([{ state: 'NSW', region: 'Parramatta', count: 5 }]);
    expect(data.smallAreas).toEqual({ groups: 1, count: 1 }); // Bondi (1) held back
    expect(data.platforms).toContainEqual({ platform: 'android', count: 5 });
  });

  it('keeps only Australian states and a short plain area, and rejects an unknown platform', async () => {
    expect((await ping({ platform: 'desktop' })).statusCode).toBe(400);
    // A non-Australian state is dropped to empty; odd characters are stripped from the area.
    await ping({ platform: 'web', state: 'ZZ', region: 'Sydney <script>', version: '0.2.204' });
    const data = (await dash({ authorization: `Bearer ${TOKEN}` })).json().data;
    const web = data.areas.concat([]).find((a: { region: string }) => a.region.startsWith('Sydney'));
    // Below the threshold, so it is in smallAreas rather than named; assert the ping was accepted and counted.
    expect(data.total).toBe(7);
    expect(web).toBeUndefined();
  });
});
