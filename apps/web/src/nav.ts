import type { Route, RouteIncident, RouteStep } from './api';

/**
 * Turn-by-turn guidance worked out on the phone from a route and the latest
 * position: where on the route the traveller is, the next manoeuvre, what to
 * say and when, and whether they have left the route.
 */

type Point = [number, number];

const EARTH = 6_371_008.8;
const RAD = Math.PI / 180;

export function metresBetween(a: Point, b: Point): number {
  const h = Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass bearing from a to b, degrees clockwise from north. */
export function bearing(a: Point, b: Point): number {
  const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
  const x = Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) - Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Cumulative distance from the start of the line to each of its points. */
export function cumulative(line: Point[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1]! + metresBetween(line[i - 1]!, line[i]!));
  return out;
}

export interface Snap {
  /** The point on the line nearest the position. */
  point: Point;
  metresFromLine: number;
  metresAlong: number;
  segment: number;
}

/**
 * The nearest point of the line to `point`, searching only from segment
 * `from` onwards when given (so a route that doubles back is not confused).
 */
export function snapToLine(line: Point[], along: number[], point: Point, from = 0, to = line.length - 1): Snap {
  const kx = Math.cos(point[1] * RAD) * RAD * EARTH;
  const ky = RAD * EARTH;
  let best: Snap | null = null;
  for (let i = Math.max(0, from); i < Math.min(to, line.length - 1); i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const ax = (a[0] - point[0]) * kx;
    const ay = (a[1] - point[1]) * ky;
    const dx = (b[0] - a[0]) * kx;
    const dy = (b[1] - a[1]) * ky;
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
    const distance = Math.hypot(ax + t * dx, ay + t * dy);
    if (!best || distance < best.metresFromLine) {
      best = { point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], metresFromLine: distance, metresAlong: along[i]! + t * (along[i + 1]! - along[i]!), segment: i };
    }
  }
  return best ?? { point: line[0]!, metresFromLine: metresBetween(line[0]!, point), metresAlong: 0, segment: 0 };
}

export interface Progress {
  snap: Snap;
  /** Index of the step being driven, walked or ridden now. */
  stepIndex: number;
  /** The manoeuvre to make next (the end of the current step), or null on the last step. */
  next: RouteStep | null;
  metresToNext: number;
  metresLeft: number;
  secondsLeft: number;
  offRoute: boolean;
  arrived: boolean;
  /** Direction of the route here, for pointing the map. */
  routeBearing: number;
}

export interface Tracker {
  route: Route;
  along: number[];
  /** Furthest segment reached, so the snap does not jump back to an earlier pass of the same road. */
  segment: number;
  offRouteCount: number;
}

export function track(route: Route): Tracker {
  return { route, along: cumulative(route.geometry), segment: 0, offRouteCount: 0 };
}

/** How far off the line counts as off the route, allowing for the phone's accuracy. */
export function offRouteLimit(mode: Route['mode'], accuracy: number): number {
  return (mode === 'drive' ? 50 : 35) + Math.min(Math.max(accuracy, 0), 60);
}

/** Moves the tracker on with a new position. Two readings in a row off the line count as off the route. */
export function advance(tracker: Tracker, position: Point, accuracy = 10): Progress {
  const { route, along } = tracker;
  const line = route.geometry;
  // Look a little behind the furthest point reached, and ahead as far as needed.
  const behind = Math.max(0, tracker.segment - 3);
  let snap = snapToLine(line, along, position, behind);
  // A big jump forward with a poor fix is more likely noise than progress; a full search covers loops and restarts.
  if (snap.metresFromLine > 120) snap = snapToLine(line, along, position, 0);
  tracker.segment = Math.max(tracker.segment, snap.segment);
  const off = snap.metresFromLine > offRouteLimit(route.mode, accuracy);
  tracker.offRouteCount = off ? tracker.offRouteCount + 1 : 0;

  const steps = route.steps;
  let stepIndex = steps.findIndex((step) => snap.segment >= step.startIndex && snap.segment < step.endIndex);
  if (stepIndex < 0) stepIndex = steps.length - 1;
  const next = steps[stepIndex + 1] ?? null;
  const total = along[along.length - 1] ?? 0;
  const nextAt = next ? (along[next.startIndex] ?? total) : total;
  const metresLeft = Math.max(0, total - snap.metresAlong);
  const share = route.distanceMetres > 0 ? metresLeft / Math.max(total, 1) : 0;
  const a = line[snap.segment]!;
  const b = line[Math.min(snap.segment + 1, line.length - 1)]!;
  return {
    snap,
    stepIndex,
    next,
    metresToNext: Math.max(0, nextAt - snap.metresAlong),
    metresLeft,
    secondsLeft: Math.round(route.durationSeconds * share),
    offRoute: tracker.offRouteCount >= 2,
    arrived: metresLeft < (route.mode === 'drive' ? 30 : 15) || metresBetween(position, line[line.length - 1]!) < 20,
    routeBearing: a === b ? 0 : bearing(a, b),
  };
}

