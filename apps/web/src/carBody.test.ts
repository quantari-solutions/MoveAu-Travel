import { describe, expect, it } from 'vitest';
import { CAR_COLOURS, carColourHex, carScale, isDriving, carShown } from './carBody';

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

describe('carShown', () => {
  const minute = 60_000;
  it('shows the car at driving pace and keeps it through a stop', () => {
    expect(carShown(true, false, false, null, 0)).toBe(true);
    expect(carShown(false, false, false, 100 * minute, 100 * minute + 3 * minute)).toBe(true);
  });
  it('keeps the car for the whole of a navigation, but only ten minutes otherwise', () => {
    expect(carShown(false, false, true, 0, 60 * minute)).toBe(true);
    expect(carShown(false, false, false, 0, 11 * minute)).toBe(false);
  });
  it('shows the car from the start of a guided drive, before any speed is reported', () => {
    expect(carShown(false, false, true, null, 0, true)).toBe(true);
    // Guided on foot or by bike: still the dot.
    expect(carShown(false, false, true, null, 0, false)).toBe(false);
    // A driving route merely previewed, not started: the dot.
    expect(carShown(false, false, false, null, 0, true)).toBe(false);
    expect(carShown(false, true, true, null, 0, true)).toBe(false);
  });
  it('shows the dot before any driving and on board', () => {
    expect(carShown(false, false, true, null, 0)).toBe(false);
    expect(carShown(true, true, true, 0, 0)).toBe(false);
  });
});
