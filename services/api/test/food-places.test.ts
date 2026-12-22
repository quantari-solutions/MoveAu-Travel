import { describe, expect, it, vi } from 'vitest';
import { alongQuery, createFoodPlaces, cuisinesOf, dietsOf, nearQuery, openingHoursOf, overpassFailed, placeOf, thinPath, type OverpassElement } from '../src/food-places';

const NOW = Date.parse('2026-12-08T22:00:00.000Z');

describe('OpenStreetMap places to eat', () => {
  it('maps OSM cuisines and bakeries to MoveAU cuisines, keeping unknown ones out', () => {
    expect(cuisinesOf({ amenity: 'restaurant', cuisine: 'thai;vietnamese' })).toEqual(['thai', 'vietnamese']);
    expect(cuisinesOf({ amenity: 'restaurant', cuisine: 'Fish and Chips' })).toEqual(['seafood']);
    expect(cuisinesOf({ amenity: 'cafe' })).toEqual(['cafe']);
    expect(cuisinesOf({ amenity: 'cafe', cuisine: 'coffee_shop;sandwich' })).toEqual(['cafe']);
    expect(cuisinesOf({ shop: 'bakery', cuisine: 'bread' })).toEqual(['bakery']);
    expect(cuisinesOf({ amenity: 'restaurant', cuisine: 'ethiopian' })).toEqual([]);
  });

  it('reads diets as yes, no or unknown, never guessing', () => {
    expect(dietsOf({ 'diet:vegetarian': 'yes', 'diet:halal': 'no' })).toEqual({ vegetarian: true, halal: false });
    expect(dietsOf({ 'diet:vegan': 'only' })).toEqual({ vegan: true });
    expect(dietsOf({ cuisine: 'vegan' })).toEqual({ vegan: true, vegetarian: true });
    expect(dietsOf({})).toEqual({});
  });

  it('parses the simple opening_hours forms and leaves the rest unknown', () => {
    expect(openingHoursOf('Mo-Fr 07:00-17:00; Sa,Su 08:00-14:00')).toEqual([
      { days: [1, 2, 3, 4, 5], open: '07:00', close: '17:00' },
      { days: [6, 0], open: '08:00', close: '14:00' },
    ]);
    expect(openingHoursOf('24/7')).toEqual([{ days: [0, 1, 2, 3, 4, 5, 6], open: '00:00', close: '23:59' }]);
    expect(openingHoursOf('Mo-Su 11:30-15:00,17:00-22:00; Tu off')).toEqual([
      { days: [1, 3, 4, 5, 6, 0], open: '11:30', close: '15:00' },
      { days: [1, 3, 4, 5, 6, 0], open: '17:00', close: '22:00' },
    ]);
    expect(openingHoursOf('Fr-Sa 18:00-02:00')).toEqual([{ days: [5, 6], open: '18:00', close: '02:00' }]);
    expect(openingHoursOf('7:00-15:00')).toEqual([{ days: [0, 1, 2, 3, 4, 5, 6], open: '07:00', close: '15:00' }]);
    expect(openingHoursOf('Mo-Fr 09:00-17:00; PH off')).toEqual([{ days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' }]);
    expect(openingHoursOf('Dec 25 off; Mo-Fr 09:00-17:00')).toBeNull();
    expect(openingHoursOf('sunrise-sunset')).toBeNull();
    expect(openingHoursOf(undefined)).toBeNull();
  });

  it('builds a place from a node or a way with a centre, and skips unnamed ones', () => {
    const node: OverpassElement = { type: 'node', id: 1, lat: -33.7, lon: 150.88, tags: { amenity: 'restaurant', name: 'Spice Garden', cuisine: 'indian', 'diet:vegetarian': 'yes', opening_hours: 'Mo-Su 11:00-22:00', takeaway: 'yes' } };
    expect(placeOf(node, '2026-12-08T22:00:00.000Z')).toMatchObject({
      id: 'osm:node/1', providerId: 'openstreetmap', name: 'Spice Garden', location: { lng: 150.88, lat: -33.7 }, cuisines: ['indian'], diets: { vegetarian: true }, priceLevel: null, takeaway: true,
      openingHours: [{ days: [1, 2, 3, 4, 5, 6, 0], open: '11:00', close: '22:00' }], source: { providerId: 'openstreetmap', synthetic: false },
    });
    const way: OverpassElement = { type: 'way', id: 2, center: { lat: -33.71, lon: 150.89 }, tags: { amenity: 'fast_food', name: 'Burger Barn', cuisine: 'burger' } };
    expect(placeOf(way, 'x')).toMatchObject({ id: 'osm:way/2', cuisines: ['burgers'], takeaway: true, openingHours: null });
    expect(placeOf({ type: 'node', id: 3, lat: -33.7, lon: 150.88, tags: { amenity: 'cafe' } }, 'x')).toBeNull();
  });

  it('asks Overpass around a point or along a thinned path, and reuses the answer', async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const query = decodeURIComponent(String(init?.body)).slice(5);
      expect(query).toMatch(/^\[out:json\]/);
      return new Response(JSON.stringify({ elements: [{ type: 'node', id: 1, lat: -33.7, lon: 150.88, tags: { amenity: 'cafe', name: 'Corner Cafe' } }] }), { status: 200 });
    });
    const log = vi.fn();
    const places = createFoodPlaces({ fetch: fetch as unknown as typeof globalThis.fetch, url: 'https://overpass.example/api/interpreter', now: () => NOW, userAgent: 'test', log });
    const first = await places.near({ lng: 150.88, lat: -33.7 }, 900);
    expect(first).toHaveLength(1);
    expect(first![0]!.name).toBe('Corner Cafe');
    await places.near({ lng: 150.8801, lat: -33.7002 }, 900);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'food-places', ok: true, places: 1 }));
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Corner|150\.88/);
    const path = Array.from({ length: 300 }, (_, index) => ({ lng: 150.88 + index * 0.001, lat: -33.7 + index * 0.0005 }));
    expect(thinPath(path).length).toBe(60);
    expect(alongQuery(path, 500)).toMatch(/around:500,-33\.70000,150\.88000,/);
    await places.along(path, 500);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(nearQuery({ lng: 151.2, lat: -33.86 }, 900)).toContain('around:900,-33.86000,151.20000');
  });

  it('gives null, not an empty list, when Overpass fails or times out', async () => {
    const log = vi.fn();
    const failing = createFoodPlaces({ fetch: (async () => new Response('busy', { status: 429 })) as unknown as typeof globalThis.fetch, url: 'https://overpass.example/api/interpreter', now: () => NOW, userAgent: 'test', log });
    expect(await failing.near({ lng: 150.88, lat: -33.7 }, 900)).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'food-places', ok: false, status: 429 }));
    const throwing = createFoodPlaces({ fetch: (async () => { throw new DOMException('timeout', 'TimeoutError'); }) as unknown as typeof globalThis.fetch, url: 'https://overpass.example/api/interpreter', now: () => NOW, userAgent: 'test', log });
    expect(await throwing.near({ lng: 150.88, lat: -33.7 }, 900)).toBeNull();
  });
});

