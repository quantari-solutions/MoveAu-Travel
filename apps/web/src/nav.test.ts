import { describe, expect, it } from 'vitest';
import type { Route, RouteIncident } from './api';
import { advance, keepMovingWords, keepsMoving, updateLive, announcement, announcer, cameraRoadHere, cameraWarnDistance, cameraWords, camerasAhead, canRecheck, circle, closuresAhead, cumulative, incidentsAhead, metresBetween, offerWords, recheckDelay, sameCourse, shortDistance, spokenDistance, track, turnSymbol, worthOffering, kmhOf, overLimit, overLimitWords, speedLimitAt, travelledLine } from './nav';

// East along a street for about 930 m, then north for about 560 m.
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
    { instruction: 'Turn left onto George Street.', spokenBefore: 'Turn left onto George Street.', spokenAlert: 'Turn left onto George Street.', spokenAfter: null, type: 15, streetNames: ['George Street'], distanceMetres: 556, durationSeconds: 45, startIndex: 2, endIndex: 3 },
    { instruction: 'You have arrived at your destination.', spokenBefore: 'You have arrived at your destination.', spokenAlert: 'You will arrive at your destination.', spokenAfter: null, type: 4, streetNames: [], distanceMetres: 0, durationSeconds: 0, startIndex: 3, endIndex: 3 },
  ],
  incidents: [],
  cameras: [],
  cameraRoads: [],
};

describe('turn-by-turn guidance', () => {
  it('finds the next turn and the distance to it', () => {
    const tracker = track(ROUTE);
    const progress = advance(tracker, [151.002, -33.81505]);
    expect(progress.stepIndex).toBe(0);
    expect(progress.next?.instruction).toBe('Turn left onto George Street.');
    expect(progress.metresToNext).toBeGreaterThan(720);
    expect(progress.metresToNext).toBeLessThan(760);
    expect(progress.offRoute).toBe(false);
    expect(progress.routeBearing).toBeCloseTo(90, 0);
    expect(progress.secondsLeft).toBeGreaterThan(60);
  });

  it('moves to the next step after the turn and arrives at the end', () => {
    const tracker = track(ROUTE);
    advance(tracker, [151.009, -33.815]);
    const after = advance(tracker, [151.01, -33.812]);
    expect(after.stepIndex).toBe(1);
    expect(after.next?.type).toBe(4);
    expect(after.routeBearing).toBeCloseTo(0, 0);
    expect(advance(tracker, [151.01, -33.81005]).arrived).toBe(true);
  });

  it('calls the traveller off the route only after two readings in a row', () => {
    const tracker = track(ROUTE);
    expect(advance(tracker, [151.003, -33.8165]).offRoute).toBe(false);
    expect(advance(tracker, [151.003, -33.8165]).offRoute).toBe(true);
    expect(advance(tracker, [151.004, -33.815]).offRoute).toBe(false);
  });

  it('allows for a poor position fix before calling the traveller off the route', () => {
    const tracker = track(ROUTE);
    // About 80 m off the line: off with a good fix, not with a 50 m fix.
    advance(tracker, [151.003, -33.81572], 5);
    expect(advance(tracker, [151.003, -33.81572], 5).offRoute).toBe(true);
    const loose = track(ROUTE);
    advance(loose, [151.003, -33.81572], 50);
    expect(advance(loose, [151.003, -33.81572], 50).offRoute).toBe(false);
  });

  it('announces a turn well ahead, shortly before and at the turn, each once', () => {
    const state = announcer();
    const tracker = track(ROUTE);
    const at = (lng: number) => announcement(state, advance(tracker, [lng, -33.815]), 14, 'drive');
    expect(at(151.0)).toBeNull(); // more than 400 m and 25 s away
    expect(at(151.0058)).toBe('In 400 metres, turn left onto George Street.');
    expect(at(151.0062)).toBeNull();
    expect(at(151.0088)).toBe('In 100 metres, turn left onto George Street.');
    expect(at(151.0096)).toBe('Turn left onto George Street.');
    expect(at(151.0098)).toBeNull();
  });

  it('lists incidents still ahead', () => {
    const incident = (id: string, metresAlongRoute: number) => ({ incident: { id } as never, metresAlongRoute, metresFromRoute: 5 });
    expect(incidentsAhead([incident('passed', 100), incident('ahead', 900), incident('far', 9000)], 400).map((item) => (item.incident as { id: string }).id)).toEqual(['ahead']);
  });

  it('formats distances for speaking and showing', () => {
    expect(spokenDistance(380)).toBe('400 metres');
    expect(spokenDistance(42)).toBe('40 metres');
    expect(spokenDistance(1000)).toBe('1 kilometre');
    expect(spokenDistance(2460)).toBe('2.5 kilometres');
    expect(shortDistance(1520)).toBe('1.5 km');
    expect(shortDistance(12_400)).toBe('12 km');
    expect(shortDistance(130)).toBe('150 m');
    expect(turnSymbol(15)).toBe('↰');
    expect(turnSymbol(10)).toBe('↱');
  });

  it('draws an accuracy circle of the right size', () => {
    const ring = circle([151, -33.8], 100);
    expect(ring[0]).toEqual(ring.at(-1));
    for (const point of ring) expect(metresBetween([151, -33.8], point)).toBeCloseTo(100, -1);
  });
});

