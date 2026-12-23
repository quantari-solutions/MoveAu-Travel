/**
 * Geometry for the Dashboard's ring charts and the weeks behind its trend,
 * kept apart from the drawing so it can be tested.
 */
import { summariseWeek, weekBefore, weekStart, type LoggedTrip, type WeekSummary } from './tripLog';

export interface RingSegment {
  /** Degrees clockwise from the top. */
  start: number;
  end: number;
  /** 0 to 1 of the whole. */
  share: number;
}

/**
 * The ring's segments, in the order given, with a gap between neighbours so
 * the surface shows through. Parts of zero or less get no arc (start equals
 * end). A lone part is the whole ring with no gap. A sliver keeps at least one
 * degree, so it can still be seen and tapped.
 */
export function ringSegments(values: number[], gap = 3): RingSegment[] {
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  const drawn = values.filter((value) => value > 0).length;
  if (total <= 0) return values.map(() => ({ start: 0, end: 0, share: 0 }));
  const spare = drawn > 1 ? gap : 0;
  let at = 0;
  return values.map((value) => {
    if (value <= 0) return { start: at, end: at, share: 0 };
    const share = value / total;
    const sweep = share * 360;
    const start = at + spare / 2;
    const end = Math.max(start + 1, at + sweep - spare / 2);
    at += sweep;
    return { start, end, share };
  });
}

/** An SVG arc from `start` to `end` degrees (clockwise from the top) on a circle. A full turn is drawn as two halves. */
export function arcPath(cx: number, cy: number, radius: number, start: number, end: number): string {
  const point = (degrees: number) => {
    const angle = ((degrees - 90) * Math.PI) / 180;
    return `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`;
  };
  if (end - start >= 359.99) return `M${point(0)}A${radius},${radius} 0 1 1 ${point(180)}A${radius},${radius} 0 1 1 ${point(360)}`;
  return `M${point(start)}A${radius},${radius} 0 ${end - start > 180 ? 1 : 0} 1 ${point(end)}`;
}

export interface WeekOf {
  /** Monday 00:00 of the week. */
  from: number;
  summary: WeekSummary;
  /** True for the week still under way. */
  current: boolean;
}

/** The last `count` weeks, oldest first, ending with the week under way. */
export function recentWeeks(log: LoggedTrip[], now = Date.now(), count = 6): WeekOf[] {
  const weeks: WeekOf[] = [];
  let from = weekStart(now);
  let to = Number.POSITIVE_INFINITY;
  for (let index = 0; index < count; index += 1) {
    weeks.unshift({ from, summary: summariseWeek(log, from, to), current: index === 0 });
    to = from;
    from = weekBefore(from);
  }
  return weeks;
}

/** The top of a time axis: the next whole step above the largest value, never zero. */
export function axisTop(seconds: number, step = 30 * 60): number {
  return Math.max(step, Math.ceil(seconds / step) * step);
}
