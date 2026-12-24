import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { TrafficIncident } from '@moveau/shared-types';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/index';
import type { Cameras } from '../src/cameras';
import { SuburbIndex } from '../src/suburbs';
import { bestMatchFirst, googleFirst, matchScore, mergePlaces, nearFirst, PLACES_PARTIAL_NOTICE, stopWords, topPlaces, withPostcode } from '../src/routes/directions';
import { GooglePlaces } from '../src/google-places';
import { GoogleRoutes } from '../src/google-routes';
import { decodePolyline, eateriesFromPhoton, incidentsAlong, metresBetween, nearestOnLine, placesFromPhoton, routeFromTrip, lanesFromValhalla, laneTraceRequest, withTracedLanes, speedZonesFromTrace, traceRequest, valhallaRequest, type PhotonResponse } from '../src/routing';

const NOW = Date.parse('2026-12-07T22:00:00.000Z');

/** Encodes [lng, lat] pairs the way Valhalla does (precision 6), to build fixtures. */
function encode(points: Array<[number, number]>, precision = 6): string {
  const factor = 10 ** precision;
  let out = '';
  let lastLat = 0;
  let lastLng = 0;
  const put = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of points) {
    const la = Math.round(lat * factor);
    const ln = Math.round(lng * factor);
    put(la - lastLat);
    put(ln - lastLng);
    lastLat = la;
    lastLng = ln;
  }
  return out;
}

// A route heading east along a street in Parramatta, then north.
const LINE: Array<[number, number]> = [
  [151.0, -33.815],
  [151.005, -33.815],
  [151.01, -33.815],
  [151.01, -33.81],
];

const TRIP = {
  legs: [
    {
      shape: encode(LINE),
      maneuvers: [
        { type: 1, instruction: 'Drive east on Church Street.', verbal_pre_transition_instruction: 'Drive east on Church Street.', street_names: ['Church Street'], time: 60, length: 0.926, begin_shape_index: 0, end_shape_index: 2 },
        { type: 15, instruction: 'Turn left onto George Street.', verbal_transition_alert_instruction: 'Turn left onto George Street.', verbal_pre_transition_instruction: 'Turn left onto George Street.', verbal_post_transition_instruction: 'Continue for 600 metres.', street_names: ['George Street'], time: 45, length: 0.556, begin_shape_index: 2, end_shape_index: 3 },
        { type: 4, instruction: 'You have arrived at your destination.', time: 0, length: 0, begin_shape_index: 3, end_shape_index: 3 },
      ],
    },
  ],
  summary: { length: 1.482, time: 105 },
};

function incident(id: string, lng: number, lat: number, extra: Partial<TrafficIncident> = {}): TrafficIncident {
  return {
    id,
    category: 'crash',
    severity: 'major',
    title: `Crash ${id}`,
    description: null,
    location: { lng, lat },
    roads: ['Church Street'],
    direction: null,
    isClosure: false,
    startedAt: '2026-12-07T21:30:00.000Z',
    lastUpdatedAt: '2026-12-07T21:50:00.000Z',
    expectedClearanceAt: null,
    ended: false,
    sourceRecordIds: [id],
    sources: [{ providerId: 'test-traffic', providerName: 'Test traffic', synthetic: false, observedAt: '2026-12-07T21:50:00.000Z', ingestedAt: '2026-12-07T21:51:00.000Z' }],
    ...extra,
  };
}

