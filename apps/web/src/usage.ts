import { api } from './api';
import { getLocation } from './location';
import { nearestSuburb } from './suburbs';
import { isNative, platform } from './native';
import type { Settings } from './settings';

/**
 * The optional, anonymous usage count. When the traveller has turned on "Share
 * anonymous usage" (off by default), the app adds one to a count for a coarse
 * area, the platform and the app version, so the maker can see which areas
 * MoveAU is used in. Privacy by design:
 *  - it is sent at most once per session (a sessionStorage flag);
 *  - the area is the nearest bundled suburb to a position the phone ALREADY
 *    has — it asks for no new location permission, and if there is no position
 *    only the platform goes;
 *  - no account, device id, precise location or IP address is sent or kept, and
 *    the count is not tied to this phone.
 */

const SENT_KEY = 'moveau.usage.sent.v1';

function devicePlatform(): 'ios' | 'android' | 'web' {
  if (!isNative()) return 'web';
  return platform() === 'ios' ? 'ios' : 'android';
}

/** Already sent this session? Also marks it sent. Fails open (sends) when sessionStorage is unavailable. */
function alreadySent(): boolean {
  try {
    if (sessionStorage.getItem(SENT_KEY)) return true;
    sessionStorage.setItem(SENT_KEY, '1');
    return false;
  } catch {
    return false;
  }
}

export function sendUsagePing(settings: Pick<Settings, 'shareUsage'>): void {
  if (!settings.shareUsage || alreadySent()) return;
  let state: string | undefined;
  let region: string | undefined;
  const fix = getLocation().fix;
  if (fix) {
    const suburb = nearestSuburb({ lng: fix.lng, lat: fix.lat });
    if (suburb) {
      state = suburb.state;
      region = suburb.name;
    }
  }
  const version = (import.meta.env.VITE_APP_VERSION as string | undefined) || undefined;
  void api.usagePing({ platform: devicePlatform(), state, region, version }).catch(() => undefined);
}
