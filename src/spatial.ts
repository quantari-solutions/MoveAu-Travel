import type { Coordinate, Geometry } from './model.ts';

export function coordinate(value: unknown): Coordinate | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const [x, y] = value;
  return typeof x === 'number' && typeof y === 'number' && Math.abs(x) <= 180 && Math.abs(y) <= 90 ? [x, y] : null;
}

const rad = Math.PI / 180;
export function distanceMetres(left: Coordinate, right: Coordinate): number {
  const [x1, y1] = left.map(n => n * rad);
  const [x2, y2] = right.map(n => n * rad);
  const h = Math.sin((y2 - y1) / 2) ** 2 + Math.cos(y1) * Math.cos(y2) * Math.sin((x2 - x1) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

// Candidate prefilter only. The route provider supplies actual detour metrics.
export function inCorridor(point: Coordinate, line: Geometry, metres: number): boolean {
  const xScale = 111195 * Math.cos(point[1] * rad);
  for (let index = 1; index < line.length; index++) {
    const [start, end] = [line[index - 1], line[index]];
    const ax = (start[0] - point[0]) * xScale;
    const ay = (start[1] - point[1]) * 111195;
    const dx = (end[0] - start[0]) * xScale;
    const dy = (end[1] - start[1]) * 111195;
    const length = dx * dx + dy * dy;
    const fraction = length === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length));
    if (Math.hypot(ax + fraction * dx, ay + fraction * dy) <= metres) return true;
  }
  return line.length === 1 && distanceMetres(point, line[0]) <= metres;
}
