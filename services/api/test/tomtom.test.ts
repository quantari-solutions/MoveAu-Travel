import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { registryEntries } from '@moveau/provider-adapters';
import { buildServer } from '../src/index';
import { createTomTom } from '../src/server';
import {
  allowedByDay,
  foundFromTomTom,
  tomtomSearchUrl,
  boxKm2,
  incidentsFromTomTom,
  routeFromTomTom,
  snapBox,
  TomTom,
  tomtomManeuver,
  tomtomRouteBody,
  tomtomRouteUrl,
  type TomTomHealth,
  type TomTomRouteBody,
} from '../src/tomtom';

const NOW = Date.parse('2026-12-20T09:00:00.000Z');

// Two legs (a stop on the way): east along a street, then north. TomTom repeats the stop's point at the start of leg two.
const ROUTE: TomTomRouteBody = {
  summary: { lengthInMeters: 1500, travelTimeInSeconds: 300, trafficDelayInSeconds: 90, noTrafficTravelTimeInSeconds: 210 },
  legs: [
    { summary: { lengthInMeters: 900, travelTimeInSeconds: 200 }, points: [{ latitude: -33.815, longitude: 151.0 }, { latitude: -33.815, longitude: 151.005 }, { latitude: -33.815, longitude: 151.01 }] },
    { summary: { lengthInMeters: 600, travelTimeInSeconds: 100 }, points: [{ latitude: -33.815, longitude: 151.01 }, { latitude: -33.81, longitude: 151.01 }] },
  ],
  guidance: {
    instructions: [
      { routeOffsetInMeters: 0, travelTimeInSeconds: 0, pointIndex: 0, maneuver: 'DEPART', message: 'Leave from Church Street', street: 'Church Street' },
      { routeOffsetInMeters: 900, travelTimeInSeconds: 200, pointIndex: 2, maneuver: 'WAYPOINT_LEFT', message: 'You have reached the waypoint' },
      { routeOffsetInMeters: 900, travelTimeInSeconds: 200, pointIndex: 3, maneuver: 'TURN_LEFT', message: 'Turn left onto George Street', street: 'George Street' },
      { routeOffsetInMeters: 1500, travelTimeInSeconds: 300, pointIndex: 4, maneuver: 'ARRIVE_RIGHT', message: 'You have arrived at your destination, on the right' },
    ],
  },
  sections: [
    { sectionType: 'TRAVEL_MODE', startPointIndex: 0, endPointIndex: 4 },
    { sectionType: 'TRAFFIC', startPointIndex: 0, endPointIndex: 2, simpleCategory: 'JAM', effectiveSpeedInKmh: 12.4, delayInSeconds: 80, magnitudeOfDelay: 3 },
    { sectionType: 'TRAFFIC', startPointIndex: 3, endPointIndex: 4, simpleCategory: 'ROAD_CLOSURE', magnitudeOfDelay: 4 },
  ],
};

describe('TomTom requests', () => {
  it('asks for live traffic between the points in lat,lng order, with alternatives only between two points', () => {
    const url = new URL(tomtomRouteUrl('key-1', [{ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }], 2, { tolls: 'avoid', heading: 365, preference: 'shortest' }, NOW));
    expect(url.pathname).toBe('/routing/1/calculateRoute/-33.800000,151.000000:-33.900000,151.100000/json');
    expect(url.searchParams.get('traffic')).toBe('true');
    expect(url.searchParams.get('routeType')).toBe('shortest');
    expect(url.searchParams.get('maxAlternatives')).toBe('2');
    expect(url.searchParams.getAll('avoid')).toEqual(['tollRoads']);
    expect(url.searchParams.get('vehicleHeading')).toBe('5');
    expect(url.searchParams.get('sectionType')).toBe('traffic');
    const viaStop = new URL(tomtomRouteUrl('key-1', [{ lng: 151, lat: -33.8 }, { lng: 151.05, lat: -33.85 }, { lng: 151.1, lat: -33.9 }], 2, {}, NOW));
    expect(viaStop.searchParams.has('maxAlternatives')).toBe(false);
  });

  it('keeps away from each closure with a small box, at most ten', () => {
    const body = tomtomRouteBody([{ lng: 151, lat: -33.8 }], 75) as { avoidAreas: { rectangles: Array<{ southWestCorner: { latitude: number; longitude: number }; northEastCorner: { latitude: number; longitude: number } }> } };
    const [box] = body.avoidAreas.rectangles;
    expect(box!.southWestCorner.latitude).toBeLessThan(-33.8);
    expect(box!.northEastCorner.longitude).toBeGreaterThan(151);
    expect((box!.northEastCorner.latitude - box!.southWestCorner.latitude) * 111_320).toBeCloseTo(150, 0);
    expect((tomtomRouteBody(Array.from({ length: 14 }, () => ({ lng: 151, lat: -33.8 }))) as { avoidAreas: { rectangles: unknown[] } }).avoidAreas.rectangles).toHaveLength(10);
    expect(tomtomRouteBody([])).toEqual({});
  });
});

