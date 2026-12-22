import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore, seedStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { ACCESSIBLE_ATTRIBUTION, ACCESSIBLE_NO_LIVE_COUNT, accessibleBaysAt, accessibleQuery, capacityOf, createAccessibleParking, spotOf, type AccessibleParking } from '../src/accessible-parking';
import type { OverpassElement } from '../src/food-places';

const NOW = Date.parse('2026-12-10T22:00:00.000Z');
const TALLAWONG = { lng: 150.906022, lat: -33.69163 };

const CAR_PARK: OverpassElement = { type: 'way', id: 1, center: { lat: -33.6918, lon: 150.9062 }, tags: { amenity: 'parking', name: 'Tallawong P1 Car Park', capacity: '1000', 'capacity:disabled': '12', fee: 'no' } };
const BAYS: OverpassElement = { type: 'node', id: 2, lat: -33.6925, lon: 150.908, tags: { amenity: 'parking_space', parking_space: 'disabled', capacity: '2' } };
const ONE_BAY: OverpassElement = { type: 'node', id: 3, lat: -33.70, lon: 150.91, tags: { amenity: 'parking_space', parking_space: 'disabled' } };
const NONE: OverpassElement = { type: 'way', id: 4, center: { lat: -33.69, lon: 150.905 }, tags: { amenity: 'parking', name: 'No accessible bays', 'capacity:disabled': 'no' } };
const UNCOUNTED: OverpassElement = { type: 'way', id: 5, center: { lat: -33.695, lon: 150.90 }, tags: { amenity: 'parking', parking: 'multi-storey', 'capacity:disabled': 'yes' } };
const FAR: OverpassElement = { type: 'way', id: 6, center: { lat: -33.80, lon: 151.0 }, tags: { amenity: 'parking', 'capacity:disabled': '4' } };

describe('accessible bays from OpenStreetMap', () => {
  it('reads capacity-style values as whole numbers and leaves yes/no unknown', () => {
    expect(capacityOf('12')).toBe(12);
    expect(capacityOf('3 bays')).toBe(3);
    expect(capacityOf('yes')).toBeNull();
    expect(capacityOf(undefined)).toBeNull();
  });

  it('turns car parks and marked bays into spots, dropping those without accessible bays', () => {
    const carPark = spotOf(CAR_PARK, TALLAWONG)!;
    expect(carPark).toMatchObject({ id: 'osm:way/1', name: 'Tallawong P1 Car Park', kind: 'car_park', bays: 12, totalSpaces: 1000, fee: false });
    expect(carPark.distanceMetres).toBeLessThan(60);
    expect(spotOf(BAYS, TALLAWONG)).toMatchObject({ kind: 'bays', bays: 2, name: '2 accessible bays', totalSpaces: null });
    expect(spotOf(ONE_BAY, TALLAWONG)).toMatchObject({ kind: 'bays', bays: 1, name: 'Accessible bay' });
    expect(spotOf(UNCOUNTED, TALLAWONG)).toMatchObject({ kind: 'car_park', bays: null, name: 'Multi-storey car park' });
    expect(spotOf(NONE, TALLAWONG)).toBeNull();
    expect(spotOf({ type: 'node', id: 9, tags: { amenity: 'parking_space', parking_space: 'disabled' } }, TALLAWONG)).toBeNull();
  });

  it('asks Overpass for both tagging forms around the point', () => {
    const query = accessibleQuery(TALLAWONG, 2000);
    expect(query).toContain('["amenity"="parking"]["capacity:disabled"](around:2000,-33.69163,150.90602)');
    expect(query).toContain('["parking_space"="disabled"]');
    expect(query).toContain('out center');
  });

  it('answers nearest first within the radius, caches the answer and falls back to the next server', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('busy', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ elements: [FAR, ONE_BAY, CAR_PARK, BAYS, NONE] }), { status: 200 }));
    const log = vi.fn();
    const lookup = createAccessibleParking({ fetch: fetch as unknown as typeof globalThis.fetch, url: 'https://a.example/api, https://b.example/api', now: () => NOW, userAgent: 'test', log });
    const spots = (await lookup.near(TALLAWONG, 2000))!;
    expect(spots.map((spot) => spot.id)).toEqual(['osm:way/1', 'osm:node/2', 'osm:node/3']);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]![0]).toBe('https://b.example/api');
    await lookup.near({ lng: TALLAWONG.lng + 0.001, lat: TALLAWONG.lat }, 2000);
    expect(fetch).toHaveBeenCalledTimes(2);
    // Logs carry counts only.
    for (const call of log.mock.calls) expect(JSON.stringify(call[0])).not.toMatch(/Tallawong|150\.9/);
  });

  it('treats an answer with a time-out remark as a failure: the next server is asked and nothing is kept', async () => {
    const failed = { elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 16 seconds.' };
    const answers: unknown[] = [failed, failed, failed, { elements: [CAR_PARK] }];
    const fetch = vi.fn(async () => Response.json(answers.shift()));
    const lookup = createAccessibleParking({ fetch: fetch as unknown as typeof globalThis.fetch, url: 'https://a.example/api, https://b.example/api', now: () => NOW, userAgent: 'test', log: () => undefined });
    expect(await lookup.near(TALLAWONG, 2000)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await lookup.near(TALLAWONG, 2000))!.map((spot) => spot.id)).toEqual(['osm:way/1']);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('returns null when every server fails, so the route can say OpenStreetMap did not answer', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const lookup = createAccessibleParking({ fetch: fetch as unknown as typeof globalThis.fetch, url: 'https://a.example/api', now: () => NOW, userAgent: 'test', log: () => undefined });
    expect(await lookup.near(TALLAWONG, 1000)).toBeNull();
  });

  it('finds the bays mapped at a known car park, telling apart "none mapped" from "not asked"', async () => {
    const lookup: AccessibleParking = { near: async () => [spotOf(CAR_PARK, TALLAWONG)!] };
    expect(await accessibleBaysAt(lookup, TALLAWONG)).toEqual({ asked: true, bays: 12, spotId: 'osm:way/1' });
    expect(await accessibleBaysAt({ near: async () => [spotOf(BAYS, TALLAWONG)!, spotOf(ONE_BAY, TALLAWONG)!] }, TALLAWONG)).toEqual({ asked: true, bays: 3, spotId: 'osm:node/2' });
    expect(await accessibleBaysAt({ near: async () => [] }, TALLAWONG)).toEqual({ asked: true, bays: null, spotId: null });
    expect(await accessibleBaysAt({ near: async () => null }, TALLAWONG)).toEqual({ asked: false, bays: null, spotId: null });
    expect(await accessibleBaysAt(null, TALLAWONG)).toEqual({ asked: false, bays: null, spotId: null });
  });
});

