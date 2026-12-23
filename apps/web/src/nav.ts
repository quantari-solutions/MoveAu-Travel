import { laneWords } from './lanes';
import type { Route, RouteCamera, RouteCameraRoad, RouteIncident, RouteStep, SpeedZone } from './api';

/**
 * Turn-by-turn guidance worked out on the phone from a route and the latest
 * position: where on the route the traveller is, the next manoeuvre, what to
 * say and when, and whether they have left the route.
 */

export type Point = [number, number];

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

/** The part of the line already covered: from its start to the snapped position. Empty before any of it is. */
export function travelledLine(line: Point[], snap: Pick<Snap, 'point' | 'segment' | 'metresAlong'>): Point[] {
  if (line.length < 2 || snap.metresAlong <= 0) return [];
  return [...line.slice(0, Math.min(snap.segment, line.length - 1) + 1), snap.point];
}

/**
 * The nearest point of the line to `point`, searching only from segment
 * `from` onwards when given (so a route that doubles back is not confused).
 */
export function snapToLine(line: Point[], along: number[], point: Point, from = 0, to = line.length - 1): Snap {
  let best: Snap | null = null;
  for (let i = Math.max(0, from); i < Math.min(to, line.length - 1); i++) {
    const snap = snapToSegment(line, along, point, i);
    if (!best || snap.metresFromLine < best.metresFromLine) best = snap;
  }
  return best ?? lineStart(line, point);
}

const lineStart = (line: Point[], point: Point): Snap => ({ point: line[0]!, metresFromLine: metresBetween(line[0]!, point), metresAlong: 0, segment: 0 });

/** The nearest point of one segment, going no further along the line than `until` metres when given. */
function snapToSegment(line: Point[], along: number[], point: Point, i: number, until = Number.POSITIVE_INFINITY): Snap {
  const kx = Math.cos(point[1] * RAD) * RAD * EARTH;
  const ky = RAD * EARTH;
  const a = line[i]!;
  const b = line[i + 1]!;
  const ax = (a[0] - point[0]) * kx;
  const ay = (a[1] - point[1]) * ky;
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * ky;
  const length2 = dx * dx + dy * dy;
  const length = along[i + 1]! - along[i]!;
  const furthest = length > 0 ? Math.max(0, Math.min(1, (until - along[i]!) / length)) : 1;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(furthest, -(ax * dx + ay * dy) / length2));
  return { point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], metresFromLine: Math.hypot(ax + t * dx, ay + t * dy), metresAlong: along[i]! + t * length, segment: i };
}

/** How far ahead of the last known progress the next position is first looked for: more than anyone covers between two fixes. */
const LOOK_AHEAD = 500;
/**
 * Where two parts of the line are about as near (out and back on one road), the part closest to the progress so far wins:
 * each metre further ahead counts as this much further from the line, and each metre back as more, since travel goes forward.
 */
const AHEAD_WEIGHT = 0.03;
const BEHIND_WEIGHT = 0.15;
/** Counted against a part of the line that runs the opposite way to the phone's heading, when the heading is known. */
const OPPOSITE_METRES = 50;

/**
 * The point of the line that best fits a position, given the progress so far: looked for from segment `from` to a little
 * way ahead, and over the whole line only when nothing there is within `poor` metres. So a route that comes back along the
 * same road, or ends where it starts, does not jump to its return leg.
 */
export function snapNear(line: Point[], along: number[], point: Point, progress: number, from: number, poor: number, heading: number | null = null): Snap {
  const search = (first: number, until: number): Snap | null => {
    let best: Snap | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let i = Math.max(0, first); i < line.length - 1 && along[i]! <= until; i++) {
      const snap = snapToSegment(line, along, point, i, until);
      const moved = snap.metresAlong - progress;
      let score = snap.metresFromLine + (moved >= 0 ? moved * AHEAD_WEIGHT : -moved * BEHIND_WEIGHT);
      if (score >= bestScore) continue;
      if (heading !== null && Math.abs(((bearing(line[i]!, line[i + 1]!) - heading + 540) % 360) - 180) > 120) score += OPPOSITE_METRES;
      if (score < bestScore) {
        best = snap;
        bestScore = score;
      }
    }
    return best;
  };
  const near = search(from, progress + LOOK_AHEAD);
  // A best fit at the very end of the stretch looked at means the traveller may be further on still.
  if (near && near.metresFromLine <= poor && near.metresAlong < progress + LOOK_AHEAD - 1) return near;
  return search(0, Number.POSITIVE_INFINITY) ?? lineStart(line, point);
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
  /** Metres along the route at the furthest point reached. */
  metres: number;
  offRouteCount: number;
  /**
   * The latest live estimate for the rest of the route (from a fresh check on the same roads): the time it gave and how
   * far was left then. The time left is scaled from it, so traffic building up ahead shows in the arrival time.
   */
  live?: { secondsLeft: number; metresLeft: number };
}

