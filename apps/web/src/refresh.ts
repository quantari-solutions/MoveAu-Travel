import { useEffect, useState, useSyncExternalStore } from 'react';
import { freshFix, type Fix } from './location';

/**
 * Refresh: one tap brings everything up to date with where the traveller is
 * now. It first gets a new position fix while the server fetches car park
 * counts, fuel prices, incidents and vehicles from their providers (so the
 * screens get new figures, not the last scheduled poll's), then tells every
 * screen to fetch its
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
/** Asks the server to fetch its live feeds now; set by the app. */
let prepare: (() => Promise<unknown>) | null = null;
/** The longest a tap waits for the server's own fetch before the screens load anyway. */
const PREPARE_WAIT_MS = 13_000;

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

/** Sets what runs alongside the position fix before the screens reload: the server's fetch from its providers. */
export function beforeRefresh(task: (() => Promise<unknown>) | null): void {
  prepare = task;
}

/** Brings the whole app up to date. A second tap while one is running joins it. */
export function refreshAll(): Promise<void> {
  if (running) return running;
  set({ refreshing: true });
  running = (async () => {
    // Position first, so everything fetched next is for where the traveller is now; meanwhile the server fetches its feeds.
    const task = prepare;
    const [fix] = await Promise.all([
      freshFix(8_000),
      task ? Promise.race([task().catch(() => null), sleep(PREPARE_WAIT_MS)]) : null,
    ]);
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