describe('when Overpass is down', () => {
  it('stands in with the last answer for a day, and says so in the log without a place', async () => {
    let now = NOW;
    let up = true;
    const fetch = vi.fn(async () => (up ? new Response(JSON.stringify({ elements: [{ type: 'node', id: 7, lat: -33.87, lon: 151.2, tags: { name: 'Corner Cafe', amenity: 'cafe' } }] }), { status: 200 }) : new Response('<html>Error : runtime error: open64</html>', { status: 200 })));
    const log = vi.fn();
    const places = createFoodPlaces({ fetch: fetch as unknown as typeof globalThis.fetch, url: 'https://overpass.example/api/interpreter', now: () => now, userAgent: 'test', log, cacheMs: 60_000 });
    expect(await places.near({ lng: 151.2, lat: -33.87 }, 900)).toHaveLength(1);
    up = false;
    now += 2 * 60 * 60_000;
    expect(await places.near({ lng: 151.2, lat: -33.87 }, 900)).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'food-places', ok: true, stale: true, ageMinutes: 120, places: 1 }));
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Corner|151\.2/);
    // A spot never answered for stays unknown, and after a day the old answer is not used either.
    expect(await places.near({ lng: 150.5, lat: -33.5 }, 900)).toBeNull();
    now += 25 * 60 * 60_000;
    expect(await places.near({ lng: 151.2, lat: -33.87 }, 900)).toBeNull();
  });
});

