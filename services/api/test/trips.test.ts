import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore, seedStore } from '@moveau/database';
import type { Cuisine, FoodPlace } from '@moveau/shared-types';
import { FOOD_PLACES_GAP } from '../src/food-places';
import { FOOD_GAP, NETWORK_GAP } from '../src/routes/trips';
import { buildServer } from '../src/index';

const NOW = Date.parse('2026-12-07T22:00:00.000Z'); // Tuesday 9 am in Sydney
const ROUSE_HILL = { name: 'Rouse Hill', location: { lng: 150.9244, lat: -33.6913 } };
const MARTIN_PLACE = { name: 'Martin Place', location: { lng: 151.2108, lat: -33.8679 } };
const CASTLE_HILL = { name: 'Castle Hill', location: { lng: 151.004, lat: -33.7297 } };
const CHATSWOOD = { name: 'Chatswood', location: { lng: 151.1806, lat: -33.7969 } };

let app: FastifyInstance;
beforeAll(async () => {
  const store = new MemoryStore({ now: () => NOW });
  await seedStore(store, NOW, { historyDays: 1 });
  app = await buildServer({ config: loadConfig({}), store, now: () => NOW, assistantUnderstander: null });
});
afterAll(async () => app.close());

const plan = async (server: FastifyInstance, payload: object) => {
  const response = await server.inject({ method: 'POST', url: '/api/v1/trips/plan', payload });
  return { status: response.statusCode, body: response.json() };
};

describe('trip briefing', () => {
  it('briefs every mode with times, costs, delays, fuel, food and parking', async () => {
    const { status, body } = await plan(app, { from: CASTLE_HILL, to: CHATSWOOD, vehicle: { fuelType: 'E10', litres: 40 }, food: { diets: ['vegetarian'], likes: ['thai'] } });
    expect(status).toBe(200);
    const data = body.data;
    expect(data.modes.map((mode: { kind: string }) => mode.kind)).toEqual(['drive', 'public_transport', 'park_and_ride', 'ride_to_station', 'walk', 'cycle']);
    expect(data.recommended).not.toBeNull();
    expect(data.disruptions.map((item: { id: string }) => item.id)).toContain('demo-alert-1');
    expect(data.fuel).toMatchObject({ fuelType: 'E10', litres: 40 });
    expect(data.fuel.picks.length).toBeGreaterThan(0);
    expect(data.parking.closest.availableSpaces).toBeGreaterThan(0);
    expect(data.food.preferencesUsed).toBe(true);
    for (const pick of [...data.food.onTheWay, ...data.food.nearDestination]) expect(pick.place.diets.vegetarian).toBe(true);
    expect(body.meta.containsSyntheticData).toBe(true);
    // Driving is costed with demo fuel prices and a demo car park here, so it is labelled as demo data too.
    expect(data.modes.find((mode: { kind: string }) => mode.kind === 'drive').synthetic).toBe(true);
  });

  it('keeps the demo commute consistent with the comparison on the home screen', async () => {
    const commute = (await app.inject({ method: 'GET', url: '/api/v1/journeys/demo-commute' })).json().data.journeys;
    const { body } = await plan(app, { from: ROUSE_HILL, to: MARTIN_PLACE });
    const minutes = (kind: string) => body.data.modes.find((mode: { kind: string }) => mode.kind === kind).journey.totalMinutes;
    expect(minutes('drive')).toBe(commute.find((journey: { id: string }) => journey.id === 'A').totalMinutes);
    expect(minutes('public_transport')).toBe(commute.find((journey: { id: string }) => journey.id === 'D').totalMinutes);
    expect(body.data.modes.find((mode: { kind: string }) => mode.kind === 'park_and_ride').parkAndRide.facilityId).toBe('demo-carpark:27');
  });

  it('plans backwards from an arrival time', async () => {
    const at = new Date(NOW + 3 * 3_600_000).toISOString();
    const { body } = await plan(app, { from: CASTLE_HILL, to: CHATSWOOD, at, timeKind: 'arrive' });
    for (const mode of body.data.modes.filter((item: { available: boolean }) => item.available)) expect(mode.journey.arriveAt).toBe(Date.parse(at));
  });

  it('rejects requests it cannot plan', async () => {
    expect((await plan(app, { from: CASTLE_HILL, to: CASTLE_HILL })).status).toBe(400);
    expect((await plan(app, { from: CASTLE_HILL, to: { location: { lng: -0.12, lat: 51.5 } } })).status).toBe(400);
    expect((await plan(app, { from: CASTLE_HILL, to: CHATSWOOD, at: '2027-06-01T00:00:00Z' })).status).toBe(400);
    expect((await plan(app, { from: CASTLE_HILL, to: CHATSWOOD, food: { diets: ['paleo'] } })).status).toBe(400);
    expect((await plan(app, { from: CASTLE_HILL, to: CHATSWOOD, extra: 1 })).status).toBe(400);
  });

  it('in live mode, says what is not connected instead of using demo data', async () => {
    const empty = new MemoryStore({ now: () => NOW });
    const live = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store: empty, now: () => NOW, assistantUnderstander: null });
    const { status, body } = await plan(live, { from: ROUSE_HILL, to: MARTIN_PLACE });
    expect(status).toBe(200);
    const modes = body.data.modes;
    expect(modes.find((mode: { kind: string }) => mode.kind === 'public_transport')).toMatchObject({ available: false, reason: NETWORK_GAP });
    expect(modes.find((mode: { kind: string }) => mode.kind === 'drive').available).toBe(true);
    expect(body.data.food.note).toBe(FOOD_GAP);
    expect(body.data.fuel.picks).toEqual([]);
    expect(body.meta.containsSyntheticData).toBe(false);
    await live.close();
  });
});

