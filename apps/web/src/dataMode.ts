import { useSyncExternalStore } from 'react';

/**
 * Whether the server is giving live data or sample data, for the "Live.
 * Updated…" line at the top of each screen. The app shell learns it from the
 * server's meta answer and remembers it here, so any screen can show it.
 */
export type DataMode = 'live' | 'demo' | null;

let mode: DataMode = null;
const watchers = new Set<() => void>();

export function setDataMode(next: DataMode): void {
  if (next === mode) return;
  mode = next;
  watchers.forEach((watcher) => watcher());
}

export const dataMode = (): DataMode => mode;

function subscribe(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

export function useDataMode(): DataMode {
  return useSyncExternalStore(subscribe, dataMode);
}

/** When the app started: the "updated" time until the first refresh. */
export const STARTED_AT = Date.now();

/** "12 sec ago", "3 min ago", "2 h ago". */
export function agoWords(then: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return `${seconds} sec ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} h ago`;
}
