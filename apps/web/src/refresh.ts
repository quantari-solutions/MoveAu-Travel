import { useEffect, useState, useSyncExternalStore } from 'react';
import { freshFix, type Fix } from './location';

/**
 * Refresh: one tap brings everything up to date with where the traveller is
 * now. It first gets a new position fix, then tells every screen to fetch its
 * live data again (car parks, fuel, traffic, transport, alerts, a trip briefing
 * that is open, an arrival estimate that is open, the update check) and waits
 * for those requests to finish, so the button can say when it is done.
 */

export interface RefreshState {
  /** True from the tap until the requests it started have finished (or 20 seconds have passed). */
  refreshing: boolean;
  /** When the last refresh finished, or null. */
  doneAt: number | null;
  /** Counts refreshes; screens can use it as an effect dependency. */
  generation: number;
}

type Listener = (fix: Fix | null) => void;

let state: RefreshState = { refreshing: false, doneAt: null, generation: 0 };
const watchers = new Set<() => void>();
const listeners = new Set<Listener>();
const pending = new Set<Promise<unknown>>();
let collecting = false;
let running: Promise<void> | null = null;

const FINISH_WAIT_MS = 20_000;
/** Requests that start this soon after the tap belong to the refresh. React starts them on its next render. */
const COLLECT_MS = 250;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function set(patch: Partial<RefreshState>): void {
  state = { ...state, ...patch };
  watchers.forEach((watcher) => watcher());
}

/** Runs `listener` on every refresh, with the new position (or null when there is none). Returns the unsubscribe. */
export function onRefresh(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A request a screen started because of a refresh: the button waits for it. Outside a refresh it is not tracked. */
export function trackRefresh<T>(promise: Promise<T>): Promise<T> {
  if (collecting) {
    pending.add(promise);
    const forget = () => void pending.delete(promise);
    promise.then(forget, forget);
  }
  return promise;
}

/** Brings the whole app up to date. A second tap while one is running joins it. */
export function refreshAll(): Promise<void> {
  if (running) return running;
  set({ refreshing: true });
  running = (async () => {
    // Position first, so everything fetched next is for where the traveller is now.
    const fix = await freshFix(8_000);
    collecting = true;
    set({ generation: state.generation + 1 });
    for (const listener of [...listeners]) {
      try {
        listener(fix);
      } catch {
        // One screen failing to refresh doesn't stop the others.
      }
    }
    await sleep(COLLECT_MS);
    collecting = false;
    await Promise.race([Promise.allSettled([...pending]), sleep(FINISH_WAIT_MS)]);
  })().finally(() => {
    running = null;
    pending.clear();
    set({ refreshing: false, doneAt: Date.now() });
  });
  return running;
}

export function getRefresh(): RefreshState {
  return state;
}

function subscribe(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

export function useRefresh(): RefreshState {
  return useSyncExternalStore(subscribe, getRefresh);
}

/** "Updated just now" for a few seconds after a refresh, then nothing. */
export function useJustRefreshed(showMs = 4_000): boolean {
  const { doneAt } = useRefresh();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!doneAt) return;
    setShown(true);
    const timer = setTimeout(() => setShown(false), showMs);
    return () => clearTimeout(timer);
  }, [doneAt, showMs]);
  return shown;
}