describe('places to eat from OpenStreetMap', () => {
  const place = (id: string, name: string, lng: number, lat: number, cuisines: Cuisine[] = ['cafe']): FoodPlace => ({
    id, providerId: 'openstreetmap', name, location: { lng, lat }, cuisines, diets: {}, priceLevel: null, openingHours: null, takeaway: null,
    source: { providerId: 'openstreetmap', providerName: 'OpenStreetMap', synthetic: false, observedAt: null, ingestedAt: new Date(NOW).toISOString() },
  });
  const calls: string[] = [];
  const foodPlaces = {
    async near(center: { lng: number; lat: number }) {
      calls.push('near');
      return [place('osm:node/1', 'Quay Cafe', center.lng + 0.001, center.lat, ['cafe']), place('osm:node/2', 'Far Away Thai', center.lng + 0.2, center.lat, ['thai'])];
    },
    async along(path: Array<{ lng: number; lat: number }>) {
      calls.push('along');
      const mid = path[Math.floor(path.length / 2)]!;
      return [place('osm:node/3', 'Halfway Thai', mid.lng, mid.lat + 0.001, ['thai']), place('osm:node/4', 'Start Bakery', path[0]!.lng, path[0]!.lat, ['bakery'])];
    },
  };

  it('suggests three on the way along the route and three near the destination, by the preferences sent', async () => {
    const live = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store: new MemoryStore({ now: () => NOW }), now: () => NOW, assistantUnderstander: null, foodPlaces });
    const along = [ROUSE_HILL.location, { lng: 151.0, lat: -33.75 }, { lng: 151.1, lat: -33.8 }, MARTIN_PLACE.location];
    const response = await live.inject({ method: 'POST', url: '/api/v1/trips/food', payload: { along, near: MARTIN_PLACE.location, minutes: 50, food: { likes: ['thai'] } } });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.onTheWay.map((pick: { place: { name: string } }) => pick.place.name)).toEqual(['Halfway Thai']);
    expect(body.data.nearDestination.map((pick: { place: { name: string } }) => pick.place.name)).toEqual(['Quay Cafe']);
    expect(body.data.attribution).toMatch(/OpenStreetMap/);
    expect(body.meta.containsSyntheticData).toBe(false);
    // The trip briefing uses the same places, and the way's shape when the app sends it.
    const { status, body: plan } = await (async () => {
      const reply = await live.inject({ method: 'POST', url: '/api/v1/trips/plan', payload: { from: ROUSE_HILL, to: MARTIN_PLACE, via: along, food: { likes: ['thai'] } } });
      return { status: reply.statusCode, body: reply.json() };
    })();
    expect(status).toBe(200);
    expect(plan.data.food.onTheWay.map((pick: { place: { name: string } }) => pick.place.name)).toEqual(['Halfway Thai']);
    expect(plan.data.food.nearDestination.map((pick: { place: { name: string } }) => pick.place.name)).toEqual(['Quay Cafe']);
    expect(plan.data.notices).toEqual(expect.arrayContaining([expect.stringMatching(/OpenStreetMap contributors/)]));
    await live.close();
  });

  it('says so when OpenStreetMap cannot be asked, and when no provider is on', async () => {
    const failing = { near: async () => null, along: async () => null };
    const live = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store: new MemoryStore({ now: () => NOW }), now: () => NOW, assistantUnderstander: null, foodPlaces: failing });
    const response = await live.inject({ method: 'POST', url: '/api/v1/trips/food', payload: { near: MARTIN_PLACE.location } });
    expect(response.json().data).toMatchObject({ onTheWay: [], nearDestination: [], note: expect.stringMatching(/didn't answer/) });
    await live.close();
    const off = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store: new MemoryStore({ now: () => NOW }), now: () => NOW, assistantUnderstander: null });
    expect((await off.inject({ method: 'POST', url: '/api/v1/trips/food', payload: { near: MARTIN_PLACE.location } })).json().data.note).toBe(FOOD_GAP);
    expect((await off.inject({ method: 'POST', url: '/api/v1/trips/food', payload: {} })).statusCode).toBe(400);
    await off.close();
  });
});

