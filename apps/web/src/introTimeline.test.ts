import { describe, expect, it } from 'vitest';
import { bell, BRAND_AT, frameAt, INTRO_MS, seg, shouldPlay } from './introTimeline';

describe('the opening', () => {
  it('eases each part in at its time and holds it', () => {
    expect(seg(0, 300, 1500)).toBe(0);
    expect(seg(1050, 300, 1500)).toBeCloseTo(0.5, 5);
    expect(seg(5000, 300, 1500)).toBe(1);
    expect(bell(4300, 4300, 1500)).toBeCloseTo(0, 5);
    expect(bell(5050, 4300, 1500)).toBeCloseTo(1, 5);
  });

  it('follows the Signature timeline: glow first, then the mark, the title, the line, the tagline, one swell, then the fade', () => {
    const start = frameAt(0);
    expect(start).toMatchObject({ glow: 0, mark: 0, title: 0, line: 0, tag: 0, veil: 1, out: 1, scene: 0 });
    expect(frameAt(1_000).veil).toBe(0);
    const early = frameAt(BRAND_AT + 1_200);
    expect(early.glow).toBeGreaterThan(0.5);
    expect(early.mark).toBeGreaterThan(0.5);
    expect(early.title).toBe(0);
    expect(early.veil).toBe(0);
    const mid = frameAt(BRAND_AT + 3_300);
    expect(mid.eyebrow).toBe(1);
    expect(mid.title).toBeGreaterThan(0.5);
    expect(mid.tag).toBe(0);
    expect(mid.sheen).toBeGreaterThan(0.99);
    const full = frameAt(BRAND_AT + 5_050);
    expect(full).toMatchObject({ mark: 1, title: 1, line: 1, tag: 1, out: 1 });
    expect(full.swell).toBeCloseTo(1, 5);
    expect(full.glow).toBeCloseTo(1.6, 5);
    const end = frameAt(INTRO_MS);
    expect(end.out).toBe(0);
    expect(end.veil).toBe(1);
  });

  it('plays on a fresh start and after half an hour away, not on a quick switch, whatever the motion setting', () => {
    expect(shouldPlay({ played: false, hiddenAt: null }, 0)).toBe(true);
    expect(shouldPlay({ played: true, hiddenAt: null }, 1_000_000)).toBe(false);
    expect(shouldPlay({ played: true, hiddenAt: 0 }, 5 * 60_000)).toBe(false);
    expect(shouldPlay({ played: true, hiddenAt: 0 }, 31 * 60_000)).toBe(true);
  });
});
