import { describe, expect, it } from 'vitest';
import type { Route } from './api';
import { advance, announcement, announcer, circle, incidentsAhead, metresBetween, shortDistance, spokenDistance, track, turnSymbol } from './nav';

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
