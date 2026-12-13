import { describe, expect, it } from 'vitest';
import { CAR_COLOURS, carColourHex, carScale, isDriving } from './carBody';

describe('the traveller\'s car on the map', () => {
  it('is drawn only at driving pace with a heading, and never while riding a train', () => {
    expect(isDriving({ speed: 14, heading: 90 }, false)).toBe(true);
    expect(isDriving({ speed: 1.2, heading: 90 }, false)).toBe(false); // walking
    expect(isDriving({ speed: 14, heading: null }, false)).toBe(false);
    expect(isDriving({ speed: 14, heading: 90 }, true)).toBe(false);
    expect(isDriving(null, false)).toBe(false);
  });

  it('is drawn larger than life, more so zoomed out, never more than ten times', () => {
    expect(carScale(18)).toBe(3.5);
    expect(carScale(19)).toBe(3.5);
    expect(carScale(17)).toBe(7);
    expect(carScale(14)).toBe(10);
  });

  it('knows its colours, red by default', () => {
    expect(carColourHex('blue')).toBe('#2f6fd6');
    expect(carColourHex('no-such')).toBe(CAR_COLOURS[0]![2]);
    expect(carColourHex(undefined)).toBe('#d7382f');
  });
});
