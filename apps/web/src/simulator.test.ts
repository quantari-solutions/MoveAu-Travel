import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Route } from './api';
import { getLocation } from './location';
import { cumulative, metresBetween } from './nav';
import { approach, getSimulator, offset, placeTestClosure, playSimulator, pointAt, seekSimulator, setSimulatorOn, setSimulatorSpeed, simulatorRoute, targetSpeed, testClosure, wrongTurn } from './simulator';

// East for about 930 m (60 s, about 55 km/h, posted 50), then a left turn and north for about 560 m.
const ROUTE: Route = {
  mode: 'drive',
  distanceMetres: 1482,
  durationSeconds: 105,
  geometry: [
    [151.0, -33.815],
    [151.005, -33.815],
    [151.01, -33.815],
    [151.01, -33.81],
  ],
  steps: [
    { instruction: 'Drive east on Church Street.', spokenBefore: null, spokenAlert: null, spokenAfter: null, type: 1, streetNames: ['Church Street'], distanceMetres: 926, durationSeconds: 60, startIndex: 0, endIndex: 2 },
    { instruction: 'Turn left onto George Street.', spokenBefore: null, spokenAlert: null, spokenAfter: null, type: 15, streetNames: ['George Street'], distanceMetres: 556, durationSeconds: 45, startIndex: 2, endIndex: 3 },
    { instruction: 'You have arrived.', spokenBefore: null, spokenAlert: null, spokenAfter: null, type: 4, streetNames: [], distanceMetres: 0, durationSeconds: 0, startIndex: 3, endIndex: 3 },
  ],
  incidents: [],
  cameras: [],
  cameraRoads: [],
  speedZones: [{ startMetres: 0, endMetres: 926, kmh: 50 }],
};
const ALONG = cumulative(ROUTE.geometry);

describe('drive simulator: moving along the route', () => {
  it('finds the point and the heading at any distance along the line', () => {
    const start = pointAt(ROUTE.geometry, ALONG, 0);
    expect(start.point).toEqual([151.0, -33.815]);
    expect(Math.round(start.heading)).toBe(90);
    const half = pointAt(ROUTE.geometry, ALONG, ALONG[1]! / 2);
    expect(half.point[0]).toBeCloseTo(151.0025, 5);
    const north = pointAt(ROUTE.geometry, ALONG, ALONG[2]! + 100);
    expect(Math.round(north.heading)).toBe(0);
    // Past the end it stays at the end.
    expect(pointAt(ROUTE.geometry, ALONG, 99_999).point).toEqual([151.01, -33.81]);
  });

  it("drives at the route's own speed, never over the posted limit, and slows for a turn", () => {
    // The first stretch is timed at about 55 km/h but posted at 50: the limit wins.
    expect(targetSpeed(ROUTE, ALONG, 100) * 3.6).toBeCloseTo(50, 0);
    // 40 m before the left turn it slows to about 30 km/h.
    expect(targetSpeed(ROUTE, ALONG, ALONG[2]! - 40) * 3.6).toBeLessThanOrEqual(31);
    // After the turn: the second stretch's timed speed (556 m in 45 s, about 44 km/h), with no posted limit.
    expect(targetSpeed(ROUTE, ALONG, ALONG[2]! + 100) * 3.6).toBeCloseTo(44.5, 0);
  });

  it('speeds up and slows down gradually', () => {
    expect(approach(0, 14, 1)).toBe(2.5);
    expect(approach(14, 0, 2)).toBe(9);
    expect(approach(13, 14, 1)).toBe(14);
  });

  it('moves a point a given distance in a given direction', () => {
    const east = offset([151, -33.8], 90, 250);
    expect(metresBetween([151, -33.8], east)).toBeCloseTo(250, -1);
    expect(east[1]).toBeCloseTo(-33.8, 6);
  });

  it('labels a test closure plainly, and places it on the route', () => {
    const item = testClosure({ lng: 151.005, lat: -33.815 }, ROUTE);
    expect(item.incident.isClosure).toBe(true);
    expect(item.incident.title).toMatch(/test/i);
    expect(item.metresFromRoute).toBe(0);
    expect(item.metresAlongRoute).toBe(Math.round(ALONG[1]!));
  });
});

describe('drive simulator: standing in for the GPS', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T01:00:00Z'));
  });
  afterEach(() => {
    setSimulatorOn(false);
    vi.useRealTimers();
  });

  it('drives the route when on, and gives the GPS back when off', () => {
    setSimulatorOn(true);
    simulatorRoute(ROUTE);
    expect(getSimulator()).toMatchObject({ on: true, hasRoute: true, metres: 0 });
    expect(getLocation().fix).toMatchObject({ lng: 151.0, lat: -33.815 });
    playSimulator(true);
    setSimulatorSpeed(5);
    vi.advanceTimersByTime(10_000);
    const fix = getLocation().fix!;
    expect(fix.lng).toBeGreaterThan(151.0);
    expect(fix.speed).toBeGreaterThan(0);
    expect(Math.round(fix.heading ?? -1)).toBe(90);
    expect(getSimulator().kmh).toBeLessThanOrEqual(50);
    // It stops at the end of the route.
    vi.advanceTimersByTime(120_000);
    expect(getSimulator()).toMatchObject({ playing: false, kmh: 0 });
    expect(getLocation().fix).toMatchObject({ lng: 151.01, lat: -33.81 });
    setSimulatorOn(false);
    expect(getSimulator().on).toBe(false);
    expect(getLocation().fix).toBeNull();
  });

  it('skips along, leaves the route on a wrong turn, and carries on along the new route', () => {
    setSimulatorOn(true);
    simulatorRoute(ROUTE);
    seekSimulator(0.25);
    expect(getSimulator().metres).toBe(Math.round(ALONG[3]! * 0.25));
    wrongTurn();
    vi.advanceTimersByTime(30_000);
    const away = getLocation().fix!;
    // Turned right off an eastbound street: south of it, about 250 m away.
    expect(away.lat).toBeLessThan(-33.815);
    expect(getSimulator().detouring).toBe(true);
    // The app plans a new route from there; the car follows it from where it is.
    const back: Route = { ...ROUTE, geometry: [[away.lng, away.lat], [away.lng, -33.815], [151.01, -33.815]], steps: [{ ...ROUTE.steps[0]!, startIndex: 0, endIndex: 2 }] };
    simulatorRoute(back);
    expect(getSimulator()).toMatchObject({ detouring: false, metres: 0 });
  });

  it('places a test closure ahead of the car and takes it away', () => {
    setSimulatorOn(true);
    simulatorRoute(ROUTE);
    placeTestClosure(true);
    const closure = getSimulator().closure!;
    // The rest of the route is shorter than 1.5 km, so the closure goes half way along it.
    const along = testClosure(closure, ROUTE).metresAlongRoute;
    expect(along).toBeGreaterThan(600);
    expect(along).toBeLessThan(900);
    placeTestClosure(false);
    expect(getSimulator().closure).toBeNull();
  });
});
