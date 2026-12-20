import { describe, expect, it } from 'vitest';
import { cumulative, type Point } from './nav';
import { cellAt, cellsAlong, cellsInView, nextSign, signsOnRoute, signWarnDistance, type RoadSign } from './roadSigns';

// A straight road due east through Sydney, about 4.6 km long.
const line: Point[] = [
  [151.185, -33.87],
  [151.205, -33.87],
  [151.235, -33.87],
];
const along = cumulative(line);
const metresPerDegree = 111_320 * Math.cos((33.87 * Math.PI) / 180);
const sign = (id: string, kind: RoadSign['kind'], lng: number, offsetMetres = 0): RoadSign => ({ id, kind, lng, lat: -33.87 + offsetMetres / 111_320, source: kind === 'signals' ? 'tfnsw' : 'osm' });

describe('road signs on the route', () => {
  it('finds the 2 km squares the route runs through, in order', () => {
    expect(cellAt(151.21, -33.87)).toEqual({ x: 7560, y: -1694 });
    expect(cellsAlong(line, along, 0, 10_000).map((cell) => cell.x)).toEqual([7559, 7560, 7561]);
    // Only the next stretch is asked for.
    expect(cellsAlong(line, along, 0, 1_000).map((cell) => cell.x)).toEqual([7559]);
    expect(cellsAlong(line, along, 0, 2_500).map((cell) => cell.x)).toEqual([7559, 7560]);
  });

  it('asks for no squares when the view is too wide to show signs', () => {
    expect(cellsInView(151.2, -33.88, 151.21, -33.87)).toHaveLength(2);
    expect(cellsInView(150.5, -34.5, 151.5, -33.5)).toEqual([]);
  });

  it('keeps only the signs on the road, with how far along each is', () => {
    const onRoute = signsOnRoute(
      [
        sign('lights', 'signals', 151.19, 5),
        sign('side-stop', 'stop', 151.2, 30), // a stop sign on a side street: not ours
        sign('stop', 'stop', 151.21, 3),
        sign('lights-twin', 'signals', 151.19 + 10 / metresPerDegree, -6), // the same junction's other lights
        sign('round', 'roundabout', 151.22, 22),
      ],
      line,
      along,
    );
    expect(onRoute.map((item) => item.sign.id)).toEqual(['lights', 'stop', 'round']);
    expect(onRoute[0]!.metresAlong).toBeCloseTo(0.005 * metresPerDegree, -1);
  });

  it('shows the next sign about 12 seconds ahead, until the car is past it', () => {
    const onRoute = signsOnRoute([sign('stop', 'stop', 151.21, 0)], line, along);
    const at = onRoute[0]!.metresAlong;
    expect(signWarnDistance(null)).toBe(120);
    expect(signWarnDistance(16.7)).toBeCloseTo(200, 0);
    expect(signWarnDistance(40)).toBe(400);
    expect(nextSign(onRoute, at - 300, 200)).toBeNull();
    expect(nextSign(onRoute, at - 150, 200)?.sign.id).toBe('stop');
    expect(nextSign(onRoute, at + 20, 200)).toBeNull();
  });
});