export function track(route: Route): Tracker {
  return { route, along: cumulative(route.geometry), segment: 0, metres: 0, offRouteCount: 0 };
}

/** A fix worse than this (tunnels, city canyons) is not trusted to say the car left the route. */
export const UNTRUSTED_ACCURACY = 100;

/** Takes a fresh estimate of the rest of the route, from a check that came back on the same roads. */
export function updateLive(tracker: Tracker, secondsLeft: number, metresLeft: number): void {
  if (secondsLeft > 0 && metresLeft > 0) tracker.live = { secondsLeft, metresLeft };
}

/** Time left: the live estimate scaled to the distance left since, or the route's own estimate when there is none. */
export function timeLeft(tracker: Tracker, metresLeft: number, total: number): number {
  const live = tracker.live;
  if (live && metresLeft <= live.metresLeft + 50) return Math.round(live.secondsLeft * Math.min(1, metresLeft / live.metresLeft));
  const share = tracker.route.distanceMetres > 0 ? metresLeft / Math.max(total, 1) : 0;
  return Math.round(tracker.route.durationSeconds * share);
}

/** How far off the line counts as off the route, allowing for the phone's accuracy. */
export function offRouteLimit(mode: Route['mode'], accuracy: number): number {
  return (mode === 'drive' ? 50 : 35) + Math.min(Math.max(accuracy, 0), 60);
}

/** This far back along the route is going back, not a shaky position. */
const WENT_BACK = 300;
/** Close to the end point only counts as there when no more than this is left to travel: a round trip starts at its end. */
const NEARLY_THERE = 100;

