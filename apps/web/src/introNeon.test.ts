import { describe, expect, it } from 'vitest';
import { AdaptiveQuality } from './introNeon';

/** Frames `ms` apart, `count` of them, through the guard. */
function run(quality: AdaptiveQuality, from: number, count: number, ms: number): number {
  let t = from;
  for (let i = 0; i < count; i++) {
    t += ms;
    quality.tick(t);
  }
  return t;
}

describe('the opening keeps the screen frame rate', () => {
  it('starts at full quality and stays there while frames are quick', () => {
    const applied: Array<[number, boolean]> = [];
    const quality = new AdaptiveQuality((ratio, bloom) => applied.push([ratio, bloom]));
    quality.start();
    expect(applied).toEqual([[2, true]]);
    run(quality, 0, 200, 16.7);
    expect(quality.level).toBe(0);
    expect(applied).toHaveLength(1);
  });

  it('steps down one level at a time when frames run slow, bloom off before the lowest density', () => {
    const applied: Array<[number, boolean]> = [];
    const quality = new AdaptiveQuality((ratio, bloom) => applied.push([ratio, bloom]));
    quality.start();
    // Half a second of slow frames costs one level; the levels come in order down to the floor, and no further.
    run(quality, 0, 400, 28);
    expect(applied).toEqual([[2, true], [1.5, true], [1, true], [1, false], [0.75, false]]);
    expect(quality.level).toBe(4);
  });

  it('does not count a pause (the app in the background) as a slow frame', () => {
    const quality = new AdaptiveQuality(() => undefined);
    quality.start();
    let t = run(quality, 0, 40, 16.7);
    for (let i = 0; i < 20; i++) {
      t += 500;
      quality.tick(t);
    }
    expect(quality.level).toBe(0);
  });
});
