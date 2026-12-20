import { describe, expect, it } from 'vitest';
import { trafficColour, trafficFeatures } from './routeTraffic';

const geometry: Array<[number, number]> = [
  [151.0, -33.8],
  [151.01, -33.8],
  [151.02, -33.8],
  [151.03, -33.8],
];

describe('slow stretches on the route', () => {
  it('colours them by how slow, closures darkest', () => {
    expect(trafficColour({ kind: 'jam', magnitude: 1 })).toBe('#f2a33a');
    expect(trafficColour({ kind: 'jam', magnitude: 2 })).toBe('#e8702a');
    expect(trafficColour({ kind: 'jam', magnitude: 3 })).toBe('#d0453f');
    expect(trafficColour({ kind: 'closure', magnitude: 3 })).toBe('#8b1a1a');
    expect(trafficColour({ kind: 'other', magnitude: 0 })).toBe('#f2a33a');
  });

  it('draws each stretch along its part of the route line, and nothing when traffic is unknown', () => {
    const features = trafficFeatures({ geometry, trafficSections: [
      { startIndex: 1, endIndex: 3, kind: 'jam', magnitude: 3, speedKmh: 10, delaySeconds: 60 },
      { startIndex: 2, endIndex: 2, kind: 'jam', magnitude: 1, speedKmh: null, delaySeconds: null },
    ] });
    expect(features).toHaveLength(1);
    expect(features[0]!.geometry).toEqual({ type: 'LineString', coordinates: geometry.slice(1, 4) });
    expect(features[0]!.properties).toEqual({ colour: '#d0453f' });
    expect(trafficFeatures({ geometry })).toEqual([]);
    expect(trafficFeatures(undefined)).toEqual([]);
  });
});
