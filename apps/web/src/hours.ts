import { useEffect, useState } from 'react';
import { api, type PlaceHours } from './api';
import { dayClock } from './board';
import { clock } from './format';

/** How soon a closing time counts as "closes soon". */
export const SOON_MS = 45 * 60_000;

export interface OpeningWarning {
  tone: 'bad' | 'warn';
  text: string;
}

/**
 * Whether to warn before going to a place, from Google's hours: closed for
 * good or for now, closed when you'd get there, or closing soon after. Says
 * nothing when Google gave no hours: unknown is never "closed".
 */
export function openingWarning(hours: PlaceHours | null, now: number, arriveAt: number | null = null): OpeningWarning | null {
  if (!hours) return null;
  if (hours.businessStatus === 'CLOSED_PERMANENTLY') return { tone: 'bad', text: 'Google lists this place as permanently closed.' };
  if (hours.businessStatus === 'CLOSED_TEMPORARILY') return { tone: 'bad', text: 'Google lists this place as temporarily closed.' };
  const there = arriveAt && arriveAt > now ? arriveAt : now;
  if (hours.openNow === false) {
    // Closed now but open by the time you'd arrive: nothing to warn about.
    if (arriveAt && hours.nextOpenAt && arriveAt >= hours.nextOpenAt && (!hours.nextCloseAt || arriveAt < hours.nextCloseAt)) return null;
    return { tone: 'bad', text: `Closed now${hours.nextOpenAt ? `. Opens ${dayClock(hours.nextOpenAt, now).replace(/^Tomorrow/, 'tomorrow')}` : ''}.` };
  }
  if (hours.openNow === true && hours.nextCloseAt) {
    // It closes and opens again before you'd arrive (tomorrow morning, say): nothing to warn about.
    if (arriveAt && hours.nextOpenAt && hours.nextOpenAt > hours.nextCloseAt && arriveAt >= hours.nextOpenAt) return null;
    if (arriveAt && arriveAt >= hours.nextCloseAt) return { tone: 'bad', text: `Closes at ${clock(hours.nextCloseAt)}, before you'd get there (about ${clock(arriveAt)}).` };
    if (hours.nextCloseAt - there <= SOON_MS) return { tone: 'warn', text: `Closes soon, at ${clock(hours.nextCloseAt)}.` };
  }
  return null;
}

const cache = new Map<string, { at: number; hours: PlaceHours | null }>();

/** The hours to show for a place: the ones held only when they are that place's, never the last place's while its own load. */
export function hoursOf(googleId: string | null | undefined, held: { id: string; hours: PlaceHours | null } | null): PlaceHours | null {
  return googleId && held?.id === googleId ? held.hours : null;
}

/** Google's hours for a place, asked once per place every 15 minutes; null while unknown or when Google can't say. */
export function usePlaceHours(googleId: string | null | undefined): PlaceHours | null {
  const [held, setHeld] = useState<{ id: string; hours: PlaceHours | null } | null>(() => (googleId ? { id: googleId, hours: cache.get(googleId)?.hours ?? null } : null));
  useEffect(() => {
    if (!googleId) return;
    const hit = cache.get(googleId);
    if (hit && Date.now() - hit.at < 15 * 60_000) {
      setHeld({ id: googleId, hours: hit.hours });
      return;
    }
    let live = true;
    api
      .placeHours(googleId)
      .then((answer) => {
        cache.set(googleId, { at: Date.now(), hours: answer.data });
        if (live) setHeld({ id: googleId, hours: answer.data });
      })
      .catch(() => {
        cache.set(googleId, { at: Date.now(), hours: null });
        if (live) setHeld({ id: googleId, hours: null });
      });
    return () => {
      live = false;
    };
  }, [googleId]);
  return hoursOf(googleId, held);
}
