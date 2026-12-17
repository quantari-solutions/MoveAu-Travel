import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { logPath } from '../src/routes/share';

async function server() {
  let now = Date.parse('2026-12-12T08:00:00.000Z');
  const app = await buildServer({ config: loadConfig({ APP_ENV: 'development', DATA_MODE: 'live' }), store: new MemoryStore(), now: () => now, assistantUnderstander: null });
  return { app, later: (ms: number) => (now += ms) };
}

describe('live location sharing', () => {
  it('starts a share, takes positions from the sharing phone only, and shows the latest to anyone with the link', async () => {
    const { app, later } = await server();
    const started = await app.inject({ method: 'POST', url: '/api/v1/share', payload: { minutes: 60 } });
    expect(started.statusCode).toBe(200);
    const { id, token, endsAt } = started.json().data;
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(endsAt).toBe('2026-12-12T09:00:00.000Z');

    const before = await app.inject({ method: 'GET', url: `/api/v1/share/${id}` });
    expect(before.json().data).toMatchObject({ position: null, live: false });
    expect(before.headers['cache-control']).toBe('no-store');

    const stranger = await app.inject({ method: 'PUT', url: `/api/v1/share/${id}`, headers: { authorization: 'Bearer not-the-token' }, payload: { lng: 151, lat: -33 } });
    expect(stranger.statusCode).toBe(404);
    const noToken = await app.inject({ method: 'PUT', url: `/api/v1/share/${id}`, payload: { lng: 151, lat: -33 } });
    expect(noToken.statusCode).toBe(404);

    const sent = await app.inject({ method: 'PUT', url: `/api/v1/share/${id}`, headers: { authorization: `Bearer ${token}` }, payload: { lng: 150.9244, lat: -33.6913, accuracy: 8, heading: 90, speed: 12 } });
    expect(sent.statusCode).toBe(204);
    const seen = await app.inject({ method: 'GET', url: `/api/v1/share/${id}` });
    expect(seen.json().data).toMatchObject({ live: true, position: { lng: 150.9244, lat: -33.6913, accuracy: 8, heading: 90, speed: 12, at: '2026-12-12T08:00:00.000Z' } });

    // A phone that stopped sending reads as not live, with the time it was last seen.
    later(3 * 60_000);
    expect((await app.inject({ method: 'GET', url: `/api/v1/share/${id}` })).json().data.live).toBe(false);

    // When the time is up the share and its position are gone.
    later(60 * 60_000);
    expect((await app.inject({ method: 'GET', url: `/api/v1/share/${id}` })).statusCode).toBe(404);
    await app.close();
  });

  it('deletes the position at once when the traveller stops', async () => {
    const { app } = await server();
    const { id, token } = (await app.inject({ method: 'POST', url: '/api/v1/share', payload: { minutes: 15 } })).json().data;
    await app.inject({ method: 'PUT', url: `/api/v1/share/${id}`, headers: { authorization: `Bearer ${token}` }, payload: { lng: 151, lat: -33.8 } });
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/share/${id}`, headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/share/${id}`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/v1/share/${id}` })).statusCode).toBe(404);
    await app.close();
  });

  it('only offers set times and refuses odd positions and ids', async () => {
    const { app } = await server();
    expect((await app.inject({ method: 'POST', url: '/api/v1/share', payload: { minutes: 100000 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/share/short' })).statusCode).toBe(400);
    const { id, token } = (await app.inject({ method: 'POST', url: '/api/v1/share', payload: { minutes: 15 } })).json().data;
    expect((await app.inject({ method: 'PUT', url: `/api/v1/share/${id}`, headers: { authorization: `Bearer ${token}` }, payload: { lng: 999, lat: -33 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: `/api/v1/share/${id}`, headers: { authorization: `Bearer ${token}` }, payload: { lng: 151, lat: -33, name: 'x' } })).statusCode).toBe(400);
    await app.close();
  });

  it('lets the phone app send and stop a share across origins (the preflight allows PUT and DELETE)', async () => {
    const { app } = await server();
    for (const method of ['PUT', 'DELETE']) {
      const preflight = await app.inject({ method: 'OPTIONS', url: '/api/v1/share/abcdefghijklmnopqrstuv', headers: { origin: 'capacitor://localhost', 'access-control-request-method': method, 'access-control-request-headers': 'authorization,content-type' } });
      expect(preflight.statusCode).toBe(204);
      expect(String(preflight.headers['access-control-allow-methods'])).toContain(method);
      expect(preflight.headers['access-control-allow-origin']).toBe('capacitor://localhost');
    }
    await app.close();
  });

  it('never writes a share id to the log', () => {
    expect(logPath('/api/v1/share/AbCdEfGhIjKlMnOpQrStUv')).toBe('/api/v1/share/:id');
    expect(logPath('/api/v1/share')).toBe('/api/v1/share');
    expect(logPath('/api/v1/parking/nearby')).toBe('/api/v1/parking/nearby');
  });
});