describe('several Overpass servers', () => {
  it('tries the next server when the first fails, and logs the failure without a place', async () => {
    const calls: string[] = [];
    const fetch = vi.fn(async (url: string | URL | Request) => {
      calls.push(String(url));
      if (String(url).includes('first')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      return new Response(JSON.stringify({ elements: [{ type: 'node', id: 7, lat: -33.87, lon: 151.2, tags: { name: 'Corner Cafe', amenity: 'cafe' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const log = vi.fn();
    const places = createFoodPlaces({ fetch: fetch as unknown as typeof globalThis.fetch, url: 'https://first.example/api, https://second.example/api', now: () => NOW, userAgent: 'test', log });
    const found = await places.near({ lng: 151.2, lat: -33.87 }, 300);
    expect(calls).toEqual(['https://first.example/api', 'https://second.example/api']);
    expect(found?.map((place) => place.name)).toEqual(['Corner Cafe']);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'food-places', server: 0, ok: false, failure: 'TypeError', code: 'ECONNRESET', next: true }));
    expect(JSON.stringify(log.mock.calls)).not.toContain('Corner Cafe');
  });
});

describe('an Overpass answer that carries an error', () => {
  const remark = 'runtime error: Query timed out in "query" at line 1 after 16 seconds.';

  it('tries the next server when the first answers 200 with a time-out remark', async () => {
    const fetch = vi.fn(async (url: string | URL | Request) =>
      Response.json(String(url).includes('first') ? { elements: [], remark } : { elements: [{ type: 'node', id: 7, lat: -33.87, lon: 151.2, tags: { name: 'Corner Cafe', amenity: 'cafe' } }] }));
    const log = vi.fn();
    const places = createFoodPlaces({ fetch: fetch as unknown as typeof globalThis.fetch, url: 'https://first.example/api, https://second.example/api', now: () => NOW, userAgent: 'test', log });
    expect((await places.near({ lng: 151.2, lat: -33.87 }, 300))?.map((place) => place.name)).toEqual(['Corner Cafe']);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ server: 0, ok: false, failure: 'remark', next: true }));
  });

  it('is null, never kept as "nothing here"; an empty answer without an error still counts', async () => {
    const answers: unknown[] = [{ elements: [], remark }, { elements: [] }];
    const fetch = vi.fn(async () => Response.json(answers.shift()));
    const places = createFoodPlaces({ fetch: fetch as unknown as typeof globalThis.fetch, url: 'https://only.example/api', now: () => NOW, userAgent: 'test', log: () => undefined });
    expect(await places.near({ lng: 151.2, lat: -33.87 }, 300)).toBeNull();
    expect(await places.near({ lng: 151.2, lat: -33.87 }, 300)).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('knows an error remark from a harmless one', () => {
    expect(overpassFailed({ remark })).toBe(true);
    expect(overpassFailed({ remark: 'runtime error: Query run out of memory using about 2048 MB of RAM.' })).toBe(true);
    expect(overpassFailed({ remark: 'Data is up to date.' })).toBe(false);
    expect(overpassFailed({ elements: [] })).toBe(false);
  });
});