describe('a route that comes back the way it went', () => {
  // About 4.6 km east along one side of a road, a U-turn, and back along the other side, 11 m away.
  const out: Array<[number, number]> = Array.from({ length: 11 }, (_, i) => [151 + i * 0.005, -33.8]);
  const back: Array<[number, number]> = out.map(([lng]): [number, number] => [lng, -33.8001]).reverse();
  const ROUND: Route = { ...ROUTE, geometry: [...out, ...back], distanceMetres: 9_240, steps: [{ ...ROUTE.steps[0]!, startIndex: 0, endIndex: 21 }] };

  it('has not arrived at the start, where it also ends', () => {
    const tracker = track(ROUND);
    const start = advance(tracker, [151.0001, -33.8001]);
    expect(start.arrived).toBe(false);
    expect(start.metresLeft).toBeGreaterThan(9_000);
  });

  it('follows the way out, then the way back, then arrives, though each fix is nearer the other side', () => {
    const tracker = track(ROUND);
    for (let lng = 151; lng < 151.0495; lng += 0.0005) {
      const now = advance(tracker, [lng, -33.80008]);
      // Close to the turn the two sides cannot be told apart.
      if (lng < 151.045) expect(now.snap.metresAlong).toBeCloseTo(metresBetween([151, -33.8], [lng, -33.8]), -1);
      expect(now.arrived).toBe(false);
      expect(now.offRoute).toBe(false);
    }
    const total = tracker.along[tracker.along.length - 1]!;
    for (let lng = 151.0495; lng > 151.0005; lng -= 0.0005) {
      const now = advance(tracker, [lng, -33.80002]);
      if (lng < 151.045) expect(now.metresLeft).toBeCloseTo(metresBetween([151, -33.8001], [lng, -33.8001]), -1);
    }
    expect(advance(tracker, [151.0001, -33.8001]).arrived).toBe(true);
    expect(tracker.metres).toBeGreaterThan(total - 30);
  });

  it('finds the traveller again after a long gap, and when they have gone back', () => {
    const tracker = track(ROUTE);
    const line: Array<[number, number]> = [[151, -33.8], [151.1, -33.8]];
    const long = track({ ...ROUTE, geometry: line, distanceMetres: 9_240, steps: [{ ...ROUTE.steps[0]!, startIndex: 0, endIndex: 1 }] });
    expect(advance(long, [151.05, -33.8]).snap.metresAlong).toBeGreaterThan(4_600);
    expect(advance(long, [151.02, -33.8]).snap.metresAlong).toBeLessThan(1_900);
    expect(long.metres).toBeLessThan(1_900);
    expect(advance(tracker, [151.01, -33.8101]).arrived).toBe(true);
  });
});