describe('routing helpers', () => {
  it('decodes a precision-6 polyline back to the same points', () => {
    const decoded = decodePolyline(encode(LINE));
    expect(decoded).toHaveLength(LINE.length);
    decoded.forEach((point, i) => {
      expect(point[0]).toBeCloseTo(LINE[i]![0], 6);
      expect(point[1]).toBeCloseTo(LINE[i]![1], 6);
    });
    expect(() => decodePolyline('_')).toThrow(/Truncated/);
  });

  it('measures distance from and along a line', () => {
    // 0.005° of longitude at 33.8° S is about 463 m.
    const segment = metresBetween(LINE[0]!, LINE[1]!);
    expect(segment).toBeGreaterThan(455);
    expect(segment).toBeLessThan(470);
    const halfway = nearestOnLine(LINE, [151.0025, -33.8155]);
    expect(halfway.segment).toBe(0);
    expect(halfway.metresFromLine).toBeGreaterThan(50);
    expect(halfway.metresFromLine).toBeLessThan(60);
    expect(halfway.metresAlong).toBeCloseTo(segment / 2, -1);
  });

  it('keeps live incidents near the route, in the order you reach them, and leaves out ended ones', () => {
    const found = incidentsAlong(LINE, [
      incident('later', 151.01, -33.812),
      incident('first', 151.003, -33.8151),
      incident('far', 151.003, -33.83),
      incident('over', 151.006, -33.815, { ended: true }),
    ]);
    expect(found.map((item) => item.incident.id)).toEqual(['first', 'later']);
    expect(found[0]!.metresFromRoute).toBeLessThan(20);
    expect(found[1]!.metresAlongRoute).toBeGreaterThan(found[0]!.metresAlongRoute);
  });

  it('reads speed limits along a route into zones, joining like stretches and leaving gaps where none is mapped', () => {
    const zones = speedZonesFromTrace({ edges: [{ length: 0.2, speed_limit: 60 }, { length: 0.3, speed_limit: 60 }, { length: 0.1 }, { length: 0.4, speed_limit: 'unlimited' }, { length: 1, speed_limit: 80 }] });
    expect(zones).toEqual([
      { startMetres: 0, endMetres: 500, kmh: 60 },
      { startMetres: 1000, endMetres: 2000, kmh: 80 },
    ]);
    // Stretched to the route's own length, so a zone lines up with the distance the app measures.
    expect(speedZonesFromTrace({ edges: [{ length: 1, speed_limit: 50 }] }, 1100)).toEqual([{ startMetres: 0, endMetres: 1100, kmh: 50 }]);
    expect(speedZonesFromTrace({})).toEqual([]);
    const request = traceRequest([[151, -33.8], [151.01, -33.81]]);
    expect(request).toMatchObject({ costing: 'auto', shape_match: 'map_snap', shape: [{ lon: 151, lat: -33.8 }, { lon: 151.01, lat: -33.81 }] });
    expect((traceRequest(Array.from({ length: 5000 }, (_, i) => [151 + i / 1e5, -33.8] as [number, number])).shape as unknown[]).length).toBeLessThanOrEqual(2001);
  });

  it('turns a Valhalla trip into a route with steps in metres', () => {
    const route = routeFromTrip(TRIP, 'drive');
    expect(route.distanceMetres).toBe(1482);
    expect(route.durationSeconds).toBe(105);
    expect(route.geometry).toHaveLength(4);
    expect(route.steps[1]).toMatchObject({ instruction: 'Turn left onto George Street.', spokenAlert: 'Turn left onto George Street.', distanceMetres: 556, startIndex: 2, endIndex: 3, streetNames: ['George Street'] });
    expect(route.steps[2]!.spokenBefore).toBeNull();
  });

  it('joins the legs of a multi-leg trip into one line', () => {
    const second = { ...TRIP.legs[0]!, shape: encode([LINE[3]!, [151.01, -33.805]]), maneuvers: [{ type: 4, instruction: 'Arrive.', time: 0, length: 0, begin_shape_index: 0, end_shape_index: 1 }] };
    const route = routeFromTrip({ legs: [TRIP.legs[0]!, second], summary: TRIP.summary }, 'drive');
    expect(route.geometry).toHaveLength(5);
    expect(route.steps.at(-1)).toMatchObject({ startIndex: 3, endIndex: 4 });
  });

  it('goes through stops: each leg ends at its stop, which is not called the destination', () => {
    const second = { shape: encode([LINE[3]!, [151.01, -33.805]]), maneuvers: [{ type: 1, instruction: 'Drive north.', time: 30, length: 0.556, begin_shape_index: 0, end_shape_index: 1 }, { type: 4, instruction: 'You have arrived at your destination.', verbal_pre_transition_instruction: 'You have arrived at your destination.', time: 0, length: 0, begin_shape_index: 1, end_shape_index: 1 }], summary: { length: 0.556, time: 30 } };
    const first = { ...TRIP.legs[0]!, summary: { length: 1.482, time: 105 } };
    const route = routeFromTrip({ legs: [first, second], summary: { length: 2.038, time: 135 } }, 'drive');
    expect(route.legs).toEqual([
      { distanceMetres: 1482, durationSeconds: 105, endMetres: 1482 },
      { distanceMetres: 556, durationSeconds: 30, endMetres: 2038 },
    ]);
    // The first leg's arrival is the stop; only the last says destination.
    expect(route.steps.filter((step) => /destination/.test(step.instruction))).toHaveLength(1);
    expect(route.steps.find((step) => step.instruction === 'Arrive at your stop.')).toMatchObject({ spokenBefore: 'You have reached your stop.', type: 4 });
    // A route without stops carries no legs.
    expect(routeFromTrip(TRIP, 'drive').legs).toBeUndefined();
  });

  it('asks Valhalla to stop at each stop in order, with no alternatives', () => {
    const request = valhallaRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { via: [{ lng: 151.02, lat: -33.82 }, { lng: 151.05, lat: -33.85 }] });
    expect(request.locations).toEqual([
      { lat: -33.8, lon: 151 },
      { lat: -33.82, lon: 151.02, type: 'break' },
      { lat: -33.85, lon: 151.05, type: 'break' },
      { lat: -33.9, lon: 151.1 },
    ]);
    expect(request).not.toHaveProperty('alternates');
  });

  it('asks Valhalla for the right costing and only drivers get alternatives', () => {
    expect(valhallaRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'walk', 0)).toEqual({
      locations: [
        { lat: -33.8, lon: 151 },
        { lat: -33.9, lon: 151.1 },
      ],
      costing: 'pedestrian',
      directions_options: { units: 'kilometers', language: 'en-US' },
    });
    expect(valhallaRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2)).toMatchObject({ costing: 'auto', alternates: 2 });
  });

  it('asks for the shortest route and routes away from closures when told to', () => {
    const request = valhallaRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { preference: 'shortest', avoid: [{ lng: 151.05, lat: -33.85 }] });
    expect(request).toMatchObject({ costing: 'auto', costing_options: { auto: { shortest: true } }, exclude_locations: [{ lat: -33.85, lon: 151.05 }] });
    expect(valhallaRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { preference: 'fastest' })).not.toHaveProperty('costing_options');
  });

  it('reads Photon places, keeps Australian ones and shortens state names', () => {
    const places = placesFromPhoton({
      features: [
        { geometry: { type: 'Point', coordinates: [151.2153, -33.8568] }, properties: { name: 'Sydney Opera House', street: 'Bennelong Point', city: 'Sydney', state: 'New South Wales', postcode: '2000', countrycode: 'AU', osm_value: 'arts_centre' } },
        { geometry: { type: 'Point', coordinates: [151.2153, -33.8568] }, properties: { name: 'Sydney Opera House', street: 'Bennelong Point', city: 'Sydney', state: 'New South Wales', postcode: '2000', countrycode: 'AU', osm_value: 'theatre' } },
        { geometry: { type: 'Point', coordinates: [174.7, -36.8] }, properties: { name: 'Sydney Street', countrycode: 'NZ' } },
        { geometry: { type: 'Point', coordinates: [151.0, -33.8] }, properties: { housenumber: '12', street: 'Smith Street', locality: 'Parramatta', state: 'New South Wales', countrycode: 'AU' } },
        // OpenStreetMap names a railway station by the place alone.
        { geometry: { type: 'Point', coordinates: [150.8737, -33.7043] }, properties: { name: 'Schofields', street: 'Railway Terrace', state: 'New South Wales', postcode: '2762', countrycode: 'AU', osm_key: 'railway', osm_value: 'station' } },
        { geometry: { type: 'Point', coordinates: [151.2057, -33.8659] }, properties: { name: 'Wynyard Station', city: 'Sydney', state: 'New South Wales', postcode: '2000', countrycode: 'AU', osm_key: 'railway', osm_value: 'station' } },
      ],
    });
    expect(places).toEqual([
      { name: 'Sydney Opera House', address: 'Bennelong Point, Sydney NSW 2000', location: { lng: 151.2153, lat: -33.8568 }, kind: 'arts_centre' },
      { name: '12 Smith Street', address: 'Parramatta NSW', location: { lng: 151.0, lat: -33.8 }, kind: null },
      { name: 'Schofields Station', address: 'Railway Terrace, NSW 2762', location: { lng: 150.8737, lat: -33.7043 }, kind: 'station' },
      { name: 'Wynyard Station', address: 'Sydney NSW 2000', location: { lng: 151.2057, lat: -33.8659 }, kind: 'station' },
    ]);
  });
});

describe('restaurant search', () => {
  const answer: PhotonResponse = {
    features: [
      { geometry: { type: 'Point' as const, coordinates: [150.9205, -33.6915] as [number, number] }, properties: { name: 'Riverstone Thai', street: 'Garfield Road East', locality: 'Riverstone', state: 'New South Wales', postcode: '2765', countrycode: 'AU', osm_key: 'amenity', osm_value: 'restaurant', osm_type: 'N', osm_id: 123 } },
      { geometry: { type: 'Point' as const, coordinates: [144.9631, -37.8136] as [number, number] }, properties: { name: 'Riverstone Cafe', city: 'Melbourne', state: 'Victoria', postcode: '3000', countrycode: 'AU', osm_key: 'amenity', osm_value: 'cafe', osm_type: 'W', osm_id: 456 } },
      // A street, not a place to eat.
      { geometry: { type: 'Point' as const, coordinates: [150.92, -33.69] as [number, number] }, properties: { name: 'Riverstone Parade', state: 'New South Wales', countrycode: 'AU', osm_key: 'highway', osm_value: 'residential', osm_type: 'W', osm_id: 789 } },
      { geometry: { type: 'Point' as const, coordinates: [174.7, -36.8] as [number, number] }, properties: { name: 'Riverstone Grill', countrycode: 'NZ', osm_key: 'amenity', osm_value: 'restaurant', osm_type: 'N', osm_id: 1 } },
    ],
  };
  it('keeps places to eat in Australia, with OpenStreetMap ids to save them by', () => {
    expect(eateriesFromPhoton(answer)).toEqual([
      { id: 'osm:N123', name: 'Riverstone Thai', address: 'Garfield Road East, Riverstone NSW 2765', location: { lng: 150.9205, lat: -33.6915 }, kind: 'restaurant' },
      { id: 'osm:W456', name: 'Riverstone Cafe', address: 'Melbourne VIC 3000', location: { lng: 144.9631, lat: -37.8136 }, kind: 'cafe' },
    ]);
  });
});

