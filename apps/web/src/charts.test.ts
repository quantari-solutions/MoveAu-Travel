import { describe, expect, it } from 'vitest';
import { arcPath, axisTop, recentWeeks, ringSegments } from './charts';
import { weekStart, type LoggedTrip } from './tripLog';

describe('ring chart geometry', () => {
  it('shares the ring by value, in order, with a gap between neighbours', () => {
    const [a, b] = ringSegments([3, 1], 4);
    expect(a!.share).toBeCloseTo(0.75);
    expect(a!.start).toBeCloseTo(2);
    expect(a!.end).toBeCloseTo(268);
    expect(b!.start).toBeCloseTo(272);
    expect(b!.end).toBeCloseTo(358);
  });
  it('draws a lone part as the whole ring, and nothing for a zero part', () => {
    expect(ringSegments([5])).toEqual([{ start: 0, end: 360, share: 1 }]);
    const [none, all] = ringSegments([0, 5]);
    expect(none).toEqual({ start: 0, end: 0, share: 0 });
    expect(all).toEqual({ start: 0, end: 360, share: 1 });
    expect(ringSegments([0, 0]).every((part) => part.share === 0 && part.end === part.start)).toBe(true);
  });
  it('keeps a sliver wide enough to see', () => {
    const [big, sliver] = ringSegments([999, 1], 3);
    expect(sliver!.end - sliver!.start).toBeGreaterThanOrEqual(1);
    expect(big!.end).toBeLessThan(sliver!.start);
  });
  it('draws arcs clockwise from the top, and a full turn as two halves', () => {
    expect(arcPath(50, 50, 40, 0, 90)).toBe('M50.00,10.00A40,40 0 0 1 90.00,50.00');
    expect(arcPath(50, 50, 40, 0, 270)).toContain(' 0 1 1 ');
    expect(arcPath(50, 50, 40, 0, 360).match(/A/g)).toHaveLength(2);
  });
});

describe('the weeks behind the trend', () => {
  const now = new Date(2026, 11, 23, 15, 0).getTime(); // a Wednesday
  const trip = (startedAt: number): LoggedTrip => ({ id: String(startedAt), startedAt, endedAt: startedAt + 600_000, mode: 'drive', metres: 5_000, seconds: 600, arrived: true } as unknown as LoggedTrip);
  it('gives six weeks, oldest first, ending with the week under way', () => {
    const weeks = recentWeeks([trip(now - 3_600_000), trip(now - 8 * 86_400_000)], now);
    expect(weeks).toHaveLength(6);
    expect(weeks[5]!.current).toBe(true);
    expect(weeks[5]!.from).toBe(weekStart(now));
    expect(weeks.map((week) => week.summary.trips)).toEqual([0, 0, 0, 0, 1, 1]);
    for (let index = 1; index < weeks.length; index += 1) expect(weeks[index]!.from).toBeGreaterThan(weeks[index - 1]!.from);
  });
  it('tops the axis at the next half hour, never zero', () => {
    expect(axisTop(0)).toBe(1_800);
    expect(axisTop(1_801)).toBe(3_600);
  });
});
