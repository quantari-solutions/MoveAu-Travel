import { readFile } from 'node:fs/promises';
import type { LngLat } from '@moveau/shared-types';
import { metresBetween, type Place } from './routing';

/**
 * Every Australian suburb and locality with its postcode and position, from
 * the community-kept Australian Postcodes table (Matthew Proctor,
 * matthewproctor.com/australian_postcodes; the delivery-area rows with a
 * position, about 18,000). Kept in services/api/data/suburbs so suburb
 * search answers at once, with no call to an outside service, and so
 * suburbs are shown the way other apps show them: "Schofields, NSW 2762".
 */

export interface Suburb {
  name: string;
  state: string;
  postcode: string;
  location: LngLat;
}

export const SUBURBS_FILE = new URL('../data/suburbs/australian-suburbs.csv', import.meta.url);

/** Lower case, no punctuation, single spaces: what matching compares. */
export function plain(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSuburbs(text: string): Suburb[] {
  const suburbs: Suburb[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const [postcode, name, state, lat, lng] = lines[i]!.split(',');
    if (!postcode || !name || !state) continue;
    const location = { lat: Number(lat), lng: Number(lng) };
    if (!Number.isFinite(location.lat) || !Number.isFinite(location.lng)) continue;
    suburbs.push({ name, state, postcode, location });
  }
  return suburbs;
}

export class SuburbIndex {
  private readonly keyed: Array<{ suburb: Suburb; key: string; words: string[] }>;
  private readonly byName = new Map<string, Suburb[]>();

  constructor(public readonly suburbs: Suburb[]) {
    this.keyed = suburbs.map((suburb) => {
      const key = plain(suburb.name);
      return { suburb, key, words: key.split(' ') };
    });
    for (const entry of this.keyed) {
      const list = this.byName.get(entry.key) ?? [];
      list.push(entry.suburb);
      this.byName.set(entry.key, list);
    }
  }

  get size(): number {
    return this.suburbs.length;
  }

  /**
   * Suburbs matching what was typed: "scho" finds Schofields, "scho nsw" and
   * "schofields 27" narrow by state or postcode, "2762" finds by postcode.
   * Those whose name starts with the words typed come first, then those
   * with a later word starting with them; within each, the nearest to
   * `near` first, or NSW first and then alphabetical when there is no position.
   */
  search(query: string, near: LngLat | null, limit = 5): Place[] {
    const words = plain(query).split(' ').filter(Boolean);
    if (words.length === 0) return [];
    const scored: Array<{ suburb: Suburb; score: number; metres: number }> = [];
    for (const entry of this.keyed) {
      const score = matchScore(entry, words);
      if (score === 0) continue;
      scored.push({ suburb: entry.suburb, score, metres: near ? metresBetween([near.lng, near.lat], [entry.suburb.location.lng, entry.suburb.location.lat]) : 0 });
    }
    scored.sort((a, b) => b.score - a.score || (near ? a.metres - b.metres : Number(b.suburb.state === 'NSW') - Number(a.suburb.state === 'NSW') || a.suburb.name.localeCompare(b.suburb.name)));
    return scored.slice(0, limit).map(({ suburb }) => placeOf(suburb));
  }

  /** The postcode of a named suburb, the nearest to `near` when the name is used in several places. */
  find(name: string, state = 'NSW', near: LngLat | null = null): Suburb | null {
    const candidates = (this.byName.get(plain(name)) ?? []).filter((suburb) => !state || suburb.state === state);
    if (candidates.length === 0) return null;
    if (!near || candidates.length === 1) return candidates[0]!;
    return candidates.reduce((best, suburb) => (metresBetween([near.lng, near.lat], [suburb.location.lng, suburb.location.lat]) < metresBetween([near.lng, near.lat], [best.location.lng, best.location.lat]) ? suburb : best));
  }
}

/** 3 when the name starts with everything typed, 2 when a later word does; extra words must start the state or postcode. */
function matchScore(entry: { key: string; words: string[]; suburb: Suburb }, words: string[]): number {
  if (/^\d+$/.test(words[0]!)) return words.length === 1 && entry.suburb.postcode.startsWith(words[0]!) ? 3 : 0;
  // The longest run of leading words that names the suburb; the rest must qualify it.
  for (let n = words.length; n >= 1; n--) {
    const typed = words.slice(0, n).join(' ');
    const rest = words.slice(n);
    if (!rest.every((word) => entry.suburb.state.toLowerCase().startsWith(word) || entry.suburb.postcode.startsWith(word))) continue;
    if (entry.key.startsWith(typed)) return 3;
    if (entry.words.some((word, index) => index > 0 && entry.words.slice(index).join(' ').startsWith(typed))) return 2;
  }
  return 0;
}

export function placeOf(suburb: Suburb): Place {
  return { name: suburb.name, address: `${suburb.state} ${suburb.postcode}`, location: suburb.location, kind: 'suburb' };
}

export async function loadSuburbs(file: URL | string = SUBURBS_FILE): Promise<SuburbIndex> {
  return new SuburbIndex(parseSuburbs(await readFile(file, 'utf8')));
}