describe('TomTom answers', () => {
  it('turns a route into the app route: steps, stops, legs, live delay and the slow stretches', () => {
    const route = routeFromTomTom(ROUTE)!;
    expect(route.geometry).toHaveLength(5);
    expect(route).toMatchObject({ mode: 'drive', distanceMetres: 1500, durationSeconds: 300, trafficDelaySeconds: 90 });
    expect(route.steps.map((step) => [step.type, step.instruction, step.distanceMetres, step.startIndex, step.endIndex])).toEqual([
      [1, 'Leave from Church Street.', 900, 0, 2],
      [4, 'Arrive at your stop.', 0, 2, 3],
      [15, 'Turn left onto George Street.', 600, 3, 4],
      [4, 'You have arrived at your destination.', 0, 4, 4],
    ]);
    expect(route.steps[2]!.streetNames).toEqual(['George Street']);
    expect(route.legs).toEqual([{ distanceMetres: 900, durationSeconds: 200, endMetres: 900 }, { distanceMetres: 600, durationSeconds: 100, endMetres: 1500 }]);
    expect(route.trafficSections).toEqual([
      { startIndex: 0, endIndex: 2, kind: 'jam', magnitude: 3, speedKmh: 12, delaySeconds: 80 },
      { startIndex: 3, endIndex: 4, kind: 'closure', magnitude: 3, speedKmh: null, delaySeconds: null },
    ]);
  });

  it('works out the delay from the clear-road time, and leaves it unknown when TomTom gives neither', () => {
    expect(routeFromTomTom({ ...ROUTE, summary: { lengthInMeters: 1500, travelTimeInSeconds: 300, noTrafficTravelTimeInSeconds: 240 } })!.trafficDelaySeconds).toBe(60);
    expect(routeFromTomTom({ ...ROUTE, summary: { lengthInMeters: 1500, travelTimeInSeconds: 300 } })!.trafficDelaySeconds).toBeUndefined();
    expect(routeFromTomTom({ legs: [{ points: [{ latitude: -33.8, longitude: 151 }] }] })).toBeNull();
  });

  it('maps manoeuvres, U-turns to the right as Australians drive', () => {
    expect(tomtomManeuver('TURN_RIGHT')).toBe(10);
    expect(tomtomManeuver('MAKE_UTURN')).toBe(12);
    expect(tomtomManeuver('ROUNDABOUT_LEFT')).toBe(26);
    expect(tomtomManeuver('SOMETHING_NEW')).toBe(8);
  });

  it('turns incidents into the app incidents, leaving jams to the route and unknowns unknown', () => {
    const incidents = incidentsFromTomTom(
      {
        incidents: [
          { geometry: { type: 'Point', coordinates: [151.2, -33.87] }, properties: { id: 'a', iconCategory: 1, magnitudeOfDelay: 2, events: [{ description: 'Accident' }], from: 'King St', to: 'Market St', roadNumbers: ['A4'], startTime: '2026-12-20T08:30:00Z' } },
          { geometry: { type: 'LineString', coordinates: [[151.0, -33.8], [151.1, -33.8], [151.2, -33.8]] }, properties: { id: 'b', iconCategory: 8, magnitudeOfDelay: 4, endTime: '2026-12-20T12:00:00Z' } },
          { geometry: { type: 'Point', coordinates: [151.3, -33.9] }, properties: { id: 'c', iconCategory: 6, magnitudeOfDelay: 3 } },
          { geometry: { type: 'Point', coordinates: [151.3, -33.9] }, properties: { iconCategory: 9 } },
        ],
      },
      NOW,
    );
    expect(incidents.map((item) => item.id)).toEqual(['tomtom:a', 'tomtom:b']);
    expect(incidents[0]).toMatchObject({ category: 'crash', severity: 'moderate', title: 'Accident', description: 'King St to Market St', roads: ['A4'], isClosure: false, expectedClearanceAt: null, startedAt: '2026-12-20T08:30:00.000Z' });
    expect(incidents[1]).toMatchObject({ category: 'closure', severity: 'major', title: 'Road closed', isClosure: true, location: { lng: 151.1, lat: -33.8 }, expectedClearanceAt: '2026-12-20T12:00:00.000Z', ended: false });
    expect(incidents[0]!.sources[0]).toMatchObject({ providerId: 'tomtom-traffic', attribution: '© TomTom', synthetic: false });
  });

  it('snaps boxes to a grid and measures them', () => {
    expect(snapBox([151.01, -33.92, 151.27, -33.81])).toEqual([151, -33.95, 151.3, -33.8]);
    // A degree square near Sydney is about 10,260 km²: just over TomTom's limit.
    expect(boxKm2([151, -34, 152, -33])).toBeGreaterThan(10_000);
    expect(boxKm2([151, -34, 152, -33])).toBeLessThan(10_500);
    expect(snapBox([151, -33.9, 151.2, -33.8])).toEqual([151, -33.9, 151.2, -33.8]);
  });
});