describe('directions and place search endpoints', () => {
  let app: FastifyInstance;
  let store: MemoryStore;
  const calls: string[] = [];
  let answer: (url: string) => Response | Promise<Response> = () => new Response('{}', { status: 500 });
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    return answer(url);
  }) as typeof fetch;

  beforeAll(async () => {
    store = new MemoryStore({ now: () => NOW });
    await store.saveIncidents('test-traffic', [incident('on-route', 151.005, -33.8151), incident('elsewhere', 151.2, -33.9)]);
    // A camera on the eastbound street, one well off the route, and Church Street as a mobile camera road.
    const cameras: Cameras = {
      cameras: () => [
        { id: 'fixed:1', kind: 'fixed', road: 'Church Street, between A and B', suburb: 'Parramatta', schoolZone: true, location: { lng: 151.003, lat: -33.8151 } },
        { id: 'red_light:2', kind: 'red_light', road: 'Elsewhere', suburb: 'Sydney', schoolZone: false, location: { lng: 151.2, lat: -33.9 } },
      ],
      mobileRoads: () => [{ street: 'Church St', suburbs: ['Parramatta'] }],
      load: async () => ({ from: { fixed: 'file', red_light: 'file', mobile: 'file' }, fixed: 1, redLight: 1, mobileRoads: 1, failures: [], ms: 0 }),
      status: () => null,
    };
    const suburbs = new SuburbIndex([
      { name: 'Schofields', state: 'NSW', postcode: '2762', location: { lng: 150.8801, lat: -33.7006 } },
      { name: 'Scholz', state: 'SA', postcode: '5000', location: { lng: 138.6, lat: -34.9 } },
      { name: 'Parramatta', state: 'NSW', postcode: '2150', location: { lng: 151.0, lat: -33.815 } },
    ]);
    app = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, cameras, suburbs });
  });
  afterAll(async () => app.close());

  const directions = (payload: object) => app.inject({ method: 'POST', url: '/api/v1/directions', payload });

  it('finds restaurants by name across Australia, asking Photon for eateries only', async () => {
    calls.length = 0;
    answer = (url) =>
      url.includes('osm_tag=amenity%3Arestaurant')
        ? Response.json({ features: [{ geometry: { type: 'Point', coordinates: [150.9205, -33.6915] }, properties: { name: 'Riverstone Thai', locality: 'Riverstone', state: 'New South Wales', countrycode: 'AU', osm_key: 'amenity', osm_value: 'restaurant', osm_type: 'N', osm_id: 123 } }] })
        : new Response('{}', { status: 500 });
    const response = await app.inject({ method: 'GET', url: '/api/v1/food/search?q=riverstone%20thai&lng=150.92&lat=-33.69' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual([{ id: 'osm:N123', name: 'Riverstone Thai', address: 'Riverstone NSW', location: { lng: 150.9205, lat: -33.6915 }, kind: 'restaurant' }]);
    const photon = calls.find((url) => url.includes('/api/?'))!;
    expect(photon).toContain('bbox=112');
    expect(photon).toContain('osm_tag=amenity%3Acafe');
    // The phone's position is rounded to about 1 km before it goes out.
    expect(photon).toContain('lon=150.92&lat=-33.69');
    // The answer is cached: a repeat question costs no call.
    const before = calls.length;
    await app.inject({ method: 'GET', url: '/api/v1/food/search?q=riverstone%20thai&lng=150.92&lat=-33.69' });
    expect(calls.length).toBe(before);
  });

  it('finds the restaurant through TomTom when OpenStreetMap cannot answer, and leaves OpenStreetMap alone after three refusals', async () => {
    const backed = await buildServer({ config: loadConfig({ DATA_MODE: 'live', TOMTOM_API_KEY: 'tt-key' }), store: new MemoryStore(), now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, cameras: null, suburbs: null });
    try {
      calls.length = 0;
      answer = (url) => {
        if (url.includes('/search/2/poiSearch/')) return Response.json({ results: [{ type: 'POI', id: 'p1', poi: { name: 'Honest Indian Restaurant', classifications: [{ code: 'RESTAURANT' }] }, address: { freeformAddress: 'Bella Vista NSW 2153, Australia', countryCode: 'AU' }, position: { lat: -33.73, lon: 150.95 } }] });
        if (url.includes('/api/?')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
        return new Response('{}', { status: 500 });
      };
      const response = await backed.inject({ method: 'GET', url: '/api/v1/food/search?q=honest&lng=150.92&lat=-33.69' });
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual([{ id: 'tt:p1', name: 'Honest Indian Restaurant', address: 'Bella Vista NSW 2153', location: { lng: 150.95, lat: -33.73 }, kind: 'restaurant' }]);
      expect(response.json().meta.notices.join(' ')).toContain('TomTom');
      // Two more refusals pause OpenStreetMap: the fourth search does not call it at all, and TomTom still answers.
      await backed.inject({ method: 'GET', url: '/api/v1/food/search?q=honest%20two&lng=150.92&lat=-33.69' });
      await backed.inject({ method: 'GET', url: '/api/v1/food/search?q=honest%20three&lng=150.92&lat=-33.69' });
      const before = calls.filter((url) => url.includes('/api/?')).length;
      expect(before).toBe(3);
      const fourth = await backed.inject({ method: 'GET', url: '/api/v1/food/search?q=honest%20four&lng=150.92&lat=-33.69' });
      expect(fourth.json().data).toHaveLength(1);
      expect(calls.filter((url) => url.includes('/api/?')).length).toBe(before);
      // The key never reaches an answer.
      expect(JSON.stringify(response.json())).not.toContain('tt-key');
    } finally {
      await backed.close();
    }
  });

  it('uses Google Places for restaurants when switched on, keyed and paid for, and falls back to OpenStreetMap when Google fails', async () => {
    const paid = await buildServer({
      config: loadConfig({ DATA_MODE: 'live', ENABLE_GOOGLE_PLACES: 'true', ENABLE_PAID_APIS: 'true', MONTHLY_API_BUDGET_AUD: '10', GOOGLE_MAPS_API_KEY: 'test-key' }),
      store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, cameras: null, suburbs: null,
    });
    try {
      calls.length = 0;
      answer = (url) =>
        url.startsWith('https://places.googleapis.com/')
          ? Response.json({ places: [{ id: 'ChIJ9', displayName: { text: 'Honest' }, formattedAddress: 'Bella Vista NSW 2153, Australia', location: { latitude: -33.73, longitude: 150.95 }, primaryType: 'indian_restaurant', types: ['indian_restaurant', 'restaurant'] }] })
          : new Response('{}', { status: 500 });
      const response = await paid.inject({ method: 'GET', url: '/api/v1/food/search?q=honest&lng=150.92&lat=-33.69' });
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual([{ id: 'g:ChIJ9', name: 'Honest', address: 'Bella Vista NSW 2153', location: { lng: 150.95, lat: -33.73 }, kind: 'indian_restaurant' }]);
      expect(response.json().meta.notices).toContain('Places to eat: Powered by Google. Ratings are Google\'s, when it gives one; no prices are shown.');
      expect(calls.some((url) => url.includes('photon') || url.includes('/api/?'))).toBe(false);
      // The usage table refusing the count (as a database does for a provider it has no row for) must not cost the answer.
      const refused = vi.spyOn(store, 'recordUsage').mockRejectedValue(new Error('violates foreign key constraint'));
      try {
        const counted = await paid.inject({ method: 'GET', url: '/api/v1/food/search?q=honest%20indian&lng=150.92&lat=-33.69' });
        expect(counted.statusCode).toBe(200);
        expect(counted.json().data[0]).toMatchObject({ id: 'g:ChIJ9', name: 'Honest' });
      } finally {
        refused.mockRestore();
      }
      // Google down: OpenStreetMap answers, and the paid call is recorded as a failure.
      calls.length = 0;
      answer = (url) =>
        url.startsWith('https://places.googleapis.com/')
          ? new Response('{}', { status: 500 })
          : Response.json({ features: [{ geometry: { type: 'Point', coordinates: [150.95, -33.73] }, properties: { name: 'Honest', locality: 'Bella Vista', state: 'New South Wales', countrycode: 'AU', osm_key: 'amenity', osm_value: 'restaurant', osm_type: 'N', osm_id: 5 } }] });
      const fallback = await paid.inject({ method: 'GET', url: '/api/v1/food/search?q=honest%20bella&lng=150.92&lat=-33.69' });
      expect(fallback.statusCode).toBe(200);
      expect(fallback.json().data[0]).toMatchObject({ id: 'osm:N5', name: 'Honest' });
      expect(fallback.json().meta.notices.join(' ')).toContain('OpenStreetMap');
    } finally {
      await paid.close();
    }
  });

  it('returns routes with live incidents on the way, and reuses the route for repeat requests', async () => {
    calls.length = 0;
    // The route, and the speed limits along each route from Valhalla's trace_attributes.
    answer = (url) => (url.includes('/trace_attributes') ? Response.json({ edges: [{ length: 0.4, speed_limit: 60 }, { length: 0.6, speed_limit: 80 }] }) : Response.json({ trip: TRIP, alternates: [{ trip: TRIP }] }));
    const payload = { from: { lng: 151.0, lat: -33.815 }, to: { lng: 151.01, lat: -33.81 } };
    const response = await directions(payload);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.routes[0].speedZones).toHaveLength(2);
    expect(body.data.routes[0].speedZones[0]).toMatchObject({ startMetres: 0, kmh: 60 });
    expect(calls.filter((url) => url.includes('/trace_attributes'))).toHaveLength(2);
    expect(body.meta).toMatchObject({ mode: 'live', containsSyntheticData: false });
    expect(body.data.routes).toHaveLength(2);
    expect(body.data.routes[0].incidents.map((item: { incident: TrafficIncident }) => item.incident.id)).toEqual(['on-route']);
    expect(body.meta.notices.join(' ')).toMatch(/OpenStreetMap/);
    const request = JSON.parse(new URL(calls[0]!).searchParams.get('json')!);
    expect(request).toMatchObject({ costing: 'auto', alternates: 2 });
    expect(request).not.toHaveProperty('costing_options');
    // The speed camera on the way, and the stretch on a mobile camera road, with the TfNSW credit.
    expect(body.data.routes[0].cameras).toHaveLength(1);
    expect(body.data.routes[0].cameras[0]).toMatchObject({ camera: { id: 'fixed:1', schoolZone: true }, metresAlongRoute: expect.any(Number) });
    expect(body.data.routes[0].cameraRoads).toEqual([{ street: 'Church St', suburbs: ['Parramatta'], metresAlongRoute: 0, lengthMetres: expect.any(Number) }]);
    expect(body.meta.notices.join(' ')).toMatch(/Transport for NSW/);

    // A new incident shows up on the next request even though the route itself comes from the cache.
    await store.saveIncidents('test-traffic', [incident('on-route', 151.005, -33.8151), incident('new', 151.0095, -33.8125)]);
    const again = (await directions(payload)).json();
    // Route and speed limits both come from the cache the second time.
    expect(calls).toHaveLength(3);
    expect(again.data.routes[0].incidents.map((item: { incident: TrafficIncident }) => item.incident.id)).toEqual(['on-route', 'new']);
    // Refresh asks the router again rather than reuse the last minute's answer.
    await directions({ ...payload, fresh: true });
    expect(calls).toHaveLength(6);
  });

  it('routes by distance when asked, keeps closures out, and gives walkers no camera warnings', async () => {
    calls.length = 0;
    answer = () => Response.json({ trip: TRIP });
    const shortest = await directions({ from: { lng: 151.0, lat: -33.815 }, to: { lng: 151.01, lat: -33.81 }, preference: 'shortest', avoid: [{ lng: 151.0075, lat: -33.815 }] });
    expect(shortest.statusCode).toBe(200);
    const request = JSON.parse(new URL(calls[0]!).searchParams.get('json')!);
    expect(request).toMatchObject({ costing_options: { auto: { shortest: true } }, exclude_locations: [{ lat: -33.815, lon: 151.0075 }] });

    const walk = (await directions({ from: { lng: 151.0, lat: -33.815 }, to: { lng: 151.01, lat: -33.81 }, mode: 'walk' })).json();
    expect(walk.data.routes[0].cameras).toEqual([]);
    expect(walk.data.routes[0].cameraRoads).toEqual([]);
    expect(walk.meta.notices.join(' ')).not.toMatch(/cameras/);

    const bad = await directions({ from: { lng: 151.0, lat: -33.815 }, to: { lng: 151.01, lat: -33.81 }, preference: 'scenic' });
    expect(bad.statusCode).toBe(400);
  });

  it('says plainly when there is no route', async () => {
    answer = () => Response.json({ error_code: 442, error: 'No path could be found for input' }, { status: 400 });
    const response = await directions({ from: { lng: 151.0, lat: -33.7 }, to: { lng: 151.02, lat: -33.7 }, mode: 'walk' });
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toMatchObject({ code: 'NO_ROUTE' });
    expect(response.json().error.message).toMatch(/walking/);
  });

  it('reports a routing service that does not answer', async () => {
    answer = () => {
      throw new TypeError('fetch failed');
    };
    const response = await directions({ from: { lng: 151.0, lat: -33.6 }, to: { lng: 151.02, lat: -33.6 } });
    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe('UPSTREAM_UNREACHABLE');
  });

  it('refuses places outside Australia', async () => {
    const response = await directions({ from: { lng: 2.35, lat: 48.85 }, to: { lng: 151.0, lat: -33.8 } });
    expect(response.statusCode).toBe(400);
  });

  it('finds places near the traveller without sending their exact position', async () => {
    calls.length = 0;
    answer = () => Response.json({ features: [{ geometry: { type: 'Point', coordinates: [151.0, -33.8] }, properties: { name: 'Parramatta Station', city: 'Parramatta', state: 'New South Wales', countrycode: 'AU', osm_value: 'station' } }] });
    const response = await app.inject({ method: 'GET', url: '/api/v1/places/search?q=parramatta%20station&lng=151.00123&lat=-33.81789' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual([{ name: 'Parramatta Station', address: 'Parramatta NSW', location: { lng: 151.0, lat: -33.8 }, kind: 'station' }]);
    const sent = new URL(calls[0]!);
    expect(sent.pathname).toBe('/api/');
    expect(sent.searchParams.get('lon')).toBe('151');
    expect(sent.searchParams.get('lat')).toBe('-33.82');
    expect(sent.searchParams.get('bbox')).toBe('112,-44.5,154.5,-9');
  });

  it('keeps room for the station named, and puts a place named for the words before one that has them in its address', () => {
    const at = (name: string, kind: string, extra: Partial<{ address: string; stopId: string; lng: number }> = {}) => ({ name, address: extra.address ?? 'NSW', location: { lng: extra.lng ?? 151, lat: -33.87 }, kind, ...(extra.stopId ? { stopId: extra.stopId } : {}) });
    const cafes = Array.from({ length: 14 }, (_, i) => at(`Cafe ${i}`, 'cafe', { address: '5 Town Hall Rd, Sydney NSW' }));
    const station = at('Town Hall Station', 'station', { stopId: '200070', lng: 151.4 });
    const ranked = bestMatchFirst([...cafes, station], 'town hall', { lng: 151, lat: -33.87 });
    expect(ranked[0]!.name).toBe('Town Hall Station');
    // Below the cut for any reason, a station named for the words still gets a place.
    const shown = topPlaces([...cafes, station], 'town hall', 12);
    expect(shown).toHaveLength(12);
    expect(shown.map((place) => place.name)).toContain('Town Hall Station');
  });

  it('asks the stations finder for the name without the word station', () => {
    expect(stopWords('Schofield station')).toBe('Schofield');
    expect(stopWords('schofields train station')).toBe('schofields');
    expect(stopWords('Central Stn')).toBe('Central');
    expect(stopWords('Station St Parramatta')).toBe('Station St Parramatta');
    expect(stopWords('station')).toBe('station');
    expect(stopWords('Wynyard')).toBe('Wynyard');
  });

  it('does not keep an answer with a source missing as the full answer', async () => {
    let clock = NOW;
    const server = await buildServer({ config: loadConfig({ DATA_MODE: 'live' }), store, now: () => clock, assistantUnderstander: null, fetch: fakeFetch, cameras: null, suburbs: new SuburbIndex([{ name: 'Schofields', state: 'NSW', postcode: '2762', location: { lng: 150.8801, lat: -33.7006 } }]) });
    const search = async () => (await server.inject({ method: 'GET', url: '/api/v1/places/search?q=schofields' })).json() as { data: Array<{ name: string }>; meta: { notices: string[] } };
    // The outside source fails: the suburb still comes back, marked as not everything.
    answer = () => new Response('busy', { status: 503 });
    const first = await search();
    expect(first.meta.notices).toContain(PLACES_PARTIAL_NOTICE);
    expect(first.data.map((place) => place.name)).toEqual(['Schofields']);
    // It recovers. For a short while the same answer is reused, and still says it is not everything.
    answer = () => Response.json({ features: [{ geometry: { type: 'Point', coordinates: [150.87, -33.7] }, properties: { name: 'Schofields Station', city: 'Schofields', state: 'New South Wales', countrycode: 'AU', osm_value: 'station' } }] });
    expect((await search()).meta.notices).toContain(PLACES_PARTIAL_NOTICE);
    // A minute on it is asked afresh, and the station is there: the failure was never kept as the answer.
    clock += 60_000;
    const later = await search();
    expect(later.data.map((place) => place.name)).toContain('Schofields Station');
    expect(later.meta.notices).not.toContain(PLACES_PARTIAL_NOTICE);
    await server.close();
  });

  it('answers suburbs from its own table at once, nearest first, with the postcode', async () => {
    calls.length = 0;
    // The outside services never answer: the suburbs still come back within the budget.
    answer = () => new Promise(() => undefined) as unknown as Response;
    const started = Date.now();
    const response = await app.inject({ method: 'GET', url: '/api/v1/places/search?q=sch&lng=151.0&lat=-33.8' });
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(response.statusCode).toBe(200);
    // The app is told that more may come, so it asks once more instead of keeping the suburbs alone.
    expect(response.json().meta.notices).toContain(PLACES_PARTIAL_NOTICE);
    expect(response.json().data).toEqual([
      { name: 'Schofields', address: 'NSW 2762', location: { lng: 150.8801, lat: -33.7006 }, kind: 'suburb' },
      { name: 'Scholz', address: 'SA 5000', location: { lng: 138.6, lat: -34.9 }, kind: 'suburb' },
    ]);
    // A postcode search works too.
    const byCode = await app.inject({ method: 'GET', url: '/api/v1/places/search?q=2150' });
    expect(byCode.json().data[0]).toMatchObject({ name: 'Parramatta', address: 'NSW 2150' });
  }, 10_000);

  it('shows a suburb once however many sources name it, and writes ACT places as ACT', () => {
    const table = { name: 'Schofields', address: 'NSW 2762', location: { lng: 150.8801, lat: -33.7006 }, kind: 'suburb' };
    const photon = { name: 'Schofields', address: 'Sydney NSW 2762', location: { lng: 150.8712, lat: -33.6972 }, kind: 'suburb' };
    const street = { name: 'Schofields', address: 'Rouse Hill NSW', location: { lng: 150.88, lat: -33.7 }, kind: 'street' };
    expect(mergePlaces([table], [photon, street]).map((p) => p.kind)).toEqual(['suburb', 'street']);
    const index = new SuburbIndex([{ name: 'Nicholls', state: 'ACT', postcode: '2913', location: { lng: 149.097, lat: -35.193 } }]);
    expect(withPostcode({ name: 'Schow Pl', address: 'Nicholls (ACT), NSW', location: { lng: 149.097, lat: -35.193 }, kind: 'street' }, index).address).toBe('Nicholls ACT 2913');
  });

  it('adds postcodes to Transport for NSW places and shows the TfNSW suburb only once', async () => {
    answer = (url) =>
      url.includes('stop_finder')
        ? Response.json({ locations: [{ id: 's', name: 'Schofields Station, Schofields', disassembledName: 'Schofields Station', type: 'stop', productClasses: [1], coord: [-33.6966, 150.8697], matchQuality: 900, parent: { name: 'Schofields' } }, { id: '2762', name: 'Schofields', type: 'suburb', coord: [-33.7, 150.88], matchQuality: 1000, isBest: true }] })
        : Response.json({ features: [] });
    const withKey = await buildServer({ config: loadConfig({ DATA_MODE: 'live', TFNSW_API_KEY: 'test-key' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, suburbs: new SuburbIndex([{ name: 'Schofields', state: 'NSW', postcode: '2762', location: { lng: 150.8801, lat: -33.7006 } }]) });
    const response = await withKey.inject({ method: 'GET', url: '/api/v1/places/search?q=schofields' });
    expect(response.json().data).toEqual([
      { name: 'Schofields', address: 'NSW 2762', location: { lng: 150.8801, lat: -33.7006 }, kind: 'suburb' },
      { name: 'Schofields Station', address: 'Schofields NSW 2762', location: { lng: 150.8697, lat: -33.6966 }, kind: 'station', stopId: 's', modes: ['train'] },
    ]);
    await withKey.close();
  });

  it('answers with the Transport for NSW places when OpenStreetMap is slow, nearest first', async () => {
    // Photon never answers; the TfNSW stop finder names Wynyard Station at once. A traveller in the
    // Sydney CBD gets the station before the Tasmanian town of the same name.
    answer = (url) =>
      url.includes('stop_finder')
        ? Response.json({ locations: [{ id: 'w', name: 'Wynyard Station, Sydney', disassembledName: 'Wynyard Station', type: 'stop', productClasses: [1, 5], coord: [-33.8659, 151.2057], matchQuality: 1000, isBest: true, parent: { name: 'Sydney' } }] })
        : (new Promise(() => undefined) as unknown as Response);
    const withKey = await buildServer({ config: loadConfig({ DATA_MODE: 'live', TFNSW_API_KEY: 'test-key' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, suburbs: new SuburbIndex([{ name: 'Wynyard', state: 'TAS', postcode: '7325', location: { lng: 145.73, lat: -40.99 } }, { name: 'Sydney', state: 'NSW', postcode: '2000', location: { lng: 151.21, lat: -33.87 } }]) });
    const started = Date.now();
    const response = await withKey.inject({ method: 'GET', url: '/api/v1/places/search?q=wynyard&lng=151.2&lat=-33.87' });
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(response.json().data).toEqual([
      { name: 'Wynyard Station', address: 'Sydney NSW 2000', location: { lng: 151.2057, lat: -33.8659 }, kind: 'station', stopId: 'w', modes: ['train', 'bus'] },
      { name: 'Wynyard', address: 'TAS 7325', location: { lng: 145.73, lat: -40.99 }, kind: 'suburb' },
    ]);
    // Without a position, the order is the sources' own.
    const anywhere = await withKey.inject({ method: 'GET', url: '/api/v1/places/search?q=wynyard' });
    expect(anywhere.json().data.map((place: { name: string }) => place.name)).toEqual(['Wynyard', 'Wynyard Station']);
    await withKey.close();
  }, 10_000);

  it('finds any business in Australia through Google Places when it is on, and puts the business named first', async () => {
    // Transport for NSW fuzzily offers Kogarah for "koala living"; Google knows the shops; the one named for the words typed leads.
    answer = (url) =>
      url.includes('stop_finder')
        ? Response.json({ locations: [{ id: '2217', name: 'Kogarah', type: 'suburb', coord: [-33.96, 151.13], matchQuality: 500 }] })
        : url.includes('places.googleapis.com')
          ? Response.json({ places: [
              { id: 'g1', displayName: { text: 'Koala Living' }, formattedAddress: 'Camden Valley Way, Casula NSW 2170, Australia', location: { latitude: -33.95, longitude: 150.9 }, primaryType: 'furniture_store' },
              { id: 'g2', displayName: { text: 'Koala Living Auburn' }, formattedAddress: '300 Parramatta Rd, Auburn NSW 2144, Australia', location: { latitude: -33.85, longitude: 151.03 }, primaryType: 'furniture_store' },
            ] })
          : Response.json({ features: [{ geometry: { type: 'Point', coordinates: [151.1, -33.9] }, properties: { name: 'SOL Living Cafe', locality: 'Vaucluse', state: 'New South Wales', countrycode: 'AU', osm_key: 'amenity', osm_value: 'cafe', osm_type: 'N', osm_id: 5 } }] });
    const google = new GooglePlaces({ apiKey: 'test-key', monthlySearches: 100, fetch: fakeFetch, now: () => NOW });
    const withGoogle = await buildServer({ config: loadConfig({ DATA_MODE: 'live', TFNSW_API_KEY: 'test-key', ENABLE_PAID_APIS: 'true', MONTHLY_API_BUDGET_AUD: '20', ENABLE_GOOGLE_PLACES: 'true', GOOGLE_MAPS_API_KEY: 'test-key' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, suburbs: new SuburbIndex([]), googlePlaces: google });
    const response = await withGoogle.inject({ method: 'GET', url: '/api/v1/places/search?q=koala%20living&lng=151.0&lat=-33.815' });
    expect(response.json().data.map((place: { name: string; kind: string }) => `${place.name} (${place.kind})`)).toEqual(['Koala Living Auburn (furniture_store)', 'Koala Living (furniture_store)', 'Kogarah (suburb)', 'SOL Living Cafe (cafe)']);
    expect(response.json().meta.notices[0]).toContain('Powered by Google');
    // Two letters never reach Google: the allowance is for names.
    calls.length = 0;
    await withGoogle.inject({ method: 'GET', url: '/api/v1/places/search?q=ko' });
    expect(calls.some((url) => url.includes('places.googleapis.com'))).toBe(false);
    await withGoogle.close();
  });

  it('routes with Google first when it is switched on, and with the free router when Google refuses', async () => {
    const googleAnswer = { routes: [{ distanceMeters: 150, duration: '30s', travelAdvisory: { tollInfo: { estimatedPrice: [{ currencyCode: 'AUD', units: '4', nanos: 250000000 }] } }, legs: [{ distanceMeters: 150, duration: '30s', steps: [{ distanceMeters: 150, staticDuration: '30s', polyline: { encodedPolyline: "~_ulE_w{w[fEgE" }, navigationInstruction: { maneuver: 'DEPART', instructions: 'Head north on Tower Ct' } }] }] }] };
    let googleWorks = true;
    answer = (url) => (url.includes('routes.googleapis.com') ? (googleWorks ? Response.json(googleAnswer) : Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 })) : Response.json({ trip: TRIP }));
    const routes = new GoogleRoutes({ apiKey: 'test-key', monthlyRequests: 100, fetch: fakeFetch, now: () => NOW });
    const withGoogle = await buildServer({ config: loadConfig({ DATA_MODE: 'live', ENABLE_PAID_APIS: 'true', MONTHLY_API_BUDGET_AUD: '20', GOOGLE_MAPS_API_KEY: 'test-key' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, googlePlaces: null, googleRoutes: routes });
    calls.length = 0;
    const fromGoogle = (await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 150.88, lat: -33.7 }, to: { lng: 150.881, lat: -33.701 } } })).json();
    expect(fromGoogle.data.routes[0]).toMatchObject({ distanceMetres: 150, durationSeconds: 30 });
    expect(fromGoogle.data.routes[0].steps[0].instruction).toBe('Head north on Tower Ct.');
    expect(fromGoogle.meta.notices[0]).toContain('Powered by Google');
    expect(fromGoogle.meta.notices[0]).toContain('live traffic');
    expect(fromGoogle.data.routes[0].toll).toEqual({ kind: 'estimated', aud: 4.25 });
    expect(fromGoogle.meta.notices.some((notice: string) => notice.startsWith('Tolls:'))).toBe(true);
    expect(calls.some((url) => url.includes('/route?json='))).toBe(false);
    // Keeping off tolls is its own answer: nothing is priced, and the cache keeps the two apart.
    const noTolls = (await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 150.88, lat: -33.7 }, to: { lng: 150.881, lat: -33.701 }, tolls: 'avoid' } })).json();
    expect(noTolls.data.routes[0].toll).toBeUndefined();
    // A closure to keep away from that Google's only route runs through: the free router, which can avoid it, answers.
    const onRoute = fromGoogle.data.routes[0].geometry[0];
    calls.length = 0;
    const around = (await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 150.88, lat: -33.7 }, to: { lng: 150.881, lat: -33.701 }, avoid: [{ lng: onRoute[0], lat: onRoute[1] }] } })).json();
    expect(around.meta.notices[0]).toMatch(/OpenStreetMap/);
    expect(calls.some((url) => url.includes('/route?json=') && url.includes('exclude_locations'))).toBe(true);
    // A closure well away from the route changes nothing.
    const far = (await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 150.88, lat: -33.7 }, to: { lng: 150.881, lat: -33.701 }, avoid: [{ lng: 150.9, lat: -33.72 }] } })).json();
    expect(far.meta.notices[0]).toContain('Powered by Google');
    // Google refuses: the free router answers, and its credit is shown.
    googleWorks = false;
    const fromOsm = (await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 151.0, lat: -33.815 }, to: { lng: 151.01, lat: -33.81 } } })).json();
    expect(fromOsm.data.routes).toHaveLength(1);
    expect(fromOsm.meta.notices[0]).toMatch(/OpenStreetMap/);
    expect(fromOsm.meta.notices.some((notice: string) => notice.startsWith('Tolls:'))).toBe(false);
    // Google refuses and the free router cannot be reached: the answer says it is Google's key setting.
    answer = (url) => (url.includes('routes.googleapis.com') ? Response.json({ error: { status: 'PERMISSION_DENIED', message: 'Requests are blocked.' } }, { status: 403 }) : Promise.reject(new TypeError('fetch failed')));
    const both = await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 151.02, lat: -33.82 }, to: { lng: 151.03, lat: -33.81 } } });
    expect(both.statusCode).toBe(503);
    expect(both.json().error.code).toBe('GOOGLE_ROUTES_REFUSED');
    expect(both.json().error.message).toMatch(/Routes API/);
    // Google refuses and Valhalla is down, but OSRM answers: directions still work, credited to OSRM.
    const osrmRoute = { distance: 1500, duration: 180, geometry: { coordinates: [[151.04, -33.82], [151.045, -33.815], [151.05, -33.81]] }, legs: [{ distance: 1500, duration: 180, steps: [
      { distance: 800, duration: 90, name: 'Church Street', geometry: { coordinates: [[151.04, -33.82], [151.045, -33.815]] }, maneuver: { type: 'depart' } },
      { distance: 700, duration: 90, name: 'George Street', geometry: { coordinates: [[151.045, -33.815], [151.05, -33.81]] }, maneuver: { type: 'turn', modifier: 'right' } },
      { distance: 0, duration: 0, name: '', geometry: { coordinates: [[151.05, -33.81]] }, maneuver: { type: 'arrive' } },
    ] }] };
    const osrmCalls: string[] = [];
    answer = (url) => {
      if (url.includes('routes.googleapis.com')) return Response.json({ error: { status: 'PERMISSION_DENIED', message: 'Requests are blocked.' } }, { status: 403 });
      if (url.includes('routing.openstreetmap.de/routed-car')) {
        osrmCalls.push(url);
        return Response.json({ code: 'Ok', routes: [osrmRoute] });
      }
      return Promise.reject(new TypeError('fetch failed'));
    };
    const viaOsrm = await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 151.04, lat: -33.82 }, to: { lng: 151.05, lat: -33.81 }, tolls: 'avoid' } });
    expect(viaOsrm.statusCode).toBe(200);
    const routed = viaOsrm.json();
    expect(routed.meta.notices[0]).toMatch(/OSRM/);
    expect(routed.data.routes[0].distanceMetres).toBe(1500);
    expect(routed.data.routes[0].steps.map((step: { instruction: string; type: number }) => [step.type, step.instruction])).toEqual([[1, 'Head off on Church Street.'], [10, 'Turn right onto George Street.'], [4, 'You have arrived at your destination.']]);
    expect(routed.data.routes[0].geometry).toHaveLength(3);
    expect(osrmCalls[0]).toContain('exclude=toll');
    await withGoogle.close();
  });

  it('adds a back-streets route when live traffic jams the main road, and logs why it asked without saying where', async () => {
    const encode = (points: Array<[number, number]>): string => {
      let out = '';
      let lastLat = 0;
      let lastLng = 0;
      const one = (value: number) => {
        let v = value < 0 ? ~(value << 1) : value << 1;
        while (v >= 0x20) {
          out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
          v >>= 5;
        }
        out += String.fromCharCode(v + 63);
      };
      for (const [lng, lat] of points) {
        const la = Math.round(lat * 1e5);
        const ln = Math.round(lng * 1e5);
        one(la - lastLat);
        one(ln - lastLng);
        lastLat = la;
        lastLng = ln;
      }
      return out;
    };
    const body = (points: Array<[number, number]>, duration: number, clear: number) => ({
      distanceMeters: 2000,
      duration: `${duration}s`,
      staticDuration: `${clear}s`,
      legs: [{ distanceMeters: 2000, duration: `${duration}s`, steps: [{ distanceMeters: 2000, staticDuration: `${clear}s`, polyline: { encodedPolyline: encode(points) }, navigationInstruction: { maneuver: 'DEPART', instructions: 'Head east' } }] }],
    });
    const main = body([[150.88, -33.7], [150.89, -33.7], [150.9, -33.7]], 1500, 900);
    const side = body([[150.88, -33.7], [150.88, -33.69], [150.89, -33.69], [150.9, -33.69], [150.9, -33.7]], 1600, 1500);
    const asked: Array<Record<string, unknown>> = [];
    const googleFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      asked.push(sent);
      const modifiers = sent.routeModifiers as { avoidHighways?: boolean } | undefined;
      return Response.json({ routes: [modifiers?.avoidHighways ? side : main] });
    }) as typeof fetch;
    answer = () => Response.json({});
    const routes = new GoogleRoutes({ apiKey: 'test-key', monthlyRequests: 100, fetch: googleFetch, now: () => NOW });
    const withGoogle = await buildServer({ config: loadConfig({ DATA_MODE: 'live', ENABLE_PAID_APIS: 'true', MONTHLY_API_BUDGET_AUD: '20', GOOGLE_MAPS_API_KEY: 'test-key', ENABLE_GOOGLE_TOLLS: 'false' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch, googlePlaces: null, googleRoutes: routes });
    const found = (await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 150.88, lat: -33.7 }, to: { lng: 150.9, lat: -33.7 }, heading: 95, purpose: 'recheck' } })).json();
    expect(found.data.routes).toHaveLength(2);
    expect(found.data.routes[0]).toMatchObject({ durationSeconds: 1500, trafficDelaySeconds: 600 });
    expect(found.data.routes[1]).toMatchObject({ durationSeconds: 1600, trafficDelaySeconds: 100, backStreets: true });
    expect(asked).toHaveLength(2);
    expect(asked[0]).toMatchObject({ origin: { location: { heading: 95 } } });
    expect(asked[1]).toMatchObject({ routeModifiers: { avoidHighways: true }, computeAlternativeRoutes: false });
    // A reroute (no alternatives) never makes the extra ask.
    asked.length = 0;
    await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 150.881, lat: -33.7 }, to: { lng: 150.9, lat: -33.7 }, alternatives: false, purpose: 'reroute' } });
    expect(asked).toHaveLength(1);
    // An unknown purpose is refused.
    expect((await withGoogle.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 150.88, lat: -33.7 }, to: { lng: 150.9, lat: -33.7 }, purpose: 'spy' } })).statusCode).toBe(400);
    await withGoogle.close();
  });

  it('scores a place by how well its name answers what was typed', () => {
    const place = (name: string) => ({ name, address: '', location: { lng: 151, lat: -33.9 }, kind: null });
    expect(matchScore(place('Koala Living'), 'koala living')).toBe(3);
    expect(matchScore(place('Koala Living Auburn'), 'Koala living')).toBe(2);
    expect(matchScore(place('SOL Living Cafe'), 'koala living')).toBe(0);
    expect(matchScore(place('Living Koala Gallery'), 'koala liv')).toBe(1);
    expect(matchScore({ name: 'Koala Living', address: 'Hollinsworth Rd, Marsden Park NSW 2765' }, 'koala living marsden park')).toBe(1);
    expect(matchScore({ name: 'Koala Living', address: 'Camden Valley Way, Casula NSW 2170' }, 'koala living marsden park')).toBe(0);
    expect(matchScore(place('Kogarah'), 'koala living')).toBe(0);
    expect(bestMatchFirst([place('Kogarah'), place('Koala Living')], 'koala living').map((p) => p.name)).toEqual(['Koala Living', 'Kogarah']);
    // Within the matched band the order stays: the nearer Wynyard Station before the exact-named Wynyard, TAS.
    expect(bestMatchFirst([place('Wynyard Station'), place('Wynyard')], 'wynyard').map((p) => p.name)).toEqual(['Wynyard Station', 'Wynyard']);
    // With a position, the matches come nearest first: from Parramatta the Auburn store before Casula, whatever order Google gave.
    const casula = { ...place('Koala Living'), address: 'Casula NSW 2170', location: { lng: 150.9, lat: -33.95 } };
    const auburn = { ...place('Koala Living Auburn'), address: 'Auburn NSW 2144', location: { lng: 151.03, lat: -33.85 } };
    expect(bestMatchFirst([casula, auburn, place('Kogarah')], 'koala living', { lng: 151.0, lat: -33.815 }).map((p) => p.name)).toEqual(['Koala Living Auburn', 'Koala Living', 'Kogarah']);
    expect(bestMatchFirst([place('Kogarah'), place('Hurstville')], 'ko').map((p) => p.name)).toEqual(['Kogarah', 'Hurstville']);
  });

  it('puts places within reach of the traveller first', () => {
    const tas = { name: 'Wynyard', address: 'TAS 7325', location: { lng: 145.73, lat: -40.99 }, kind: 'suburb' };
    const station = { name: 'Wynyard Station', address: 'Sydney NSW 2000', location: { lng: 151.2057, lat: -33.8659 }, kind: 'station' };
    expect(nearFirst([tas, station], { lng: 151.2, lat: -33.87 })).toEqual([station, tas]);
    expect(nearFirst([tas, station], null)).toEqual([tas, station]);
  });

  it('is switched off with ENABLE_ROUTING=false', async () => {
    const off = await buildServer({ config: loadConfig({ ENABLE_ROUTING: 'false' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch });
    const response = await off.inject({ method: 'POST', url: '/api/v1/directions', payload: { from: { lng: 151.0, lat: -33.815 }, to: { lng: 151.01, lat: -33.81 } } });
    expect(response.statusCode).toBe(503);
    await off.close();
  });
});

