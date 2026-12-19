import { describe, expect, it } from 'vitest';
import { shareIdFromHash, shareLink, shareMessage, shouldSend } from './liveShare';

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
