import { describe, expect, it } from 'vitest';
import { audOf, backStreetsWorth, GoogleRoutes, googleRoutesRequest, jammed, sharedShare, maneuverType, oneLine, routesFromGoogle, seconds, streetOf, tollOf, type GoogleRoutesResponse, quotaResumesAt } from '../src/google-routes';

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
  it('starts the route the way the car faces, keeps off motorways when asked, and reads the traffic delay', () => {
    const asked = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 0, { heading: 450.4, avoidHighways: true, tolls: 'avoid' });
    expect(asked).toMatchObject({ origin: { location: { latLng: { latitude: -33.8, longitude: 151 }, heading: 90 } }, routeModifiers: { avoidTolls: true, avoidHighways: true } });
    const priced = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { tolls: 'allow', tollPrices: true, avoidHighways: true });
    expect(priced).toMatchObject({ routeModifiers: { tollPasses: ['AU_ETOLL_TAG', 'AU_EWAY_TAG', 'AU_LINKT'], avoidHighways: true }, extraComputations: ['TOLLS'] });
    expect(googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2)).not.toHaveProperty('routeModifiers');
    const [route] = routesFromGoogle({ routes: [{ ...answer.routes![0]!, duration: '900s', staticDuration: '600s' }] }, 'drive');
    expect(route!.trafficDelaySeconds).toBe(300);
    // No static time: the delay is unknown, never zero.
    expect(routesFromGoogle(answer, 'drive')[0]!.trafficDelaySeconds).toBeUndefined();
  });

  it('calls a road jammed the way a driver would, and keeps a back-streets route only when it is different and not much slower', () => {
    expect(jammed({ durationSeconds: 1500, trafficDelaySeconds: 300 })).toBe(true);
    expect(jammed({ durationSeconds: 900, trafficDelaySeconds: 150 })).toBe(true); // a sixth of a 12.5 min trip
    expect(jammed({ durationSeconds: 3600, trafficDelaySeconds: 200 })).toBe(false);
    expect(jammed({ durationSeconds: 600, trafficDelaySeconds: 100 })).toBe(false); // under two minutes
    expect(jammed({ durationSeconds: 1500 })).toBe(false);
    const main: Array<[number, number]> = [[150.88, -33.7], [150.89, -33.7], [150.9, -33.7]];
    const side: Array<[number, number]> = [[150.88, -33.7], [150.88, -33.69], [150.89, -33.69], [150.9, -33.69], [150.9, -33.7]];
    expect(sharedShare(main, main)).toBe(1);
    expect(sharedShare(main, side)).toBeLessThan(0.5);
    expect(backStreetsWorth({ durationSeconds: 1600, geometry: side }, [{ durationSeconds: 1500, geometry: main }])).toBe(true);
    expect(backStreetsWorth({ durationSeconds: 1900, geometry: side }, [{ durationSeconds: 1500, geometry: main }])).toBe(false);
    expect(backStreetsWorth({ durationSeconds: 1400, geometry: main }, [{ durationSeconds: 1500, geometry: main }])).toBe(false);
  });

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
    const now = Date.parse('2026-12-14T00:30:00Z');
    const live = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { liveTraffic: true, departAt: new Date('2026-12-14T01:00:00Z') }, now);
    expect(live).toMatchObject({ routingPreference: 'TRAFFIC_AWARE_OPTIMAL', departureTime: '2026-12-14T01:00:00.000Z' });
    // Leaving now: no time is sent, since one stamped here is already past when Google reads it, and Google refuses it.
    const leavingNow = googleRoutesRequest({ lng: 151, lat: -33.8 }, { lng: 151.1, lat: -33.9 }, 'drive', 2, { liveTraffic: true, departAt: new Date(now) }, now);
    expect(leavingNow).toMatchObject({ routingPreference: 'TRAFFIC_AWARE_OPTIMAL' });
    expect(leavingNow).not.toHaveProperty('departureTime');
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

  it('stops asking Google once its daily quota is used up, until midnight Pacific Time, and gives a per-minute refusal a minute', async () => {
    // 04:35 UTC on 23 December is 8:35 pm on the 22nd in Los Angeles: 3 h 25 min to midnight there, plus a minute.
    const at = Date.parse('2026-12-23T04:35:00.000Z');
    expect(quotaResumesAt("Quota exceeded for quota metric 'ComputeRoutes per request quota' and limit 'ComputeRoutes per request quota per day' of service", at) - at).toBe((3 * 60 + 25 + 1) * 60_000);
    expect(quotaResumesAt("limit 'ComputeRoutes per minute'", at) - at).toBe(60_000);
    expect(quotaResumesAt(undefined, at) - at).toBe(60_000);

    let now = at;
    let asked = 0;
    const logged: Array<Record<string, unknown>> = [];
    let reply = () => Response.json({ error: { status: 'RESOURCE_EXHAUSTED', message: "limit 'Directions per request quota per day' of service 'routes.googleapis.com'", details: [{ reason: 'RATE_LIMIT_EXCEEDED' }] } }, { status: 429 });
    const google = new GoogleRoutes({ apiKey: 'test-key', monthlyRequests: 100, fetch: (async () => { asked += 1; return reply(); }) as typeof fetch, now: () => now, log: (event) => logged.push(event) });
    const ask = () => google.routes({ lng: 150.88, lat: -33.7 }, { lng: 150.883, lat: -33.701 }, 'drive', 2);
    await expect(ask()).rejects.toMatchObject({ status: 429, code: 'RATE_LIMIT_EXCEEDED' });
    // Paused: the next requests go straight to the other routers, with no call to Google and nothing counted.
    await expect(ask()).rejects.toMatchObject({ code: 'QuotaPaused' });
    now += 3 * 3_600_000;
    await expect(ask()).rejects.toMatchObject({ code: 'QuotaPaused' });
    expect(asked).toBe(1);
    expect(google.usage().requests).toBe(1);
    expect(logged).toContainEqual({ event: 'google-routes-paused', minutes: 206, daily: true });
    // After midnight Pacific Time Google is asked again.
    now = at + 4 * 3_600_000;
    reply = () => Response.json(answer);
    expect(await ask()).toHaveLength(2);
    expect(asked).toBe(2);
  });
});