describe('GET /parking/accessible', () => {
  let app: FastifyInstance;
  let off: FastifyInstance;
  let answer: ReturnType<typeof spotOf>[] | null = [];
  beforeAll(async () => {
    const store = new MemoryStore({ now: () => NOW });
    await seedStore(store, NOW, { historyDays: 1 });
    const lookup: AccessibleParking = { near: async (center) => (answer ? answer.filter((spot): spot is NonNullable<typeof spot> => spot !== null).map((spot) => ({ ...spot, distanceMetres: Math.round(Math.hypot((spot.location.lng - center.lng) * 92_000, (spot.location.lat - center.lat) * 111_000) )})) : null) };
    app = await buildServer({ config: loadConfig({}), store, now: () => NOW, accessibleParking: lookup });
    off = await buildServer({ config: loadConfig({}), store, now: () => NOW });
  });
  afterAll(async () => {
    await app.close();
    await off.close();
  });

  it('lists the mapped bays with the OpenStreetMap credit and the no-live-count notice', async () => {
    answer = [spotOf(CAR_PARK, TALLAWONG), spotOf(BAYS, TALLAWONG)];
    const response = await app.inject({ method: 'GET', url: `/api/v1/parking/accessible?lng=${TALLAWONG.lng}&lat=${TALLAWONG.lat}&radius=2000` });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.map((spot: { id: string }) => spot.id)).toEqual(['osm:way/1', 'osm:node/2']);
    expect(body.data[0]).toMatchObject({ bays: 12, kind: 'car_park' });
    expect(body.data[0]).not.toHaveProperty('available');
    expect(body.meta.notices).toEqual(expect.arrayContaining([ACCESSIBLE_ATTRIBUTION, ACCESSIBLE_NO_LIVE_COUNT]));
    expect(body.meta.containsSyntheticData).toBe(false);
  });

  it('says plainly when nothing is mapped, and when OpenStreetMap did not answer', async () => {
    answer = [];
    const empty = await app.inject({ method: 'GET', url: `/api/v1/parking/accessible?lng=${TALLAWONG.lng}&lat=${TALLAWONG.lat}` });
    expect(empty.json().data).toEqual([]);
    expect(empty.json().meta.notices.join(' ')).toMatch(/No accessible bays are mapped/);
    answer = null;
    const down = await app.inject({ method: 'GET', url: `/api/v1/parking/accessible?lng=${TALLAWONG.lng}&lat=${TALLAWONG.lat}` });
    expect(down.statusCode).toBe(502);
    expect(down.json().error.code).toBe('UPSTREAM_UNREACHABLE');
  });

  it('is a clear 503 when switched off, and validates the radius', async () => {
    const response = await off.inject({ method: 'GET', url: `/api/v1/parking/accessible?lng=${TALLAWONG.lng}&lat=${TALLAWONG.lat}` });
    expect(response.statusCode).toBe(503);
    const bad = await app.inject({ method: 'GET', url: `/api/v1/parking/accessible?lng=${TALLAWONG.lng}&lat=${TALLAWONG.lat}&radius=50000` });
    expect(bad.statusCode).toBe(400);
  });

  it('adds the mapped accessible bays to a facility only when the data is real; demo car parks never ask', async () => {
    answer = [spotOf(CAR_PARK, TALLAWONG)];
    const response = await app.inject({ method: 'GET', url: '/api/v1/parking/facilities/demo-carpark:26' });
    expect(response.statusCode).toBe(200);
    // Demo facilities are synthetic: OpenStreetMap is not consulted, so nothing real is mixed into sample data.
    expect(response.json().data.accessible).toBeNull();
  });
});
