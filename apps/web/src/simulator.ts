import { useSyncExternalStore } from 'react';
import type { Route, RouteIncident } from './api';
import { bearing, cumulative, snapToLine, speedLimitAt, type Point } from './nav';
import { simulate, getLocation, type Fix } from './location';

/**
 * The drive simulator, for testing without taking the car out. When it is on,
 * the phone's GPS is set aside and a car drives the planned route instead, at
 * the speeds the route says (Google's or the router's time for each stretch,
 * never above the posted limit), slowing for turns. Everything on the Map tab
 * reacts to it as it would on a real drive: turn-by-turn voice, rerouting,
 * cameras, speed warnings, incidents, food offers, tolls and closures.
 *
 * It follows the approach of the open-source GPS route simulators (BeepView's
 * route-gps-simulator and the route_simulator package): a position moved along
 * the real route's line, reported once a second like a phone's GPS. It runs
 * only on the phone; nothing about it is sent anywhere, except that a test
 * closure is sent as a point to keep away from when the route is planned again,
 * as a real closure would be.
 */

const SHOWN_KEY = 'moveau.simulator.v1';
/** Seconds of real time between simulated GPS readings: twice a second, so fast playback does not jump far. */
const TICK_MS = 500;
/** How quickly the car speeds up and slows down, m/s². */
const ACCELERATION = 2.5;
/** A turn coming up: the car slows to this (m/s, about 30 km/h) over the last stretch before it. */
const TURN_SPEED = 8.5;
const TURN_SLOWING_METRES = 60;
/** The slowest a moving car goes between turns, and the fastest when nothing says otherwise. */
const MIN_SPEED = 5;
const MAX_SPEED = 30;
/** The wrong turn: how far the car goes off the route before it waits for the new route. */
const DETOUR_METRES = 250;
const DETOUR_SPEED = 11;
/** The test closure: this far ahead of the car, or half way when the rest of the route is shorter. */
const CLOSURE_AHEAD_METRES = 1_500;

/** Valhalla manoeuvre types that are not turns: start, continue, stay straight, arrive. */
const STRAIGHT_TYPES = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 17, 22, 23, 24]);

export const SPEEDS = [1, 2, 5, 10] as const;
export type SimSpeed = (typeof SPEEDS)[number];

export interface SimulatorState {
  /** The simulator's panel is shown on the map (switched in Profile). */
  shown: boolean;
  /** The simulator is driving instead of the GPS. */
  on: boolean;
  playing: boolean;
  speed: SimSpeed;
  /** Has a route to drive. */
  hasRoute: boolean;
  /** How far along the route, and its length, metres. */
  metres: number;
  total: number;
  /** The car's speed now, km/h. */
  kmh: number;
  /** Off the route on purpose, waiting for the app to plan a new route. */
  detouring: boolean;
  /** A test closure ahead, placed from the panel. */
  closure: { lng: number; lat: number } | null;
}

interface Drive {
  route: Route;
  along: number[];
  metres: number;
  speed: number;
  detour: { from: Point; heading: number; metres: number } | null;
}

let state: SimulatorState = { shown: readShown(), on: false, playing: false, speed: 1, hasRoute: false, metres: 0, total: 0, kmh: 0, detouring: false, closure: null };
let drive: Drive | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let last = 0;
let parked: Point | null = null;
const listeners = new Set<() => void>();

function readShown(): boolean {
  try {
    return localStorage.getItem(SHOWN_KEY) === 'on';
  } catch {
    return false;
  }
}