describe('TomTom place search, the backup', () => {
  const SEARCH = {
    results: [
      { type: 'POI', id: 'p1', poi: { name: 'Honest Indian Restaurant', classifications: [{ code: 'RESTAURANT' }] }, address: { freeformAddress: '12 Lexington Dr, Bella Vista NSW 2153, Australia', countryCode: 'AU' }, position: { lat: -33.73, lon: 150.95 } },
      { type: 'Street', id: 's1', address: { freeformAddress: 'Honest Street, Sydney NSW 2000', countryCode: 'AU' }, position: { lat: -33.87, lon: 151.2 } },
      { type: 'POI', id: 'nz', poi: { name: 'Honest Cafe' }, address: { freeformAddress: 'Auckland', countryCode: 'NZ' }, position: { lat: -36.8, lon: 174.7 } },
      { type: 'POI', id: 'nowhere', poi: { name: 'No position' }, address: { countryCode: 'AU' } },
    ],
  };

  it('asks for places to eat in Australia only, nearest first, and never names the traveller', () => {
    const url = new URL(tomtomSearchUrl(' k ', 'honest indian', { lng: 150.92, lat: -33.69 }, true));
    expect(url.pathname).toBe('/search/2/poiSearch/honest%20indian.json');
    expect(Object.fromEntries(url.searchParams)).toEqual({ key: 'k', countrySet: 'AU', limit: '12', language: 'en-AU', categorySet: '7315,9376', lat: '-33.69', lon: '150.92' });
    expect(new URL(tomtomSearchUrl('k', 'george st', null, false)).pathname).toBe('/search/2/search/george%20st.json');
  });

  it('reads businesses for a restaurant search, and streets too for a place search; never a place outside Australia or without a position', () => {
    expect(foundFromTomTom(SEARCH, true)).toEqual([{ id: 'tt:p1', name: 'Honest Indian Restaurant', address: '12 Lexington Dr, Bella Vista NSW 2153', location: { lng: 150.95, lat: -33.73 }, kind: 'restaurant' }]);
    expect(foundFromTomTom(SEARCH, false).map((place) => [place.name, place.address, place.kind])).toEqual([
      ['Honest Indian Restaurant', '12 Lexington Dr, Bella Vista NSW 2153', 'restaurant'],
      ['Honest Street', 'Sydney NSW 2000', 'street'],
    ]);
    expect(foundFromTomTom({}, true)).toEqual([]);
  });

  it('keeps inside its own monthly share, reuses an answer, and is off without an allowance', async () => {
    const calls: string[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      calls.push(String(input));
      return Response.json(SEARCH);
    }) as typeof fetch;
    // 20 December: 31 a month allows 20 by tonight; 19 are used.
    const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 100, monthlySearch: 31, fetch: fetcher, now: () => NOW, usedSince: async () => [{ sku: 'tomtom-search', date: '2026-12-19', requests: 19 }] });
    expect(tomtom.searches).toBe(true);
    expect(await tomtom.search('honest', null, true)).toHaveLength(1);
    // The same words again cost no call.
    await tomtom.search('Honest', null, true);
    expect(calls).toHaveLength(1);
    await expect(tomtom.search('thai', null, true)).rejects.toMatchObject({ code: 'CapReached' });
    expect(calls).toHaveLength(1);
    const off = new TomTom({ apiKey: 'k', dailyRequests: 100, fetch: fetcher, now: () => NOW });
    expect(off.searches).toBe(false);
    await expect(off.search('honest', null, true)).rejects.toMatchObject({ code: 'CapReached' });
  });
});

