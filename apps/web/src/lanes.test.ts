import { describe, expect, it } from 'vitest';
import type { RouteLane } from './api';
import { arrowPath, laneWords, lanesLabel } from './lanes';

const lane = (use: RouteLane['use']): RouteLane => ({ arrows: ['through'], use, go: use === 'no' ? null : 'through' });

describe('lane guidance words', () => {
  it('names the side and how many lanes', () => {
    expect(laneWords([lane('take'), lane('no'), lane('no')])).toBe('Use the left lane');
    expect(laneWords([lane('no'), lane('ok'), lane('take')])).toBe('Use the right two lanes');
    expect(laneWords([lane('no'), lane('take'), lane('no')])).toBe('Use the middle lane');
    expect(laneWords([lane('take'), lane('take'), lane('take'), lane('no')])).toBe('Use the left three lanes');
  });
  it('says nothing when the lanes are not one clear group, or none is ruled out', () => {
    expect(laneWords([lane('take'), lane('no'), lane('take')])).toBeNull();
    expect(laneWords([lane('take'), lane('ok')])).toBeNull();
    expect(laneWords([lane('no'), lane('no')])).toBeNull();
    expect(laneWords(undefined)).toBeNull();
    expect(laneWords([lane('take')])).toBeNull();
  });
  it('labels the strip for a screen reader', () => {
    expect(lanesLabel([lane('take'), lane('no')])).toBe('2 lanes. Use the left lane.');
    expect(lanesLabel([lane('take'), lane('no'), lane('take')])).toBe('3 lanes.');
  });
  it('points each arrow its own way', () => {
    const tipX = (path: string) => Number(path.split('L')[2]!.split(',')[0]);
    expect(tipX(arrowPath('left'))).toBeLessThan(12);
    expect(tipX(arrowPath('right'))).toBeGreaterThan(12);
    expect(tipX(arrowPath('through'))).toBe(12);
    expect(arrowPath('reverse')).toContain('a4,4');
  });
});
