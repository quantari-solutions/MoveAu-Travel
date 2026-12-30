import { describe, expect, it } from 'vitest';
import { cumulative, type Point } from './nav';
import { cellAt, cellsAlong, cellsInView, facesHeading, nextSign, onRouteMetres, signsOnRoute, signsStillAhead, signWarnDistance, type RoadSign } from './roadSigns';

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

  it('leaves out the signs that face a side street or the other way, and reaches a big roundabout from its centre', () => {
    // The route heads east. A give way sign at the end of a side street faces north; a crossing on a side street lies north–south;
    // a stop sign on the far side of a junction faces west; a crossing across the main road lies east–west.
    const onRoute = signsOnRoute(
      [
        { ...sign('side-give-way', 'give_way', 151.2, 2), dir: 0 },
        { ...sign('side-crossing', 'crossing', 151.205, 3), axis: 0 },
        { ...sign('far-stop', 'stop', 151.21, -2), dir: 270 },
        { ...sign('our-crossing', 'crossing', 151.215, 1), axis: 92 },
        { ...sign('our-stop', 'stop', 151.22, 2), dir: 85 },
        { ...sign('unknown-stop', 'stop', 151.225, 2) },
        { ...sign('big-roundabout', 'roundabout', 151.23, 45), radius: 40, exits: [0, 90, 180, 270] },
        { ...sign('beside', 'roundabout', 151.234, 45), radius: 15, exits: [0, 180] },
      ],
      line,
      along,
    );
    expect(onRoute.map((item) => item.sign.id)).toEqual(['our-crossing', 'our-stop', 'unknown-stop', 'big-roundabout']);
    expect(facesHeading({ axis: 90 }, 272)).toBe(true);
    expect(facesHeading({ dir: 90 }, 272)).toBe(false);
    expect(facesHeading({}, 123)).toBe(true);
    expect(onRouteMetres({ ...sign('r', 'roundabout', 151.2), radius: 0 })).toBe(12);
    expect(onRouteMetres(sign('r', 'roundabout', 151.2))).toBe(30);
  });

  it('counts one roundabout and one give way where a roundabout has a mark on every arm', () => {
    const at = 151.21;
    const step = (metres: number) => at + metres / metresPerDegree;
    const onRoute = signsOnRoute(
      [
        sign('give-in', 'give_way', step(0), 2), // the driver's own approach
        sign('ring-1', 'roundabout', step(12), 4),
        sign('ring-2', 'roundabout', step(24), -5),
        sign('ring-3', 'roundabout', step(36), 6),
        sign('give-other-arm', 'give_way', step(30), 8), // another arm's sign, beside the ring
        sign('next-roundabout', 'roundabout', step(400), 0),
      ],
      line,
      along,
    );
    expect(onRoute.map((item) => item.sign.id)).toEqual(['give-in', 'ring-1', 'next-roundabout']);
  });

  it('keeps only the signs still ahead for the map during a guided drive', () => {
    const onRoute = signsOnRoute([sign('a', 'stop', 151.19, 0), sign('b', 'signals', 151.21, 0), sign('c', 'crossing', 151.23, 0)], line, along);
    expect(signsStillAhead(onRoute, 0).map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(signsStillAhead(onRoute, onRoute[1]!.metresAlong + 100).map((item) => item.id)).toEqual(['c']);
    // Just past a sign it is still shown, so it does not vanish under the car.
    expect(signsStillAhead(onRoute, onRoute[1]!.metresAlong + 20).map((item) => item.id)).toEqual(['b', 'c']);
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
