import type { Place } from './api';
import { metresBetween } from './nav';
import csv from './data/australian-suburbs.csv?raw';

/**
 * Every Australian suburb and locality with its postcode and position,
 * bundled in the app (a copy of services/api/data/suburbs, 18,076 rows), so
 * a suburb shows the moment it is typed, with no network and no wait for the
 * server: the server's stations, streets and places merge in when they come.
 */
export interface Suburb {
  name: string;
  state: string;
  postcode: string;
  location: { lng: number; lat: number };
}

type Entry = { suburb: Suburb; key: string; words: string[] };
let entries: Entry[] | null = null;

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

function index(): Entry[] {
  if (!entries) {
    entries = parseSuburbs(csv).map((suburb) => {
      const key = plain(suburb.name);
      return { suburb, key, words: key.split(' ') };
    });
  }
  return entries;
}

/** 3 when the name starts with everything typed, 2 when a later word does; extra words must start the state or postcode. */
function matchScore(entry: Entry, words: string[]): number {
  if (/^\d+$/.test(words[0]!)) return words.length === 1 && entry.suburb.postcode.startsWith(words[0]!) ? 3 : 0;
  for (let n = words.length; n >= 1; n--) {
    const typed = words.slice(0, n).join(' ');
    const rest = words.slice(n);
    if (!rest.every((word) => entry.suburb.state.toLowerCase().startsWith(word) || entry.suburb.postcode.startsWith(word))) continue;
    if (entry.key.startsWith(typed)) return 3;
    if (entry.words.some((word, i) => i > 0 && entry.words.slice(i).join(' ').startsWith(typed))) return 2;
  }
  return 0;
}

export const placeOf = (suburb: Suburb): Place => ({ name: suburb.name, address: `${suburb.state} ${suburb.postcode}`, location: suburb.location, kind: 'suburb' });

/**
 * Suburbs matching what was typed, at once: "scho" finds Schofields, "scho nsw"
 * and "schofields 27" narrow by state or postcode, "2762" finds by postcode.
 * Names that start with the words typed come first, then names with a later
 * word starting with them; within each, the nearest to `near`, or NSW first
 * and then alphabetical without a position.
 */
export function suburbsMatching(query: string, near: { lng: number; lat: number } | null, limit = 5): Place[] {
  const words = plain(query).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const scored: Array<{ suburb: Suburb; score: number; metres: number }> = [];
  for (const entry of index()) {
    const score = matchScore(entry, words);
    if (score === 0) continue;
    scored.push({ suburb: entry.suburb, score, metres: near ? metresBetween([near.lng, near.lat], [entry.suburb.location.lng, entry.suburb.location.lat]) : 0 });
  }
  scored.sort((a, b) => b.score - a.score || (near ? a.metres - b.metres : Number(b.suburb.state === 'NSW') - Number(a.suburb.state === 'NSW') || a.suburb.name.localeCompare(b.suburb.name)));
  return scored.slice(0, limit).map(({ suburb }) => placeOf(suburb));
}

/** How many suburbs the app carries. */
export function suburbCount(): number {
  return index().length;
}
