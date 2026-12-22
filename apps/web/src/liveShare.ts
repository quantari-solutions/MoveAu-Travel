import { useEffect, useSyncExternalStore } from 'react';
import { API_BASE, apiUrl } from './apiBase';
import type { Fix } from './location';
import { isNative } from './native';

/**
 * Sharing your live location with people you choose. Starting a share asks the
 * server for a private link and a token only this phone holds; the phone's
 * share sheet sends the link (Messages, WhatsApp, email: any contact). While
 * MoveAU is open the phone sends its position every few seconds; anyone with
 * the link sees it on a map until the time is up or you stop. Stopping deletes
 * the position from the server at once. Nothing else about you is sent.
 */

export const SHARE_CHOICES = [
  { minutes: 15, label: '15 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 240, label: '4 hours' },
  { minutes: 480, label: '8 hours' },
] as const;

/** How often a moving or still phone sends its position, and how far it must move to send sooner. */
export const SEND_EVERY_MS = 5_000;
export const SEND_WHEN_MOVED_M = 20;

export interface ActiveShare {
  id: string;
  token: string;
  endsAt: number;
}

const KEY = 'moveau.share.v1';

const read = (): ActiveShare | null => {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as ActiveShare | null;
    return value && typeof value.id === 'string' && typeof value.token === 'string' && value.endsAt > Date.now() ? value : null;
  } catch {
    return null;
  }
};

let current: ActiveShare | null = read();
const listeners = new Set<() => void>();
const set = (value: ActiveShare | null) => {
  current = value;
  try {
    if (value) localStorage.setItem(KEY, JSON.stringify(value));
    else localStorage.removeItem(KEY);
  } catch {
    // Private browsing: the share still runs while the page is open.
  }
  listeners.forEach((listener) => listener());
};

export const activeShare = (): ActiveShare | null => (current && current.endsAt > Date.now() ? current : null);

/** The page that shows a share: the web app's own address, with the id after # so it never reaches a server log. */
export function shareLink(id: string, base = API_BASE, here: string = typeof location === 'undefined' ? 'https://moveau-api.onrender.com/' : location.href): string {
  const origin = new URL(base, here).origin;
  return `${origin}/#share/${id}`;
}

/** The share id in a link's hash (#share/<id>), or null. */
export function shareIdFromHash(hash: string): string | null {
  const match = /^#\/?share\/([A-Za-z0-9_-]{22})$/.exec(hash);
  return match ? match[1]! : null;
}

/** "I'm sharing my live location with you until 3:45 pm": the message that goes with the link. */
export function shareMessage(endsAt: number): string {
  const until = new Date(endsAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  return `I'm sharing my live location with you on MoveAU until ${until}.`;
}

export async function startShare(minutes: number): Promise<ActiveShare> {
  const response = await fetch(apiUrl('/share'), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ minutes }) });
  const body = (await response.json().catch(() => null)) as { data?: { id: string; token: string; endsAt: string }; error?: { message?: string } } | null;
  if (!response.ok || !body?.data) throw new Error(body?.error?.message ?? `Could not start sharing (${response.status}).`);
  const share = { id: body.data.id, token: body.data.token, endsAt: Date.parse(body.data.endsAt) };
  set(share);
  return share;
}

export async function stopShare(): Promise<void> {
  const share = current;
  set(null);
  if (!share) return;
  await fetch(apiUrl(`/share/${share.id}`), { method: 'DELETE', headers: { Authorization: `Bearer ${share.token}` } }).catch(() => undefined);
}

/** Opens the phone's share sheet with the link, so the traveller picks who gets it. Falls back to copying the link. */
export async function sendLink(share: ActiveShare): Promise<'shared' | 'copied' | 'cancelled'> {
  const url = shareLink(share.id);
  const text = shareMessage(share.endsAt);
  try {
    if (isNative()) {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: 'My live location', text, url, dialogTitle: 'Share your live location' });
      return 'shared';
    }
    if (typeof navigator.share === 'function') {
      await navigator.share({ title: 'My live location', text, url });
      return 'shared';
    }
  } catch (error) {
    if ((error as Error).name === 'AbortError' || /cancel/i.test((error as Error).message)) return 'cancelled';
  }
  await navigator.clipboard?.writeText(`${text} ${url}`).catch(() => undefined);
  return 'copied';
}

const metresApart = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) => {
  const x = ((b.lng - a.lng) * Math.PI) / 180 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  const y = ((b.lat - a.lat) * Math.PI) / 180;
  return Math.hypot(x, y) * 6_371_000;
};

/** Whether a new fix should be sent now: every few seconds, or sooner once the phone has moved. */
export function shouldSend(last: { at: number; lng: number; lat: number } | null, fix: { lng: number; lat: number }, now: number): boolean {
  if (!last) return true;
  return now - last.at >= SEND_EVERY_MS || metresApart(last, fix) >= SEND_WHEN_MOVED_M;
}

/** The last position sent, and for which share. */
let lastSent: { id: string; at: number; lng: number; lat: number } | null = null;

/** Sends a fix to the running share, if there is one and it is time to. There is one record of what was sent, so however often this is called nothing goes twice. */
export function sendFix(fix: Fix | null): void {
  const share = activeShare();
  if (!share) {
    lastSent = null;
    return;
  }
  const now = Date.now();
  if (!fix || !shouldSend(lastSent?.id === share.id ? lastSent : null, fix, now)) return;
  const sent = { id: share.id, at: now, lng: fix.lng, lat: fix.lat };
  lastSent = sent;
  const body = { lng: fix.lng, lat: fix.lat, accuracy: Math.min(fix.accuracy, 100_000), heading: fix.heading === null ? null : ((fix.heading % 360) + 360) % 360, speed: fix.speed === null ? null : Math.max(0, Math.min(fix.speed, 150)) };
  void fetch(apiUrl(`/share/${share.id}`), { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${share.token}` }, body: JSON.stringify(body) })
    .then((response) => {
      // The server no longer knows the share (ended, stopped elsewhere, or restarted). A newer share is left alone.
      if (response.status === 404 && current?.id === share.id) set(null);
    })
    .catch(() => {
      // Offline for a moment: the next fix tries again.
      if (lastSent === sent) lastSent = null;
    });
}

/** The share that is running, if any. Screens only read it; the app itself does the sending (useShareSender), so the fix is not used here. */
export function useLiveShare(_fix?: Fix | null): ActiveShare | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    activeShare,
  );
}

/** Sends each new fix while a share runs, and ends the share when its time is up. Used once, by the app shell, so it runs on every tab. */
export function useShareSender(fix: Fix | null): void {
  const share = useLiveShare();
  useEffect(() => {
    if (!share) return;
    const timer = setTimeout(() => set(null), Math.max(0, share.endsAt - Date.now()));
    return () => clearTimeout(timer);
  }, [share]);
  useEffect(() => sendFix(fix), [share, fix]);
}
