import { useSyncExternalStore } from 'react';
import type { LngLat } from '@moveau/shared-types';
import { recordProblem } from './diagnostics';
import { isNative } from './native';

/**
 * The traveller's position, kept up to date while the app is open, like the
 * blue dot in a maps app. It starts when the app opens. The operating system
 * asks once for permission; after that, the position follows the phone.
 * It stays on the phone: it is sent to the MoveAU server only to find what is
 * nearby or plan a route, and the server does not store it.
 */

export interface Fix extends LngLat {
  /** Metres, as the phone reports it (68% confidence). */
  accuracy: number;
  /** Degrees clockwise from north, when the phone is moving; otherwise null. */
  heading: number | null;
  /** Metres per second, or null. */
  speed: number | null;
  at: number;
}

export type LocationStatus = 'off' | 'starting' | 'on' | 'denied' | 'unavailable' | 'unsupported';

export interface LocationState {
  status: LocationStatus;
  fix: Fix | null;
}

let state: LocationState = { status: 'off', fix: null };
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;
let starting: Promise<void> | null = null;

/** Counts positions received, so Refresh can wait for the next one. */
let received = 0;

/** While the drive simulator is on, its car stands in for the phone's GPS; the real position is kept for when it stops. */
let simulating = false;
let realFix: Fix | null = null;
let realStatus: LocationStatus = 'off';

/** The drive simulator's position, or null to go back to the phone's GPS. */
export function simulate(fix: Fix | null): void {
  if (fix) {
    simulating = true;
    set({ status: 'on', fix });
  } else if (simulating) {
    simulating = false;
    set({ status: realStatus, fix: realFix });
  }
}

export function isSimulating(): boolean {
  return simulating;
}

/** A reading from the phone: shown, unless the simulator is driving. */
function fromPhone(next: Partial<LocationState>): void {
  if (next.fix) realFix = next.fix;
  if (next.status) realStatus = next.status;
  if (!simulating) set(next);
}

function set(next: Partial<LocationState>): void {
  if (next.fix) received++;
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function fromCoords(coords: { longitude: number; latitude: number; accuracy: number; heading?: number | null; speed?: number | null }, at: number): Fix {
  // Heading is only meaningful while moving; a phone standing still reports noise or NaN.
  const moving = coords.speed !== null && coords.speed !== undefined && coords.speed > 0.7;
  const heading = moving && coords.heading !== null && coords.heading !== undefined && Number.isFinite(coords.heading) ? coords.heading : null;
  return { lng: coords.longitude, lat: coords.latitude, accuracy: coords.accuracy, heading, speed: coords.speed ?? null, at };
}

function failed(reason: 'denied' | 'unavailable', message: string): void {
  // A refusal is the traveller's choice, not a fault. Anything else is worth knowing about.
  if (reason === 'unavailable') recordProblem('location', message);
  fromPhone({ status: reason });
}

/** Starts following the phone's position. Safe to call more than once. */
export function startLocation(): Promise<void> {
  if (stop || starting) return starting ?? Promise.resolve();
  if (!simulating) set({ status: state.fix ? 'on' : 'starting' });
  starting = (async () => {
    if (isNative()) {
      const { Geolocation } = await import('@capacitor/geolocation');
      try {
        const permission = await Geolocation.requestPermissions({ permissions: ['location', 'coarseLocation'] });
        if (permission.location === 'denied' && permission.coarseLocation === 'denied') return failed('denied', 'Location access was refused.');
        const id = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 20_000, maximumAge: 2_000, interval: 1_000, minimumUpdateInterval: 500 }, (position, error) => {
          if (position) fromPhone({ status: 'on', fix: fromCoords(position.coords, position.timestamp) });
          else if (error) {
            const text = String((error as Error).message ?? error);
            if (/denied|permission/i.test(text)) failed('denied', text);
            // A timeout while indoors is normal; keep the last fix and keep watching.
          }
        });
        stop = () => void Geolocation.clearWatch({ id });
      } catch (error) {
        const text = String((error as Error).message ?? error);
        failed(/denied|permission/i.test(text) ? 'denied' : 'unavailable', text);
      }
      return;
    }
    if (!('geolocation' in navigator)) return fromPhone({ status: 'unsupported' });
    const id = navigator.geolocation.watchPosition(
      (position) => fromPhone({ status: 'on', fix: fromCoords(position.coords, position.timestamp) }),
      (failure) => {
        if (failure.code === failure.PERMISSION_DENIED) failed('denied', failure.message);
        else if (!state.fix) fromPhone({ status: 'starting' });
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 2_000 },
    );
    stop = () => navigator.geolocation.clearWatch(id);
  })().finally(() => {
    starting = null;
  });
  return starting;
}

/** Stops following (when the app goes to the background) and starts again when asked. */
export function pauseLocation(): void {
  stop?.();
  stop = null;
}

/** Asks again after a refusal: the operating system shows its prompt again only if the traveller has not said "never". */
export function retryLocation(): Promise<void> {
  pauseLocation();
  return startLocation();
}

/**
 * A position taken now, for Refresh: the one being followed if it is a few
 * seconds old, otherwise following starts again and this waits up to `waitMs`
 * for a new one. Gives the last known position (or null) if none comes in time.
 */
export async function freshFix(waitMs = 8_000): Promise<Fix | null> {
  if (simulating) return state.fix;
  if (state.fix && stop && Date.now() - state.fix.at < 3_000) return state.fix;
  // Following starts again; its first position is at most 2 seconds old (maximumAge).
  const before = received;
  void retryLocation();
  if (state.status === 'denied' || state.status === 'unsupported') return state.fix;
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve(state.fix);
    };
    const timer = setTimeout(finish, waitMs);
    const unsubscribe = subscribe(() => {
      if (received > before || state.status === 'denied' || state.status === 'unsupported' || state.status === 'unavailable') finish();
    });
  });
}

export function getLocation(): LocationState {
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocation(): LocationState {
  return useSyncExternalStore(subscribe, getLocation);
}

/** The latest fix, or waits up to `waitMs` for the first one. */
export async function latestFix(waitMs = 15_000): Promise<Fix | null> {
  if (state.fix) return state.fix;
  void startLocation();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(state.fix);
    }, waitMs);
    const unsubscribe = subscribe(() => {
      if (state.fix || state.status === 'denied' || state.status === 'unsupported') {
        clearTimeout(timer);
        unsubscribe();
        resolve(state.fix);
      }
    });
  });
}

export class LocationError extends Error {
  constructor(
    public readonly reason: 'denied' | 'unavailable' | 'unsupported',
    message: string,
  ) {
    super(message);
  }
}

/** The traveller's position now, for "from my location". Uses the position being followed, or waits for the first one. */
export async function currentPosition(): Promise<LngLat> {
  const fix = await latestFix();
  if (fix) return { lng: fix.lng, lat: fix.lat };
  const { status } = getLocation();
  if (status === 'denied') throw new LocationError('denied', 'Location access was refused.');
  if (status === 'unsupported') throw new LocationError('unsupported', 'This device cannot share a location.');
  throw new LocationError('unavailable', 'The phone has not found its position yet.');
}