describe('the TomTom client', () => {
  const fakeFetch = (answer: (url: string) => Response | Promise<Response>, calls: string[]) =>
    (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      return answer(url);
    }) as typeof fetch;

  it('stops at the daily backstop, counted from the usage table after a restart', async () => {
    const calls: string[] = [];
    const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 3, fetch: fakeFetch(() => Response.json({ routes: [ROUTE] }), calls), now: () => NOW, usedSince: async () => [{ sku: 'tomtom-routing', date: '2026-12-20', requests: 2 }, { sku: 'tomtom-routing', date: '2026-12-19', requests: 40 }] });
    await tomtom.routes({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 0);
    await expect(tomtom.routes({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 0)).rejects.toMatchObject({ code: 'CapReached' });
    expect(calls).toHaveLength(1);
    expect(await tomtom.usage()).toMatchObject({ day: '2026-12-20', requests: 3, limit: 3, routingThisMonth: 43 });
  });

  it('spreads each monthly allowance over the days, so it never runs out early', async () => {
    expect(allowedByDay(2_200, 20, 31)).toBe(1419);
    expect(allowedByDay(2_200, 31, 31)).toBe(2200);
    const calls: string[] = [];
    // 20 December: 2,200 a month allows 1,419 by tonight; 1,419 are already used this month.
    const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 100, monthlyIncidents: 2_200, monthlyRouting: 18_000, fetch: fakeFetch(() => Response.json({ incidents: [], routes: [ROUTE] }), calls), now: () => NOW, usedSince: async () => [{ sku: 'tomtom-traffic-incidents', date: '2026-12-05', requests: 1419 }] });
    expect(await tomtom.incidents([151.0, -33.9, 151.2, -33.8])).toEqual([]);
    expect(calls).toHaveLength(0);
    // Routing has its own allowance, so it still answers.
    await tomtom.routes({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 0);
    expect(calls).toHaveLength(1);
  });

  it('reuses incidents per box and skips boxes too big for TomTom', async () => {
    const calls: string[] = [];
    const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 100, monthlyIncidents: 2_200, fetch: fakeFetch(() => Response.json({ incidents: [] }), calls), now: () => NOW });
    await tomtom.incidents([151.0, -33.9, 151.2, -33.8]);
    await tomtom.incidents([151.01, -33.89, 151.19, -33.81]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/traffic/services/5/incidentDetails?');
    expect(new URL(calls[0]!).searchParams.get('bbox')).toBe('151,-33.9,151.2,-33.8');
    expect(await tomtom.incidents([150, -35, 152, -33])).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  describe('incidents when TomTom cannot be asked', () => {
    const BOX: [number, number, number, number] = [151.0, -33.9, 151.2, -33.8];
    const minutes = (count: number) => count * 60_000;
    const incident = (id: string, endTime: string | null) => ({ geometry: { type: 'Point', coordinates: [151.1, -33.85] }, properties: { id, iconCategory: 1, endTime } });
    const both = () => Response.json({ incidents: [incident('ends', new Date(NOW + minutes(8)).toISOString()), incident('open', null)] });

    it('stands in with the last answer for 15 minutes at the cap, without incidents past their clearance time', async () => {
      const calls: string[] = [];
      let now = NOW;
      const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 1, fetch: fakeFetch(both, calls), now: () => now });
      const ids = async () => (await tomtom.incidents(BOX)).map((item) => item.id);
      expect(await ids()).toEqual(['tomtom:ends', 'tomtom:open']);
      now = NOW + minutes(6);
      expect(await ids()).toEqual(['tomtom:ends', 'tomtom:open']);
      now = NOW + minutes(9);
      expect(await ids()).toEqual(['tomtom:open']);
      now = NOW + minutes(16);
      expect(await ids()).toEqual([]);
      // The cap still holds.
      expect(calls).toHaveLength(1);
    });

    it('drops an incident past its clearance time from an answer still being reused', async () => {
      let now = NOW;
      const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 10, fetch: fakeFetch(() => Response.json({ incidents: [incident('ends', new Date(NOW + minutes(2)).toISOString())] }), []), now: () => now });
      expect(await tomtom.incidents(BOX)).toHaveLength(1);
      now = NOW + minutes(3);
      expect(await tomtom.incidents(BOX)).toEqual([]);
    });

    it('remembers a failure for a minute, for every box, then asks again', async () => {
      const calls: string[] = [];
      let now = NOW;
      let up = false;
      const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 10, fetch: fakeFetch(() => { if (!up) throw new TypeError('fetch failed'); return both(); }, calls), now: () => now });
      expect(await tomtom.incidents(BOX)).toEqual([]);
      now = NOW + 30_000;
      expect(await tomtom.incidents(BOX)).toEqual([]);
      expect(await tomtom.incidents([150.0, -33.9, 150.2, -33.8])).toEqual([]);
      expect(calls).toHaveLength(1);
      up = true;
      now = NOW + 61_000;
      expect(await tomtom.incidents(BOX)).toHaveLength(2);
      expect(calls).toHaveLength(2);
    });

    it('a request TomTom refuses holds back that box only', async () => {
      const calls: string[] = [];
      const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 10, fetch: fakeFetch((url) => (url.includes('bbox=151') ? Response.json({}, { status: 400 }) : both()), calls), now: () => NOW });
      expect(await tomtom.incidents(BOX)).toEqual([]);
      expect(await tomtom.incidents(BOX)).toEqual([]);
      expect(await tomtom.incidents([150.0, -33.9, 150.2, -33.8])).toHaveLength(2);
      expect(calls).toHaveLength(2);
    });
  });

  it('asks with a plain GET, and POSTs only with closures to keep away from; logs which parameter TomTom refuses, without numbers', async () => {
    const methods: string[] = [];
    const logs: Array<Record<string, unknown>> = [];
    let refuse = false;
    const tomtom = new TomTom({
      apiKey: 'k',
      dailyRequests: 100,
      fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
        methods.push(init?.method ?? 'GET');
        return refuse ? Response.json({ detailedError: { code: 'BAD_INPUT', message: 'Invalid request', details: [{ code: 'INVALID_PARAMETER', target: 'vehicleHeading', message: 'Value 400 is out of range -33.8' }] } }, { status: 400 }) : Response.json({ routes: [ROUTE] });
      }) as typeof fetch,
      now: () => NOW,
      log: (event) => void logs.push(event),
    });
    await tomtom.routes({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 0);
    await tomtom.routes({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 0, { avoid: [{ lng: 151.05, lat: -33.85 }] });
    expect(methods).toEqual(['GET', 'POST']);
    refuse = true;
    await expect(tomtom.routes({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 0)).rejects.toMatchObject({ code: 'BadRequest' });
    const failed = logs.find((event) => event.ok === false)!;
    expect(failed).toMatchObject({ code: 'BAD_INPUT', reason: 'vehicleHeading | INVALID_PARAMETER | Value # is out of range #' });
  });

  it('records usage and CONNECTED with lastSuccessAt, then ERROR keeping the last success', async () => {
    const usage: Array<[string, boolean]> = [];
    const health: TomTomHealth[] = [];
    let works = true;
    const tomtom = new TomTom({
      apiKey: 'k',
      dailyRequests: 100,
      fetch: fakeFetch(() => (works ? Response.json({ routes: [ROUTE] }) : Response.json({ detailedError: { code: 'Forbidden' } }, { status: 403 })), []),
      now: () => NOW,
      recordUsage: async (sku, _date, ok) => void usage.push([sku, ok]),
      saveHealth: async (item) => void health.push(item),
    });
    await tomtom.routes({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 0);
    works = false;
    await expect(tomtom.routes({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 0)).rejects.toMatchObject({ code: 'Refused', status: 403 });
    expect(usage).toEqual([['tomtom-routing', true], ['tomtom-routing', false]]);
    expect(health[0]).toEqual({ status: 'CONNECTED', lastSuccessAt: '2026-12-20T09:00:00.000Z', lastErrorAt: null, lastError: null });
    expect(health[1]).toMatchObject({ status: 'ERROR', lastSuccessAt: '2026-12-20T09:00:00.000Z', lastError: 'Forbidden' });
  });
});

describe('TomTom on the server', () => {
  it('is on with its key alone (no paid budget), and off without it', () => {
    const store = new MemoryStore();
    const on = loadConfig({ DATA_MODE: 'live', TOMTOM_API_KEY: 'k' });
    expect(createTomTom(on, fetch, () => undefined, store)).not.toBeNull();
    expect(createTomTom(loadConfig({ DATA_MODE: 'live' }), fetch, () => undefined, store)).toBeNull();
    expect(createTomTom(loadConfig({ DATA_MODE: 'live', TOMTOM_API_KEY: 'k', TOMTOM_DAILY_REQUESTS: '0' }), fetch, () => undefined, store)).toBeNull();
    const entry = registryEntries([], on).find((item) => item.descriptor.id === 'tomtom-traffic')!;
    expect(entry).toMatchObject({ status: 'CONNECTED', implemented: true });
    expect(entry.descriptor.attribution).toBe('© TomTom');
  });

  it('answers drivers when Google is off, credits TomTom, and adds its incidents to the map', async () => {
    const calls: string[] = [];
    const answer = (url: string): Response => {
      if (url.includes('/routing/1/calculateRoute/')) return Response.json({ routes: [ROUTE] });
      if (url.includes('/incidentDetails')) return Response.json({ incidents: [{ geometry: { type: 'Point', coordinates: [151.005, -33.815] }, properties: { id: 'z', iconCategory: 9, magnitudeOfDelay: 1 } }] });
      return Response.json({}, { status: 500 });
    };
    const fakeFetch = (async (input: string | URL | Request) => {
      calls.push(String(input));
      return answer(String(input));
    }) as typeof fetch;
    const store = new MemoryStore();
    const tomtom = new TomTom({ apiKey: 'k', dailyRequests: 100, fetch: fakeFetch, now: () => NOW, saveHealth: (health) => store.saveHealth({ providerId: 'tomtom-traffic', ...health }) });
    const app = await buildServer({ config: loadConfig({ DATA_MODE: 'live', TOMTOM_API_KEY: 'k', PROVIDER_CHECK_AT_START: 'false' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, googlePlaces: null, googleRoutes: null, tomtom });
    const directions = (await app.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 151.0, lat: -33.815 }, to: { lng: 151.01, lat: -33.81 } } })).json();
    expect(directions.data.routes[0]).toMatchObject({ durationSeconds: 300, trafficDelaySeconds: 90 });
    expect(directions.data.routes[0].trafficSections).toHaveLength(2);
    expect(directions.meta.notices[0]).toContain('© TomTom');
    expect(directions.data.routes[0].incidents.map((item: { incident: { id: string } }) => item.incident.id)).toContain('tomtom:z');
    expect(calls.some((url) => url.includes('/route?json='))).toBe(false);
    // Walking stays on the free router: TomTom's allowance is kept for drivers.
    calls.length = 0;
    await app.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 151.0, lat: -33.815 }, to: { lng: 151.01, lat: -33.81 }, mode: 'walk' } });
    expect(calls.some((url) => url.includes('calculateRoute'))).toBe(false);
    const map = (await app.inject({ method: 'GET', url: '/api/v1/traffic/incidents?bbox=150.99,-33.82,151.02,-33.80' })).json();
    expect(map.data.map((item: { id: string }) => item.id)).toEqual(['tomtom:z']);
    expect(map.meta.notices.join(' ')).toContain('© TomTom');
    const providers = (await app.inject({ method: 'GET', url: '/api/v1/providers' })).json();
    expect(providers.data.find((item: { id: string }) => item.id === 'tomtom-traffic')).toMatchObject({ status: 'CONNECTED', implemented: true, lastSuccessAt: '2026-12-20T09:00:00.000Z' });
    await app.close();
  });
});
