import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeShare, sendFix, shareIdFromHash, shareLink, shareMessage, shouldSend, startShare, stopShare } from './liveShare';

describe('live location sharing', () => {
  it('builds the link on the web app, with the id after # so no server log sees it', () => {
    expect(shareLink('AbCdEfGhIjKlMnOpQrStUv', 'https://moveau-api.onrender.com/api/v1', 'capacitor://localhost/')).toBe('https://moveau-api.onrender.com/#share/AbCdEfGhIjKlMnOpQrStUv');
    expect(shareLink('AbCdEfGhIjKlMnOpQrStUv', '/api/v1', 'https://moveau-api.onrender.com/#map')).toBe('https://moveau-api.onrender.com/#share/AbCdEfGhIjKlMnOpQrStUv');
  });

  it('reads a share id from the address, and nothing else', () => {
    expect(shareIdFromHash('#share/AbCdEfGhIjKlMnOpQrStUv')).toBe('AbCdEfGhIjKlMnOpQrStUv');
    expect(shareIdFromHash('#/share/AbCdEfGhIjKlMnOpQrStUv')).toBe('AbCdEfGhIjKlMnOpQrStUv');
    expect(shareIdFromHash('#map')).toBeNull();
    expect(shareIdFromHash('#share/short')).toBeNull();
    expect(shareIdFromHash('#share/AbCdEfGhIjKlMnOpQrStUv/x')).toBeNull();
  });

  it('says until when', () => {
    expect(shareMessage(Date.parse('2026-12-12T04:45:00Z'))).toMatch(/^I'm sharing my live location with you on MoveAU until \d{1,2}:\d{2}\s?(am|pm)\.$/i);
  });

  it('sends every few seconds, or sooner once the phone has moved', () => {
    const here = { lng: 150.9244, lat: -33.6913 };
    expect(shouldSend(null, here, 0)).toBe(true);
    expect(shouldSend({ ...here, at: 0 }, here, 2_000)).toBe(false);
    expect(shouldSend({ ...here, at: 0 }, here, 5_000)).toBe(true);
    expect(shouldSend({ ...here, at: 0 }, { lng: 150.9244, lat: -33.6911 }, 1_000)).toBe(true);
  });
});

describe('sending the live location', () => {
  const START = Date.parse('2026-12-12T04:00:00Z');
  const fixAt = (lat: number) => ({ lng: 150.9244, lat, accuracy: 10, heading: null, speed: null, at: Date.now() });
  const here = -33.6913;
  let ids: string[] = [];
  let put: () => Promise<Response> = () => Promise.resolve(new Response(null, { status: 204 }));
  const server = vi.fn((_url: string, init?: RequestInit): Promise<Response> => {
    if (init?.method === 'POST') return Promise.resolve(Response.json({ data: { id: ids.shift(), token: 'token', endsAt: new Date(Date.now() + 15 * 60_000).toISOString() } }));
    if (init?.method === 'PUT') return put();
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  const sent = () => server.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([url]) => url.split('/').pop());

  beforeEach(() => {
    vi.useFakeTimers({ now: START });
    vi.stubGlobal('fetch', server);
    ids = ['first', 'second'];
    put = () => Promise.resolve(new Response(null, { status: 204 }));
  });
  afterEach(async () => {
    await stopShare();
    sendFix(null);
    server.mockClear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('sends nothing without a share, or once it is stopped or over', async () => {
    sendFix(fixAt(here));
    expect(sent()).toEqual([]);
    await startShare(15);
    vi.setSystemTime(START + 15 * 60_000);
    sendFix(fixAt(here));
    expect(sent()).toEqual([]);
    await startShare(15);
    await stopShare();
    sendFix(fixAt(here));
    expect(sent()).toEqual([]);
  });

  it('sends a fix once however many times it is offered, then again after a few seconds', async () => {
    await startShare(15);
    sendFix(null);
    sendFix(fixAt(here));
    sendFix(fixAt(here));
    expect(sent()).toEqual(['first']);
    vi.setSystemTime(START + 5_000);
    sendFix(fixAt(here));
    expect(sent()).toEqual(['first', 'first']);
  });

  it('tries again with the next fix after a failed send', async () => {
    await startShare(15);
    put = () => Promise.reject(new TypeError('offline'));
    sendFix(fixAt(here));
    await vi.advanceTimersByTimeAsync(0);
    sendFix(fixAt(here));
    expect(sent()).toEqual(['first', 'first']);
    expect(activeShare()?.id).toBe('first');
  });

  it('ends the share when the server no longer has it, but not a newer one', async () => {
    let answer: (response: Response) => void = () => undefined;
    put = () => new Promise((resolve) => { answer = resolve; });
    await startShare(15);
    sendFix(fixAt(here));
    const late = answer;
    await startShare(15);
    // A new share gets the position at once, even from a phone that has not moved.
    sendFix(fixAt(here));
    expect(sent()).toEqual(['first', 'second']);
    late(new Response(null, { status: 404 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(activeShare()?.id).toBe('second');
    answer(new Response(null, { status: 404 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(activeShare()).toBeNull();
  });
});
