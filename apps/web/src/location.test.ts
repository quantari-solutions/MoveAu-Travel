import { describe, expect, it } from 'vitest';
import { fixFromBackground } from './location';

describe('positions from the background watcher', () => {
  it('become the app\'s own fix, with the direction of travel as the heading', () => {
    expect(fixFromBackground({ longitude: 150.9, latitude: -33.7, accuracy: 8, bearing: 92, speed: 14, time: 1_000 }, 5_000)).toEqual({ lng: 150.9, lat: -33.7, accuracy: 8, heading: 92, speed: 14, at: 1_000 });
  });
  it('have no heading while standing still, and take the clock when the phone gives no time', () => {
    const fix = fixFromBackground({ longitude: 150.9, latitude: -33.7, accuracy: 8, bearing: 271, speed: 0, time: null }, 5_000);
    expect(fix.heading).toBeNull();
    expect(fix.at).toBe(5_000);
  });
});