describe('speed camera warnings', () => {
  const camera = (id: string, metresAlongRoute: number, kind: 'fixed' | 'red_light' = 'fixed', schoolZone = false) => ({
    camera: { id, kind, road: 'Church Street', suburb: 'Parramatta', schoolZone, location: { lng: 151, lat: -33.8 } },
    metresAlongRoute,
    metresFromRoute: 5,
  });

  it('warns 12 seconds ahead, never under 150 m or over 600 m, and not when stopped', () => {
    expect(cameraWarnDistance(null)).toBeNull();
    expect(cameraWarnDistance(1)).toBeNull();
    expect(cameraWarnDistance(5)).toBe(150);
    expect(cameraWarnDistance(25)).toBe(300);
    expect(cameraWarnDistance(60)).toBe(600);
  });

  it('lists the cameras ahead in order and forgets the ones passed', () => {
    const ahead = camerasAhead([camera('far', 1000), camera('near', 400), camera('passed', 100)], 300, 600);
    expect(ahead.map((item) => item.camera.id)).toEqual(['near']);
    expect(camerasAhead([camera('just', 280)], 300, 600).map((item) => item.camera.id)).toEqual(['just']);
  });

  it('says what kind of camera it is and whether it is a school zone', () => {
    expect(cameraWords(camera('a', 400, 'fixed', true), 380)).toBe('Speed camera ahead, in 400 metres. School zone.');
    expect(cameraWords(camera('b', 400, 'red_light'), 220)).toBe('Red-light speed camera ahead, in 200 metres.');
  });

  it('knows when the driver is on a mobile camera road', () => {
    const roads = [{ street: 'Pacific Highway', suburbs: ['Wahroonga'], metresAlongRoute: 1000, lengthMetres: 2000 }];
    expect(cameraRoadHere(roads, 500)).toBeNull();
    expect(cameraRoadHere(roads, 800)?.street).toBe('Pacific Highway');
    expect(cameraRoadHere(roads, 2500)?.street).toBe('Pacific Highway');
    expect(cameraRoadHere(roads, 3100)).toBeNull();
  });
});

describe('faster-route checks', () => {
  it('spaces checks about two minutes apart with some jitter', () => {
    expect(recheckDelay(() => 0)).toBe(90_000);
    expect(recheckDelay(() => 1)).toBe(150_000);
  });

  it('checks only on the route, away from the destination, with a good fix', () => {
    const tracker = track(ROUTE);
    const progress = advance(tracker, [151.002, -33.81505]);
    expect(canRecheck(progress, 10)).toBe(false); // the whole route is under 1.5 km
    expect(canRecheck({ ...progress, metresLeft: 5000 }, 10)).toBe(true);
    expect(canRecheck({ ...progress, metresLeft: 5000 }, 45)).toBe(false);
    expect(canRecheck({ ...progress, metresLeft: 5000, offRoute: true }, 10)).toBe(false);
  });

  it('tells the same roads from a different way round', () => {
    const along = cumulative(ROUTE.geometry);
    const same: Array<[number, number]> = [
      [151.002, -33.815],
      [151.006, -33.8151],
      [151.01, -33.815],
      [151.01, -33.811],
    ];
    const other: Array<[number, number]> = [
      [151.002, -33.815],
      [151.002, -33.81],
      [151.01, -33.81],
    ];
    expect(sameCourse(ROUTE.geometry, along, same, 0)).toBe(true);
    expect(sameCourse(ROUTE.geometry, along, other, 0)).toBe(false);
  });

  it('compares the whole way, not only the first few kilometres', () => {
    const north = (from: number, to: number, lng = 151): Array<[number, number]> => Array.from({ length: Math.round((to - from) / 0.01) + 1 }, (_, i) => [lng, -34 + from + i * 0.01]);
    // 20 km north; the other way leaves it after about 5.5 km, runs 2 km to the east, and joins it again.
    const current = north(0, 0.18);
    const other: Array<[number, number]> = [...north(0, 0.05), ...north(0.05, 0.12, 151.02), ...north(0.12, 0.18)];
    expect(sameCourse(current, cumulative(current), other, 0)).toBe(false);
    expect(sameCourse(current, cumulative(current), current.slice(3), 3)).toBe(true);
    // A detour of the current route that the other way leaves out, whichever has it.
    expect(sameCourse(other, cumulative(other), current, 0)).toBe(false);
    // Long straight stretches with a point only at each end are still compared in between.
    expect(sameCourse(other, cumulative(other), [current[0]!, current[current.length - 1]!], 0)).toBe(false);
  });

  it('offers a route only for a real saving and never a suspiciously short one', () => {
    expect(worthOffering(1200, 1100)).toBe(true);
    expect(worthOffering(1200, 1150)).toBe(false);
    expect(worthOffering(1200, 300)).toBe(false);
  });

  it('turns closures ahead into points to avoid and finds the words', () => {
    const closure = { incident: { id: 'c', isClosure: true, location: { lng: 151.005, lat: -33.815 } } as unknown as RouteIncident['incident'], metresAlongRoute: 500, metresFromRoute: 3 };
    const crash = { ...closure, incident: { ...closure.incident, id: 'x', isClosure: false }, metresAlongRoute: 700 };
    expect(closuresAhead([closure, crash], 100)).toEqual([{ lng: 151.005, lat: -33.815 }]);
    expect(closuresAhead([closure], 600)).toEqual([]);
    expect(offerWords(250, false)).toBe('A faster route is available, saving 4 minutes.');
    expect(offerWords(30, true)).toBe('A route around the road closure is available.');
    expect(offerWords(130, true)).toBe('A route around the road closure is available, saving 2 minutes.');
  });
});

