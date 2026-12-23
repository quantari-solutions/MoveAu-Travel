import { describe, expect, it } from 'vitest';
import { bell, CITY_AT, CONVERGE_AT, FADE_AT, frameAt, INTRO_MS, introMode, LOGO_AT, ROUTES_AT, seg, SHORT_MS, shortFrameAt, wantsStill } from './introTimeline';
import { INTRO_VOLUME, SONIC_LOGO } from './introSound';

describe('the opening film', () => {
  it('eases each part in at its time and holds it', () => {
    expect(seg(0, 300, 1500)).toBe(0);
    expect(seg(1050, 300, 1500)).toBeCloseTo(0.5, 5);
    expect(seg(5000, 300, 1500)).toBe(1);
    expect(bell(5050, 4300, 1500)).toBeCloseTo(1, 5);
  });

  it('runs about seven and a half seconds, never more than eight', () => {
    expect(INTRO_MS).toBeGreaterThanOrEqual(6_000);
    expect(INTRO_MS).toBeLessThanOrEqual(8_000);
    expect(SHORT_MS).toBeLessThanOrEqual(1_000);
  });

  it('opens from black on the Earth, with the gold lines joining the cities', () => {
    expect(frameAt(0)).toMatchObject({ world: 'earth', veil: 1, mark: 0, routes: 0, out: 1 });
    const earth = frameAt(1_500);
    expect(earth.world).toBe('earth');
    expect(earth.veil).toBe(0);
    expect(earth.arcs).toBeGreaterThan(0.7);
  });

  it('cuts to the harbour inside the cloud, where the cut cannot be seen', () => {
    expect(frameAt(CITY_AT - 1).world).toBe('earth');
    expect(frameAt(CITY_AT).world).toBe('city');
    expect(frameAt(CITY_AT).veil).toBeGreaterThan(0.9);
    expect(frameAt(CITY_AT + 700).veil).toBeCloseTo(0, 5);
  });

  it('lights the routes, gathers them, then lands the emblem and the words in order', () => {
    expect(frameAt(ROUTES_AT).routes).toBe(0);
    expect(frameAt(ROUTES_AT + 1_500).routes).toBe(1);
    expect(frameAt(CONVERGE_AT).converge).toBe(0);
    const landing = frameAt(LOGO_AT + 300);
    expect(landing.mark).toBeGreaterThan(landing.title);
    expect(landing.title).toBeGreaterThan(landing.by);
    const full = frameAt(FADE_AT);
    expect(full).toMatchObject({ mark: 1, title: 1, line: 1, tag: 1, by: 1, out: 1, converge: 1 });
    expect(full.scene).toBeLessThan(0.3);
  });

  it('never moves the camera backwards, and ends on black', () => {
    let last = -1;
    for (let t = 0; t <= INTRO_MS; t += 50) {
      const f = frameAt(t);
      const along = f.world === 'earth' ? f.earth : 1 + f.city;
      expect(along).toBeGreaterThanOrEqual(last);
      last = along;
    }
    expect(frameAt(INTRO_MS)).toMatchObject({ out: 0, veil: 1 });
  });

  it('plays in full at every start, a short moment after a long time away, and nothing on a quick switch', () => {
    expect(introMode({ played: false, hiddenAt: null }, 0)).toBe('full');
    // A later start is a new launch with a fresh gate: the film again, not the card.
    expect(introMode({ played: false, hiddenAt: null }, 9_000_000)).toBe('full');
    expect(introMode({ played: true, hiddenAt: null }, 1_000_000)).toBeNull();
    expect(introMode({ played: true, hiddenAt: 0 }, 5 * 60_000)).toBeNull();
    expect(introMode({ played: true, hiddenAt: 0 }, 31 * 60_000)).toBe('short');
  });

  it('the short moment shows the emblem and is gone inside a second', () => {
    expect(shortFrameAt(SHORT_MS * 0.5)).toMatchObject({ mark: 1, out: 1 });
    expect(shortFrameAt(SHORT_MS).out).toBe(0);
  });

  it('gives a still card to reduced motion and to slight phones', () => {
    expect(wantsStill({ reducedMotion: true, cores: 8, memoryGb: 8 })).toBe(true);
    expect(wantsStill({ reducedMotion: false, cores: 2, memoryGb: 8 })).toBe(true);
    expect(wantsStill({ reducedMotion: false, cores: 8, memoryGb: 1 })).toBe(true);
    // A 3 GB phone reports 2 and still gets the film.
    expect(wantsStill({ reducedMotion: false, cores: 8, memoryGb: 2 })).toBe(false);
    expect(wantsStill({ reducedMotion: false, cores: 8, memoryGb: undefined })).toBe(false);
    expect(wantsStill({ reducedMotion: false, cores: undefined, memoryGb: undefined })).toBe(false);
  });

  it('keeps the sound quiet, with a three-note rising sign-off', () => {
    expect(INTRO_VOLUME).toBeLessThanOrEqual(0.2);
    expect(SONIC_LOGO).toHaveLength(3);
    expect(SONIC_LOGO[2]!).toBeGreaterThan(SONIC_LOGO[0]!);
  });
});