/** Moves the tracker on with a new position. Two readings in a row off the line count as off the route. */
export function advance(tracker: Tracker, position: Point, accuracy = 10): Progress {
  const { route, along } = tracker;
  const line = route.geometry;
  const limit = offRouteLimit(route.mode, accuracy);
  // Look a little behind the furthest point reached and a little ahead; the whole route only when the position fits neither (a long gap between fixes).
  const snap = snapNear(line, along, position, tracker.metres, tracker.segment - 3, limit);
  const off = snap.metresFromLine > limit;
  // Well back along the route on a good fix: the traveller has gone back, and the progress goes back with them.
  const wentBack = !off && accuracy <= UNTRUSTED_ACCURACY && snap.metresAlong < tracker.metres - WENT_BACK;
  if (wentBack || snap.metresAlong > tracker.metres) {
    tracker.segment = snap.segment;
    tracker.metres = snap.metresAlong;
  }
  // A poor fix neither counts towards leaving the route nor clears it: tunnels (M5, M8) and tall buildings throw the position about.
  if (accuracy <= UNTRUSTED_ACCURACY) tracker.offRouteCount = off ? tracker.offRouteCount + 1 : 0;

  const steps = route.steps;
  let stepIndex = steps.findIndex((step) => snap.segment >= step.startIndex && snap.segment < step.endIndex);
  if (stepIndex < 0) stepIndex = steps.length - 1;
  const next = steps[stepIndex + 1] ?? null;
  const total = along[along.length - 1] ?? 0;
  const nextAt = next ? (along[next.startIndex] ?? total) : total;
  const metresLeft = Math.max(0, total - snap.metresAlong);
  const a = line[snap.segment]!;
  const b = line[Math.min(snap.segment + 1, line.length - 1)]!;
  return {
    snap,
    stepIndex,
    next,
    metresToNext: Math.max(0, nextAt - snap.metresAlong),
    metresLeft,
    secondsLeft: timeLeft(tracker, metresLeft, total),
    offRoute: tracker.offRouteCount >= 2,
    arrived: metresLeft < (route.mode === 'drive' ? 30 : 15) || (metresLeft < NEARLY_THERE && metresBetween(position, line[line.length - 1]!) < 20),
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
  // Which lane to be in, said with the warnings ahead of the turn (at the turn itself it is too late to change).
  const lane = mode === 'drive' ? laneWords(next.lanes) : null;
  const ahead = (words: string) => (lane ? `${words.replace(/[.!]\s*$/, '')}. ${lane}.` : words);
  if (progress.metresToNext <= now && !said.has('now')) {
    said.add('near');
    said.add('far');
    return say('now', instruction);
  }
  if (progress.metresToNext <= near && !said.has('near')) {
    said.add('far');
    return say('near', ahead(`In ${spokenDistance(progress.metresToNext)}, ${lowerFirst(next.spokenAlert ?? instruction)}`));
  }
  // The "far" warning is only worth saying when the manoeuvre is still a good way off.
  if (progress.metresToNext <= far && progress.metresToNext > near * 1.5 && !said.has('far')) {
    return say('far', ahead(`In ${spokenDistance(progress.metresToNext)}, ${lowerFirst(next.spokenAlert ?? instruction)}`));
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

// ---------------------------------------------------------------------------
// Speed cameras
// ---------------------------------------------------------------------------

/**
 * How far ahead a camera is announced: 12 seconds of travel at the current
 * speed, at least 150 m and at most 600 m (the timing Vela, an open-source
 * navigator, settled on). Nothing is said while stopped or crawling.
 */
export function cameraWarnDistance(speed: number | null): number | null {
  if (speed === null || !(speed >= 2)) return null;
  return Math.min(600, Math.max(150, speed * 12));
}

/** Cameras still ahead within `within` metres, nearest first. A camera just passed (up to 40 m behind) is not ahead. */
export function camerasAhead(cameras: RouteCamera[], metresAlong: number, within: number): RouteCamera[] {
  return cameras.filter((item) => item.metresAlongRoute >= metresAlong - 40 && item.metresAlongRoute - metresAlong <= within).sort((a, b) => a.metresAlongRoute - b.metresAlongRoute);
}

export function cameraName(camera: RouteCamera['camera']): string {
  return camera.kind === 'red_light' ? 'Red-light speed camera' : 'Speed camera';
}

/** "Speed camera ahead, in 400 metres. School zone." */
export function cameraWords(item: RouteCamera, metresAhead: number): string {
  return `${cameraName(item.camera)} ahead, in ${spokenDistance(Math.max(0, metresAhead))}.${item.camera.schoolZone ? ' School zone.' : ''}`;
}

/** The mobile-camera road the driver is on, or joins within 300 m, if any. */
export function cameraRoadHere(roads: RouteCameraRoad[], metresAlong: number): RouteCameraRoad | null {
  return roads.find((road) => metresAlong >= road.metresAlongRoute - 300 && metresAlong <= road.metresAlongRoute + road.lengthMetres) ?? null;
}

// ---------------------------------------------------------------------------
// Speed limits
// ---------------------------------------------------------------------------

/** How far over the posted limit, km/h, before the warning shows: 10 km/h over, never under. */
export const OVER_LIMIT_KMH = 10;

/** The posted limit at this point of the route, km/h, or null where it is not known. */
export function speedLimitAt(zones: SpeedZone[] | undefined, metresAlong: number): number | null {
  return zones?.find((zone) => metresAlong >= zone.startMetres && metresAlong < zone.endMetres)?.kmh ?? null;
}

/** The phone's speed in km/h, rounded, or null when the phone does not report one. */
export function kmhOf(speed: number | null): number | null {
  return speed === null || !Number.isFinite(speed) || speed < 0 ? null : Math.round(speed * 3.6);
}

/** Whether the driver is 10 km/h or more over the limit. Unknown speed or limit is never a warning. */
export function overLimit(kmh: number | null, limit: number | null): boolean {
  return kmh !== null && limit !== null && kmh >= limit + OVER_LIMIT_KMH;
}

/** "You're 12 kilometres an hour over the limit. Slow down to 60." */
export function overLimitWords(kmh: number, limit: number): string {
  return `You're ${kmh - limit} kilometres an hour over the limit. Slow down to ${limit}.`;
}

// ---------------------------------------------------------------------------
// Faster routes while driving
// ---------------------------------------------------------------------------

/** Base interval between checks for a better route; jittered ±25% so phones do not all ask at once. */
export const RECHECK_MS = 120_000;
export const MIN_SAVING_SECONDS = 90;
/** No checks this close to the destination: a change would not be worth the distraction. */
const NEAR_DESTINATION = 1_500;

export function recheckDelay(random: () => number = Math.random): number {
  return Math.round(RECHECK_MS * (0.75 + 0.5 * random()));
}

/** Whether to look for a better route now: on the route, not nearly there, with a fix good enough to trust. */
export function canRecheck(progress: Progress, accuracy: number): boolean {
  return !progress.offRoute && !progress.arrived && progress.metresLeft > NEAR_DESTINATION && accuracy <= 30;
}

/**
 * Whether a candidate follows the same roads as the rest of the current
 * route, all the way to the end: no part of either is more than `within`
 * metres from the other. Such a candidate is the same route re-estimated, not
 * an alternative worth offering.
 */
export function sameCourse(current: Point[], along: number[], candidate: Point[], fromSegment: number, within = 250): boolean {
  if (candidate.length < 2 || current.length < 2) return true;
  const from = Math.max(0, Math.min(fromSegment - 3, current.length - 2));
  const candidateAlong = cumulative(candidate);
  for (const point of everySoOften(candidate, candidateAlong, 0)) {
    if (snapToLine(current, along, point, from).metresFromLine > within) return false;
  }
  // And the other way round: a part of the current route that the candidate leaves out makes it a different way.
  const start = snapNear(current, along, candidate[0]!, along[Math.max(0, fromSegment)] ?? 0, from, within).metresAlong;
  for (const point of everySoOften(current, along, start)) {
    if (snapToLine(candidate, candidateAlong, point).metresFromLine > within) return false;
  }
  return true;
}

/** Points along a line from `start` metres to its end, a fixed step apart: enough to compare two routes without checking every bend. */
function everySoOften(line: Point[], along: number[], start: number, step = 200): Point[] {
  const out: Point[] = [];
  let next = start;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const length = along[i + 1]! - along[i]!;
    for (; next < along[i + 1]!; next += step) {
      const t = (next - along[i]!) / length;
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  out.push(line[line.length - 1]!);
  return out;
}

/** A new route is offered only when it saves at least a minute and a half and is not absurdly short (a sign the estimate is off). */
export function worthOffering(secondsLeft: number, candidateSeconds: number): boolean {
  return secondsLeft - candidateSeconds >= MIN_SAVING_SECONDS && candidateSeconds >= 0.4 * secondsLeft;
}

/**
 * The way most drivers think about a jam: sitting still feels worse than a few extra turns. A route that keeps off the
 * traffic is offered when the current one is held up by five minutes or more, the other has at most half that delay,
 * and it costs no more than two minutes extra.
 */
export const KEEP_MOVING_DELAY = 300;
export const KEEP_MOVING_EXTRA = 120;
export function keepsMoving(currentDelay: number | undefined, secondsLeft: number, candidate: Pick<Route, 'durationSeconds' | 'trafficDelaySeconds'>): boolean {
  if (currentDelay === undefined || candidate.trafficDelaySeconds === undefined) return false;
  if (currentDelay < KEEP_MOVING_DELAY) return false;
  return candidate.trafficDelaySeconds <= currentDelay / 2 && candidate.durationSeconds - secondsLeft <= KEEP_MOVING_EXTRA;
}

/** "There's a way around the traffic ahead…" */
export function keepMovingWords(savingSeconds: number, delaySeconds: number): string {
  const jam = Math.max(1, Math.round(delaySeconds / 60));
  const base = `Traffic ahead is adding about ${jam} minute${jam === 1 ? '' : 's'}. There's a way around it`;
  if (savingSeconds >= 60) {
    const minutes = Math.round(savingSeconds / 60);
    return `${base} that saves ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  return `${base}: about the same time, but it keeps you moving.`;
}

/** Road closures still ahead on the route, as points for the router to keep away from. */
export function closuresAhead(incidents: RouteIncident[], metresAlong: number): Array<{ lng: number; lat: number }> {
  return incidentsAhead(incidents, metresAlong, 50_000)
    .filter((item) => item.incident.isClosure)
    .map((item) => item.incident.location)
    .slice(0, 20);
}

/** The reported road closures on a route (where they are), for asking again with them kept away from. */
export function closuresOn(incidents: RouteIncident[]): Array<{ lng: number; lat: number }> {
  return incidents.filter((item) => item.incident.isClosure).map((item) => item.incident.location).slice(0, 20);
}

/** "A faster route is available, saving 4 minutes." */
export function offerWords(savingSeconds: number, avoidsClosure: boolean): string {
  const minutes = Math.max(1, Math.round(savingSeconds / 60));
  if (avoidsClosure) return `A route around the road closure is available${savingSeconds >= MIN_SAVING_SECONDS ? `, saving ${minutes} minute${minutes === 1 ? '' : 's'}` : ''}.`;
  return `A faster route is available, saving ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}