/** Incidents still ahead on the route, nearest first. */
export function incidentsAhead(incidents: RouteIncident[], metresAlong: number, within = 5_000): RouteIncident[] {
  return incidents.filter((item) => item.metresAlongRoute >= metresAlong - 50 && item.metresAlongRoute - metresAlong <= within).sort((a, b) => a.metresAlongRoute - b.metresAlongRoute);
}

/** "In 400 metres", "In 1.5 kilometres": distances as spoken. */
export function spokenDistance(metres: number): string {
  if (metres >= 950) {
    const km = Math.round(metres / 100) / 10;
    return `${km % 1 === 0 ? km.toFixed(0) : km.toFixed(1)} kilometre${km === 1 ? '' : 's'}`;
  }
  const rounded = metres >= 100 ? Math.round(metres / 50) * 50 : Math.max(10, Math.round(metres / 10) * 10);
  return `${rounded} metres`;
}

/** "400 m", "1.5 km": distances as shown. */
export function shortDistance(metres: number): string {
  if (metres >= 950) return `${(metres / 1000).toFixed(metres >= 10_000 ? 0 : 1)} km`;
  return `${metres >= 100 ? Math.round(metres / 50) * 50 : Math.max(10, Math.round(metres / 10) * 10)} m`;
}

export interface Announcer {
  /** Which announcements have been made for which step: "far", "near", "now". */
  said: Map<number, Set<string>>;
}

export const announcer = (): Announcer => ({ said: new Map() });

/**
 * What to say now, if anything: once well ahead of a turn, once shortly
 * before it, and once at it. Thresholds grow with speed so there is time to act.
 */
export function announcement(state: Announcer, progress: Progress, speed: number | null, mode: Route['mode']): string | null {
  const next = progress.next;
  if (!next) return null;
  const index = progress.stepIndex + 1;
  const said = state.said.get(index) ?? new Set<string>();
  state.said.set(index, said);
  const metresPerSecond = speed && speed > 0 ? speed : mode === 'drive' ? 14 : mode === 'cycle' ? 5 : 1.4;
  const far = Math.max(mode === 'drive' ? 400 : 150, metresPerSecond * 25);
  const near = Math.max(mode === 'drive' ? 120 : 40, metresPerSecond * 8);
  const now = Math.max(mode === 'drive' ? 40 : 15, metresPerSecond * 3);
  const say = (key: string, text: string | null) => {
    said.add(key);
    return text;
  };
  const instruction = next.spokenBefore ?? next.instruction;
  if (progress.metresToNext <= now && !said.has('now')) {
    said.add('near');
    said.add('far');
    return say('now', instruction);
  }
  if (progress.metresToNext <= near && !said.has('near')) {
    said.add('far');
    return say('near', `In ${spokenDistance(progress.metresToNext)}, ${lowerFirst(next.spokenAlert ?? instruction)}`);
  }
  // The "far" warning is only worth saying when the manoeuvre is still a good way off.
  if (progress.metresToNext <= far && progress.metresToNext > near * 1.5 && !said.has('far')) {
    return say('far', `In ${spokenDistance(progress.metresToNext)}, ${lowerFirst(next.spokenAlert ?? instruction)}`);
  }
  return null;
}

const lowerFirst = (text: string) => (text ? text[0]!.toLowerCase() + text.slice(1) : text);

/** A simple arrow for a Valhalla manoeuvre type. */
export function turnSymbol(type: number): string {
  if ([9, 10, 11, 20].includes(type)) return '↱';
  if ([14, 15, 16, 21].includes(type)) return '↰';
  if ([12, 13].includes(type)) return '⤵';
  if (type === 4 || type === 5 || type === 6) return '⚑';
  if ([26, 27].includes(type)) return '⟳';
  if ([18, 19, 37, 38].includes(type)) return '⤴';
  return '↑';
}

/** A circle as a polygon, for the accuracy ring around the position. */
export function circle(centre: Point, radiusMetres: number, steps = 48): Point[] {
  const out: Point[] = [];
  const dLat = radiusMetres / (EARTH * RAD);
  const dLng = dLat / Math.max(0.01, Math.cos(centre[1] * RAD));
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    out.push([centre[0] + dLng * Math.cos(angle), centre[1] + dLat * Math.sin(angle)]);
  }
  return out;
}

/** Arrival time as shown, e.g. "3:42 pm". */
export function arrivalTime(secondsLeft: number, now = Date.now()): string {
  return new Date(now + secondsLeft * 1000).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
}
