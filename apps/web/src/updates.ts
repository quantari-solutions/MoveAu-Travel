import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { useCallback, useEffect, useState } from 'react';
import { api, type LatestBuilds } from './api';
import { recordProblem } from './diagnostics';
import { appVersion, isNative, openExternal, platform, type AppVersion } from './native';

/**
 * Updates from inside the app. Every push builds the iPhone and Android test
 * apps from the same commit with the same build number. The app asks the
 * MoveAU server which builds are newest and offers the update:
 * - Android: the app downloads the new APK and opens Android's installer.
 * - iPhone: SideStore installs updates, so the app opens SideStore.
 */

interface AppUpdatePlugin {
  install(options: { url: string; sha256?: string | null }): Promise<{ started: boolean }>;
  addListener(event: 'progress', listener: (progress: { percent: number }) => void): Promise<PluginListenerHandle>;
}

const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate');
const CHECK_EVERY_MS = 30 * 60_000;
export const SIDESTORE_SOURCE = 'https://github.com/quantari-solutions/MoveAu-Travel/releases/download/sideload/source.json';

export interface UpdateState {
  current: AppVersion | null;
  latest: { version: string; build: number } | null;
  available: boolean;
  checking: boolean;
  checkedAt: number | null;
  /** Percent while an Android update downloads. */
  downloading: number | null;
  note: string | null;
}

/** Whether `latest` is newer than the running app. Unknown builds are never called newer. */
export function isNewer(current: AppVersion | null, latest: { build: number } | null): boolean {
  return Boolean(current?.build && latest?.build && latest.build > current.build);
}

export function pickLatest(builds: LatestBuilds, on: string): { version: string; build: number } | null {
  if (on === 'android') return builds.android ? { version: builds.android.version, build: builds.android.build } : null;
  if (on === 'ios') return builds.ios ? { version: builds.ios.version, build: builds.ios.build } : null;
  return null;
}

let shared: UpdateState = { current: null, latest: null, available: false, checking: false, checkedAt: null, downloading: null, note: null };
const listeners = new Set<(state: UpdateState) => void>();
let lastBuilds: LatestBuilds | null = null;
const set = (patch: Partial<UpdateState>) => {
  shared = { ...shared, ...patch };
  listeners.forEach((listener) => listener(shared));
};

export async function checkForUpdate(): Promise<void> {
  if (shared.checking) return;
  set({ checking: true, note: null });
  try {
    const current = await appVersion();
    set({ current });
    if (!isNative()) {
      set({ checking: false, checkedAt: Date.now(), available: false });
      return;
    }
    const builds = (await api.latestBuilds()).data;
    lastBuilds = builds;
    const latest = pickLatest(builds, platform());
    set({ latest, available: isNewer(current, latest), checking: false, checkedAt: Date.now() });
  } catch {
    // The server may be waking up; the next check tries again. A failed request is recorded for "Send report".
    set({ checking: false, note: "Couldn't check for updates just now." });
  }
}

export async function installUpdate(): Promise<void> {
  if (platform() === 'ios') {
    // SideStore updates apps from the MoveAU source; this opens it at the source.
    openExternal(`sidestore://source?url=${encodeURIComponent(SIDESTORE_SOURCE)}`);
    set({ note: 'In SideStore, open My Apps and tap Update next to MoveAU.' });
    return;
  }
  const android = lastBuilds?.android;
  if (!android) return;
  if (!isNative()) {
    openExternal(android.url);
    return;
  }
  let handle: PluginListenerHandle | null = null;
  try {
    set({ downloading: 0, note: null });
    handle = await AppUpdate.addListener('progress', ({ percent }) => set({ downloading: percent }));
    await AppUpdate.install({ url: android.url, sha256: android.sha256 });
    set({ downloading: null, note: 'Android is asking to install the update. Tap Update (or Install) to finish.' });
  } catch (error) {
    recordProblem('update', (error as Error).message, { report: true });
    set({ downloading: null, note: `The update couldn't be installed from inside the app (${(error as Error).message}). Opening the download instead.` });
    openExternal(android.url);
  } finally {
    void handle?.remove();
  }
}

/** The update state, checked at start-up, when the app comes back to the screen (every 30 minutes at most), and on request. */
export function useUpdates(): UpdateState {
  const [state, setState] = useState(shared);
  useEffect(() => {
    listeners.add(setState);
    return () => void listeners.delete(setState);
  }, []);
  return state;
}

export function useUpdateChecks(): void {
  const check = useCallback(() => {
    if (!shared.checkedAt || Date.now() - shared.checkedAt > CHECK_EVERY_MS) void checkForUpdate();
  }, []);
  useEffect(() => {
    const first = setTimeout(check, 4_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(first);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [check]);
}