describe('Google Places as the default source', () => {
  const at = (lng: number, lat: number) => ({ lng, lat });
  it('puts Google first, drops the same place from the others, and keeps the TfNSW stop id and modes', () => {
    const google = [
      { name: 'Koala Living Marsden Park', address: 'Marsden Park NSW 2765', location: at(150.835, -33.698), kind: 'furniture_store' },
      { name: 'Schofields', address: 'Schofields NSW 2762', location: at(150.8697, -33.6966), kind: 'train_station' },
    ];
    const others = [
      { name: 'Schofields Station', address: 'Schofields NSW 2762', location: at(150.8698, -33.6965), kind: 'station', stopId: '276220', modes: ['train', 'bus'] },
      { name: 'Schofields Rd', address: 'Rouse Hill NSW 2155', location: at(150.9, -33.68), kind: 'street' },
    ];
    const merged = googleFirst(google, others);
    expect(merged.map((place) => place.name)).toEqual(['Koala Living Marsden Park', 'Schofields', 'Schofields Rd']);
    expect(merged[1]).toMatchObject({ stopId: '276220', kind: 'station', modes: ['train', 'bus'] });
    // The inputs are not changed.
    expect(google[1]).not.toHaveProperty('stopId');
  });

  it('answers with the other sources alone when Google gives nothing', () => {
    const others = [{ name: 'Wynyard Station', address: 'Sydney NSW 2000', location: at(151.2057, -33.8659), kind: 'station' }];
    expect(googleFirst([], others)).toEqual(others);
  });
});

