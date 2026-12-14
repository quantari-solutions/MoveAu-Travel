import { describe, expect, it } from 'vitest';
import { audOf, GoogleRoutes, googleRoutesRequest, maneuverType, oneLine, routesFromGoogle, seconds, streetOf, tollOf, type GoogleRoutesResponse } from '../src/google-routes';

const STEP_A = "~_ulE_w{w[fEgE";
const STEP_B = "ffulEg}{w[?oK";

const answer: GoogleRoutesResponse = {
  routes: [
    {
      distanceMeters: 320,
      duration: '61s',
      legs: [
        {
          distanceMeters: 320,
          duration: '61s',
          steps: [
            { distanceMeters: 140, staticDuration: '25s', polyline: { encodedPolyline: STEP_A }, navigationInstruction: { maneuver: 'DEPART', instructions: 'Head north on Tower Ct' } },
            { distanceMeters: 180, staticDuration: '36s', polyline: { encodedPolyline: STEP_B }, navigationInstruction: { maneuver: 'TURN_RIGHT', instructions: 'Turn right onto Aerodrome Dr\nDestination will be on the left' } },
          ],
        },
      ],
    },
    { distanceMeters: 300, duration: '90s', legs: [{ distanceMeters: 300, duration: '90s', steps: [{ distanceMeters: 300, staticDuration: '90s', polyline: { encodedPolyline: STEP_A }, navigationInstruction: { maneuver: 'DEPART', instructions: 'Head north' } }] }] },
  ],
};

describe('Google directions', () => {
  it('turns a Google route into the app route: one line, steps with their stretch, and an arrival step', () => {
    const [route] = routesFromGoogle(answer, 'drive');
    expect(route).toMatchObject({ mode: 'drive', distanceMetres: 320, durationSeconds: 61 });
    expect(route!.geometry).toHaveLength(3);
    expect(route!.geometry[0]![0]).toBeCloseTo(150.88, 4);
    expect(route!.steps.map((step) => [step.type, step.startIndex, step.endIndex])).toEqual([[1, 0, 1], [10, 1, 2], [4, 2, 2]]);
    expect(route!.steps[1]).toMatchObject({ instruction: 'Turn right onto Aerodrome Dr. Destination will be on the left.', spokenBefore: 'Turn right onto Aerodrome Dr. Destination will be on the left.', streetNames: ['Aerodrome Dr'], distanceMetres: 180, durationSeconds: 36 });
    expect(route!.legs).toBeUndefined();
  });

  it('puts the shortest first when asked, and reads Google numbers and words', () => {
    expect(routesFromGoogle(answer, 'drive', 'shortest').map((route) => route.distanceMetres)).toEqual([300, 320]);
    expect(seconds('123s')).toBe(123);
    expect(seconds(undefined)).toBe(0);
    expect(maneuverType('TURN_LEFT')).toBe(15);
    expect(maneuverType('ROUNDABOUT_LEFT')).toBe(26);
    expect(maneuverType('SOMETHING_NEW')).toBe(8);
    expect(oneLine('Turn left\nThen right.')).toBe('Turn left. Then right.');
    expect(streetOf('Continue straight.')).toEqual([]);
  });

  it('asks for Essentials only: no traffic, stops as intermediates, alternatives without stops', () => {
    const plain = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2);
    expect(plain).toMatchObject({ travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE', computeAlternativeRoutes: true, regionCode: 'au', units: 'METRIC' });
    const withStop = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { via: [{ lng: 151.05, lat: -33.85 }] });
    expect(withStop).toMatchObject({ computeAlternativeRoutes: false, intermediates: [{ location: { latLng: { latitude: -33.85, longitude: 151.05 } } }] });
    expect(googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'walk', 0)).not.toHaveProperty('routingPreference');
  });

  it('routes drivers on live traffic for leaving now when asked, and on typical times otherwise', () => {
    const live = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { liveTraffic: true, departAt: new Date('2026-12-14T01:00:00Z') });
    expect(live).toMatchObject({ routingPreference: 'TRAFFIC_AWARE_OPTIMAL', departureTime: '2026-12-14T01:00:00.000Z' });
    expect(googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { liveTraffic: false })).toMatchObject({ routingPreference: 'TRAFFIC_UNAWARE' });
    expect(googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'walk', 0, { liveTraffic: true })).not.toHaveProperty('departureTime');
  });

  it('asks Google to price tolls for an Australian tag, or to keep off toll roads, and never claims a toll it was not told', () => {
    const priced = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { tolls: 'allow', tollPrices: true });
    expect(priced).toMatchObject({ extraComputations: ['TOLLS'], routeModifiers: { tollPasses: ['AU_ETOLL_TAG', 'AU_EWAY_TAG', 'AU_LINKT'] } });
    const avoided = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { tolls: 'avoid', tollPrices: true });
    expect(avoided).toMatchObject({ routeModifiers: { avoidTolls: true } });
    expect(avoided).not.toHaveProperty('extraComputations');
    expect(googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'walk', 0, { tolls: 'allow', tollPrices: true })).not.toHaveProperty('extraComputations');
    // Money: units and nanos, Australian dollars only.
    expect(audOf({ currencyCode: 'AUD', units: '12', nanos: 500000000 })).toBe(12.5);
    expect(audOf({ currencyCode: 'USD', units: '3' })).toBeNull();
    const tolled = { travelAdvisory: { tollInfo: { estimatedPrice: [{ currencyCode: 'AUD', units: '8', nanos: 170000000 }] } } };
    expect(tollOf(tolled, true)).toEqual({ kind: 'estimated', aud: 8.17 });
    expect(tollOf({ travelAdvisory: { tollInfo: {} } }, true)).toEqual({ kind: 'tolled' });
    expect(tollOf({}, true)).toEqual({ kind: 'none' });
    expect(tollOf(tolled, false)).toBeUndefined();
    // Through the route: priced routes carry the toll, unpriced ones say nothing.
    const withToll: GoogleRoutesResponse = { routes: [{ ...answer.routes![0]!, ...tolled }] };
    expect(routesFromGoogle(withToll, 'drive', 'fastest', true)[0]!.toll).toEqual({ kind: 'estimated', aud: 8.17 });
    expect(routesFromGoogle(withToll, 'drive', 'fastest', false)[0]!.toll).toBeUndefined();
  });

  it('counts every call against the monthly cap, and says why Google refused without the key', async () => {
    const logged: Array<Record<string, unknown>> = [];
    let reply = () => Response.json(answer);
    const google = new GoogleRoutes({ apiKey: 'test-key', monthlyRequests: 2, fetch: (async () => reply()) as typeof fetch, log: (event) => logged.push(event) });
    expect(await google.routes({ lng: 150.88, lat: -33.7 }, { lng: 150.883, lat: -33.701 }, 'drive', 2)).toHaveLength(2);
    reply = () => Response.json({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'API_KEY_SERVICE_BLOCKED' }] } }, { status: 403 });
    await expect(google.routes({ lng: 150.88, lat: -33.7 }, { lng: 150.883, lat: -33.701 }, 'drive', 2)).rejects.toMatchObject({ status: 403, code: 'API_KEY_SERVICE_BLOCKED' });
    await expect(google.routes({ lng: 150.88, lat: -33.7 }, { lng: 150.883, lat: -33.701 }, 'drive', 2)).rejects.toMatchObject({ code: 'MonthlyCapReached' });
    expect(google.usage()).toMatchObject({ requests: 2, limit: 2 });
    expect(JSON.stringify(logged)).not.toContain('test-key');
  });
});