describe('speed limits', () => {
  const zones = [
    { startMetres: 0, endMetres: 500, kmh: 60 },
    { startMetres: 800, endMetres: 2000, kmh: 80 },
  ];
  it('reads the limit where the driver is, and says nothing in a gap', () => {
    expect(speedLimitAt(zones, 100)).toBe(60);
    expect(speedLimitAt(zones, 600)).toBeNull();
    expect(speedLimitAt(zones, 1500)).toBe(80);
    expect(speedLimitAt(undefined, 100)).toBeNull();
  });
  it('warns at 10 km/h or more over, never under, and never on an unknown', () => {
    expect(overLimit(69, 60)).toBe(false);
    expect(overLimit(70, 60)).toBe(true);
    expect(overLimit(40, 60)).toBe(false);
    expect(overLimit(null, 60)).toBe(false);
    expect(overLimit(90, null)).toBe(false);
    expect(kmhOf(16.7)).toBe(60);
    expect(kmhOf(null)).toBeNull();
    expect(overLimitWords(72, 60)).toBe("You're 12 kilometres an hour over the limit. Slow down to 60.");
  });
});

describe('rerouting on a long drive', () => {
  it('does not call the car off the route on a tunnel-grade fix, and does not clear it either', () => {
    const tracker = track(ROUTE);
    advance(tracker, [151.003, -33.8175], 10);
    // In a tunnel the fix is 300 m wide: that reading neither counts nor resets.
    expect(advance(tracker, [151.003, -33.8175], 300).offRoute).toBe(false);
    expect(advance(tracker, [151.003, -33.8175], 10).offRoute).toBe(true);
  });

  it('takes the time left from the latest live estimate, scaled as the car moves on', () => {
    const tracker = track(ROUTE);
    const start = advance(tracker, [151.0, -33.815]);
    expect(start.secondsLeft).toBe(105);
    // Traffic ahead: the same roads now take 300 s for the whole way.
    updateLive(tracker, 300, start.metresLeft);
    expect(advance(tracker, [151.0, -33.815]).secondsLeft).toBe(300);
    const half = advance(tracker, [151.01, -33.815]);
    expect(half.secondsLeft).toBeGreaterThan(100);
    expect(half.secondsLeft).toBeLessThan(130);
  });

  it('offers a way round a jam that keeps the car moving for about the same time', () => {
    // Held up 8 minutes; the other way has 1 minute of traffic and costs 90 s more: offered.
    expect(keepsMoving(480, 1800, { durationSeconds: 1890, trafficDelaySeconds: 60 })).toBe(true);
    // Costs 4 minutes more: not offered.
    expect(keepsMoving(480, 1800, { durationSeconds: 2040, trafficDelaySeconds: 60 })).toBe(false);
    // The other way is jammed too.
    expect(keepsMoving(480, 1800, { durationSeconds: 1800, trafficDelaySeconds: 300 })).toBe(false);
    // Only 3 minutes of traffic, or unknown traffic: no offer.
    expect(keepsMoving(180, 1800, { durationSeconds: 1800, trafficDelaySeconds: 0 })).toBe(false);
    expect(keepsMoving(undefined, 1800, { durationSeconds: 1800, trafficDelaySeconds: 0 })).toBe(false);
    expect(keepMovingWords(30, 480)).toBe("Traffic ahead is adding about 8 minutes. There's a way around it: about the same time, but it keeps you moving.");
    expect(keepMovingWords(120, 480)).toBe("Traffic ahead is adding about 8 minutes. There's a way around it that saves 2 minutes.");
  });
});

describe('the part of the route already driven', () => {
  const line: Array<[number, number]> = [[151, -33.8], [151.01, -33.8], [151.02, -33.8]];
  it('runs from the start to where the traveller is', () => {
    expect(travelledLine(line, { point: [151.015, -33.8], segment: 1, metresAlong: 1_400 })).toEqual([[151, -33.8], [151.01, -33.8], [151.015, -33.8]]);
    expect(travelledLine(line, { point: [151.004, -33.8], segment: 0, metresAlong: 370 })).toEqual([[151, -33.8], [151.004, -33.8]]);
  });
  it('is empty at the start, so nothing is greyed before the trip moves', () => {
    expect(travelledLine(line, { point: [151, -33.8], segment: 0, metresAlong: 0 })).toEqual([]);
  });
});
