import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import type { FeedRefresh } from '@moveau/ingestion-worker';
import { buildServer } from '../src/index';

const NOW = Date.parse('2026-12-07T22:00:00.000Z');

describe('POST /api/v1/refresh', () => {
  const apps: Array<{ close: () => Promise<unknown> }> = [];
  afterAll(async () => Promise.all(apps.map((app) => app.close())));

  it('has the worker fetch every feed now and says what each did', async () => {
    const feeds: FeedRefresh[] = [
      { jobId: 'tfnsw-carpark:parking', capability: 'parking', status: 'updated', fetchedAt: new Date(NOW).toISOString() },
      { jobId: 'nsw-fuelcheck:fuel', capability: 'fuel', status: 'recent', fetchedAt: new Date(NOW - 300_000).toISOString() },
    ];
    let asked = 0;
    const app = await buildServer({ config: loadConfig({}), store: new MemoryStore({ now: () => NOW }), now: () => NOW, refreshFeeds: async () => (asked++, feeds) });
    apps.push(app);
    const response = await app.inject({ method: 'POST', url: '/api/v1/refresh' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json().data.feeds).toEqual(feeds);
    expect(asked).toBe(1);
  });

  it('answers with no feeds on a server that runs no worker, or whose worker fails', async () => {
    const none = await buildServer({ config: loadConfig({}), store: new MemoryStore({ now: () => NOW }), now: () => NOW });
    const failing = await buildServer({ config: loadConfig({}), store: new MemoryStore({ now: () => NOW }), now: () => NOW, refreshFeeds: async () => Promise.reject(new Error('down')) });
    apps.push(none, failing);
    for (const app of [none, failing]) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/refresh' });
      expect(response.statusCode).toBe(200);
      expect(response.json().data.feeds).toEqual([]);
    }
  });
});