describe('a plan when an extra is slow or fails', () => {
  const live = (store: MemoryStore, foodPlaces: { near: () => Promise<FoodPlace[] | null>; along: () => Promise<FoodPlace[] | null> } | null) =>
    buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store, now: () => NOW, assistantUnderstander: null, foodPlaces });

  it('goes out without food, and without inventing any, when the food source is slow', async () => {
    const never = () => new Promise<FoodPlace[] | null>(() => undefined);
    const server = await live(new MemoryStore({ now: () => NOW }), { near: never, along: never });
    const started = Date.now();
    const { status, body } = await plan(server, { from: CASTLE_HILL, to: CHATSWOOD });
    expect(status).toBe(200);
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(body.data.food).toMatchObject({ onTheWay: [], nearDestination: [], note: FOOD_PLACES_GAP });
    expect(body.data.modes.find((mode: { kind: string }) => mode.kind === 'drive').available).toBe(true);
    await server.close();
  });

  it('goes out without food when the food lookup throws', async () => {
    const broken = () => Promise.reject(new Error('broken'));
    const server = await live(new MemoryStore({ now: () => NOW }), { near: broken, along: broken });
    const { status, body } = await plan(server, { from: CASTLE_HILL, to: CHATSWOOD });
    expect(status).toBe(200);
    expect(body.data.food.note).toBe(FOOD_PLACES_GAP);
    await server.close();
  });

  it('says what could not be read when the database fails, instead of failing or calling it missing', async () => {
    const store = new MemoryStore({ now: () => NOW });
    const down = () => Promise.reject(new Error('connection lost'));
    Object.assign(store, { nearbyParking: down, nearbyFuel: down, alerts: down, incidents: down, segments: down });
    const server = await live(store, null);
    const { status, body } = await plan(server, { from: CASTLE_HILL, to: CHATSWOOD });
    expect(status).toBe(200);
    expect(body.data.modes.find((mode: { kind: string }) => mode.kind === 'drive').available).toBe(true);
    const notices = body.data.notices.join(' ');
    for (const text of [/Park&Ride car parks could not be read/, /Car parks near the destination could not be read/, /Fuel prices could not be read/, /Delays and incidents could not all be read/]) expect(notices).toMatch(text);
    expect(body.data.parking.note).toMatch(/could not be read/);
    expect(body.data.fuel.note).toMatch(/could not be read/);
    await server.close();
  });
});