function set(next: Partial<SimulatorState>): void {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

// ── The pure parts, tested on their own ───────────────────────────────────

/** The point `metres` along the line, and the way the line runs there (degrees from north). */
export function pointAt(line: Point[], along: number[], metres: number): { point: Point; heading: number } {
  if (line.length < 2) return { point: line[0] ?? [0, 0], heading: 0 };
  const total = along[along.length - 1] ?? 0;
  const at = Math.min(Math.max(metres, 0), total);
  let index = along.findIndex((value) => value > at) - 1;
  if (index < 0) index = at <= 0 ? 0 : line.length - 2;
  index = Math.min(index, line.length - 2);
  const a = line[index]!;
  const b = line[index + 1]!;
  const span = (along[index + 1] ?? 0) - (along[index] ?? 0);
  const share = span > 0 ? (at - (along[index] ?? 0)) / span : 0;
  return { point: [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share], heading: bearing(a, b) };
}

/**
 * The speed the car aims for at `metres` along the route, m/s: the route's own speed for that stretch (its
 * distance over its time), never above the posted limit, and slowing to about 30 km/h for a turn ahead.
 */
export function targetSpeed(route: Route, along: number[], metres: number): number {
  const steps = route.steps;
  const index = steps.findIndex((step) => metres >= (along[step.startIndex] ?? 0) && metres < (along[step.endIndex] ?? Infinity));
  const step = steps[index < 0 ? steps.length - 1 : index];
  let speed = step && step.durationSeconds > 0 ? step.distanceMetres / step.durationSeconds : 14;
  speed = Math.min(Math.max(speed, MIN_SPEED), MAX_SPEED);
  const limit = speedLimitAt(route.speedZones, metres);
  if (limit) speed = Math.min(speed, limit / 3.6);
  const next = index >= 0 ? steps[index + 1] : undefined;
  if (next && !STRAIGHT_TYPES.has(next.type)) {
    const toTurn = (along[next.startIndex] ?? 0) - metres;
    if (toTurn < TURN_SLOWING_METRES) speed = Math.min(speed, TURN_SPEED);
  }
  return speed;
}

/** Moves the speed towards the target, at most ACCELERATION a second. */
export function approach(current: number, target: number, seconds: number): number {
  const step = ACCELERATION * seconds;
  return current < target ? Math.min(target, current + step) : Math.max(target, current - step);
}

/** A point `metres` from `from` in the direction `heading` (degrees from north). */
export function offset(from: Point, heading: number, metres: number): Point {
  const rad = (heading * Math.PI) / 180;
  const north = Math.cos(rad) * metres;
  const east = Math.sin(rad) * metres;
  return [from[0] + east / (111_320 * Math.cos((from[1] * Math.PI) / 180)), from[1] + north / 110_540];
}

/** A test closure as the incident the app shows and plans around. It says plainly that it is a test. */
export function testClosure(at: { lng: number; lat: number }, route: Route | null): RouteIncident {
  const along = route ? cumulative(route.geometry) : [];
  const snap = route ? snapToLine(route.geometry, along, [at.lng, at.lat]) : null;
  return {
    incident: {
      id: 'simulator-test-closure',
      category: 'closure',
      severity: 'major',
      title: 'Test road closure (drive simulator)',
      description: 'Placed from the drive simulator to test rerouting. It is not a real closure.',
      location: at,
      roads: [],
      direction: null,
      isClosure: true,
      startedAt: null,
      lastUpdatedAt: null,
      expectedClearanceAt: null,
      ended: false,
      sourceRecordIds: [],
      sources: [],
    },
    metresAlongRoute: Math.round(snap?.metresAlong ?? 0),
    metresFromRoute: Math.round(snap?.metresFromLine ?? 0),
  };
}

// ── Driving ───────────────────────────────────────────────────────────────

function report(point: Point, heading: number | null, speed: number): void {
  const fix: Fix = { lng: point[0], lat: point[1], accuracy: 5, heading: speed > 0.7 ? heading : null, speed, at: Date.now() };
  parked = point;
  simulate(fix);
}

function tick(): void {
  const now = Date.now();
  const seconds = Math.min((now - last) / 1000, 2) * state.speed;
  last = now;
  if (!drive) {
    if (parked) report(parked, null, 0);
    return;
  }
  if (drive.detour) {
    const detour = drive.detour;
    if (state.playing && detour.metres < DETOUR_METRES) detour.metres = Math.min(DETOUR_METRES, detour.metres + DETOUR_SPEED * seconds);
    const moving = state.playing && detour.metres < DETOUR_METRES;
    report(offset(detour.from, detour.heading, detour.metres), detour.heading, moving ? DETOUR_SPEED : 0);
    set({ kmh: moving ? Math.round(DETOUR_SPEED * 3.6) : 0 });
    return;
  }
  const total = drive.along[drive.along.length - 1] ?? 0;
  if (state.playing && drive.metres < total) {
    drive.speed = approach(drive.speed, targetSpeed(drive.route, drive.along, drive.metres), seconds);
    drive.metres = Math.min(total, drive.metres + drive.speed * seconds);
  } else drive.speed = approach(drive.speed, 0, seconds);
  if (drive.metres >= total) {
    drive.speed = 0;
    if (state.playing) set({ playing: false });
  }
  const at = pointAt(drive.route.geometry, drive.along, drive.metres);
  report(at.point, at.heading, drive.speed);
  set({ metres: Math.round(drive.metres), total: Math.round(total), kmh: Math.round(drive.speed * 3.6) });
}

function run(): void {
  if (timer) return;
  last = Date.now();
  timer = setInterval(tick, TICK_MS);
  tick();
}

function halt(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Shows or hides the simulator's panel on the map. Hiding it also stops it. */
export function showSimulator(shown: boolean): void {
  try {
    localStorage.setItem(SHOWN_KEY, shown ? 'on' : 'off');
  } catch {
    // Not kept; it is shown for this session.
  }
  if (!shown) setSimulatorOn(false);
  set({ shown });
}

/** Switches the simulator on (the car replaces the GPS) or off (the GPS comes back). */
export function setSimulatorOn(on: boolean): void {
  if (on === state.on) return;
  if (on) {
    const fix = getLocation().fix;
    // Starts where the phone is, or in the middle of Sydney when it has no position yet.
    parked = parked ?? (fix ? [fix.lng, fix.lat] : [151.2093, -33.8688]);
    set({ on: true });
    run();
  } else {
    halt();
    drive = null;
    set({ on: false, playing: false, hasRoute: false, metres: 0, total: 0, kmh: 0, detouring: false, closure: null });
    simulate(null);
  }
}

/**
 * The route the car drives: called by the Map tab when guidance starts and whenever it moves to a new route
 * (a reroute, a better route, a change of tolls). The car carries on from where it is on the new route, or
 * starts at the beginning when it is far from it (a new trip from another place).
 */
export function simulatorRoute(route: Route | null): void {
  if (!state.on) return;
  if (!route || route.geometry.length < 2) {
    drive = null;
    set({ hasRoute: false, metres: 0, total: 0, detouring: false });
    return;
  }
  const along = cumulative(route.geometry);
  const here = parked;
  const snap = here ? snapToLine(route.geometry, along, here) : null;
  const near = snap && snap.metresFromLine < 250;
  const metres = near ? snap.metresAlong : 0;
  if (!near) parked = route.geometry[0]!;
  drive = { route, along, metres, speed: near ? (drive?.speed ?? 0) : 0, detour: null };
  set({ hasRoute: true, metres: Math.round(metres), total: Math.round(along[along.length - 1] ?? 0), detouring: false });
  tick();
}

export function playSimulator(playing: boolean): void {
  if (!state.on) return;
  set({ playing });
}

export function setSimulatorSpeed(speed: SimSpeed): void {
  set({ speed });
}

/** Jumps to a share of the way along the route (0 to 1), for skipping ahead. */
export function seekSimulator(share: number): void {
  if (!drive || drive.detour) return;
  const total = drive.along[drive.along.length - 1] ?? 0;
  drive.metres = Math.min(Math.max(share, 0), 1) * total;
  tick();
}

/** Leaves the route on purpose, to test rerouting: the car turns off to the right and waits for the new route. */
export function wrongTurn(): void {
  if (!drive || drive.detour) return;
  const at = pointAt(drive.route.geometry, drive.along, drive.metres);
  drive.detour = { from: at.point, heading: (at.heading + 90) % 360, metres: 0 };
  set({ detouring: true, playing: true });
}

/** Places a test closure ahead of the car on the route, or takes it away. */
export function placeTestClosure(on: boolean): void {
  if (!on || !drive) return set({ closure: null });
  const total = drive.along[drive.along.length - 1] ?? 0;
  const ahead = Math.min(drive.metres + CLOSURE_AHEAD_METRES, drive.metres + (total - drive.metres) / 2);
  const at = pointAt(drive.route.geometry, drive.along, ahead).point;
  set({ closure: { lng: at[0], lat: at[1] } });
}

export function getSimulator(): SimulatorState {
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSimulator(): SimulatorState {
  return useSyncExternalStore(subscribe, getSimulator);
}
