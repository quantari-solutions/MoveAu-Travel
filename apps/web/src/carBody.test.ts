import { describe, expect, it } from 'vitest';
import { CAR_COLOURS, carColourHex, carPieces, carScale, isDriving } from './carBody';
import { metresApart } from './liveVehicles';

describe('the traveller\'s car on the map', () => {
  it('is drawn only at driving pace with a heading, and never while riding a train', () => {
    expect(isDriving({ speed: 14, heading: 90 }, false)).toBe(true);
    expect(isDriving({ speed: 1.2, heading: 90 }, false)).toBe(false); // walking
    expect(isDriving({ speed: 14, heading: null }, false)).toBe(false);
    expect(isDriving({ speed: 14, heading: 90 }, true)).toBe(false);
    expect(isDriving(null, false)).toBe(false);
  });

  it('has four wheels, a body and a cabin in the chosen colour, the length of a small car', () => {
    const pieces = carPieces({ lng: 150.9244, lat: -33.6913 }, 90, '#d7382f', 1);
    expect(pieces.features.map((f) => f.properties!.part)).toEqual(['wheel', 'wheel', 'wheel', 'wheel', 'body', 'cabin']);
    const body = pieces.features[4]!;
    expect(body.properties!.colour).toBe('#d7382f');
    const ring = body.geometry.coordinates[0]!;
    const side = (i: number, j: number) => metresApart({ lng: ring[i]![0]!, lat: ring[i]![1]! }, { lng: ring[j]![0]!, lat: ring[j]![1]! });
    expect(Math.max(side(0, 1), side(1, 2))).toBeCloseTo(4.5, 0);
    expect(Math.min(side(0, 1), side(1, 2))).toBeCloseTo(1.85, 0);
    const cabin = pieces.features[5]!;
    expect(cabin.properties!.base).toBeGreaterThanOrEqual(body.properties!.height);
  });

  it('is drawn larger than life, more so zoomed out, never more than eight times', () => {
    expect(carScale(18)).toBe(2);
    expect(carScale(19)).toBe(2);
    expect(carScale(17)).toBe(4);
    expect(carScale(14)).toBe(8);
    const big = carPieces({ lng: 150.9244, lat: -33.6913 }, 0, '#fff', 4).features[4]!.geometry.coordinates[0]!;
    expect(metresApart({ lng: big[0]![0]!, lat: big[0]![1]! }, { lng: big[1]![0]!, lat: big[1]![1]! })).toBeCloseTo(4.5 * 4, 0);
  });

  it('knows its colours, red by default', () => {
    expect(carColourHex('blue')).toBe('#2f6fd6');
    expect(carColourHex('no-such')).toBe(CAR_COLOURS[0]![2]);
    expect(carColourHex(undefined)).toBe('#d7382f');
  });
});