describe('lane guidance from the router', () => {
  // Valhalla's bits: through 2, left 8, right 64, none 1.
  it('reads the arrows and which lanes to use, left to right', () => {
    expect(lanesFromValhalla([{ directions: 8, active: 8 }, { directions: 8 | 2, valid: 8 }, { directions: 2 }, { directions: 64 }])).toEqual([
      { arrows: ['left'], use: 'take', go: 'left' },
      { arrows: ['left', 'through'], use: 'ok', go: 'left' },
      { arrows: ['through'], use: 'no', go: null },
      { arrows: ['right'], use: 'no', go: null },
    ]);
  });
  it('gives nothing when the lanes would not help', () => {
    expect(lanesFromValhalla(undefined)).toBeNull();
    expect(lanesFromValhalla([{ directions: 2, active: 2 }])).toBeNull();
    expect(lanesFromValhalla([{ directions: 2 }, { directions: 2 }])).toBeNull();
    expect(lanesFromValhalla([{ directions: 2, active: 2 }, { directions: 2, valid: 2 }])).toBeNull();
  });
  it('asks for lanes on a drive only, and puts them on the step', () => {
    expect(valhallaRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 0)).toMatchObject({ turn_lanes: true });
    expect(valhallaRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'cycle', 0)).not.toHaveProperty('turn_lanes');
    const withLanes = { ...TRIP, legs: [{ ...TRIP.legs[0]!, maneuvers: TRIP.legs[0]!.maneuvers.map((maneuver, index) => (index === 1 ? { ...maneuver, lanes: [{ directions: 2 }, { directions: 64, active: 64 }] } : maneuver)) }] };
    expect(routeFromTrip(withLanes, 'drive').steps[1]!.lanes).toEqual([{ arrows: ['through'], use: 'no', go: null }, { arrows: ['right'], use: 'take', go: 'right' }]);
    expect(routeFromTrip(withLanes, 'walk').steps[1]!.lanes).toBeUndefined();
    expect(routeFromTrip(TRIP, 'drive').steps.every((step) => step.lanes === undefined)).toBe(true);
  });
  it("puts a matched trace's lanes on another router's step at the same place only", () => {
    const route = routeFromTrip(TRIP, 'drive');
    const trace = { trip: { ...TRIP, legs: [{ ...TRIP.legs[0]!, maneuvers: TRIP.legs[0]!.maneuvers.map((maneuver, index) => (index === 1 ? { ...maneuver, lanes: [{ directions: 2 }, { directions: 64, active: 64 }] } : maneuver)) }] } };
    const laned = withTracedLanes(route.steps, route.geometry, trace);
    expect(laned[1]!.lanes).toHaveLength(2);
    expect(laned.filter((step) => step.lanes)).toHaveLength(1);
    // The same trace against a line somewhere else matches nothing.
    const moved = route.geometry.map(([lng, lat]) => [lng + 0.01, lat] as [number, number]);
    expect(withTracedLanes(route.steps, moved, trace).some((step) => step.lanes)).toBe(false);
    // A step turning the other way keeps no lanes.
    const other = route.steps.map((step, index) => (index === 1 ? { ...step, type: side(step.type) === 'right' ? 15 : 10 } : step));
    const flipped = { trip: { ...trace.trip, legs: [{ ...trace.trip.legs[0]!, maneuvers: trace.trip.legs[0]!.maneuvers.map((maneuver, index) => (index === 1 ? { ...maneuver, type: side(route.steps[1]!.type) === 'right' ? 10 : 15 } : maneuver)) }] } };
    expect(withTracedLanes(other, route.geometry, flipped).some((step) => step.lanes)).toBe(false);
    expect(laneTraceRequest(route.geometry)).toMatchObject({ costing: 'auto', shape_match: 'map_snap', turn_lanes: true });
  });
});
const side = (type: number) => ([9, 10, 11, 12, 18, 20, 23].includes(type) ? 'right' : 'left');
