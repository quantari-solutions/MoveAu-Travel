import type { Place } from './api';
import { metresBetween } from './nav';
import csv from './data/australian-suburbs.csv?raw';

/**
 * Every Australian suburb and locality with its postcode and position,
 * bundled in the app (a copy of services/api/data/suburbs, 18,076 rows, each
 * suburb once after its post-box postcodes are dropped), so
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

/**
 * A postcode kept for post office boxes and large mail users, not a place:
 * NSW 1000–1999, ACT 0200–0299, VIC 8000–8999, QLD 9000–9999, SA 5800–5999,
 * WA 6800–6999, TAS 7800–7999, NT 0900–0999. A suburb listed under one of
 * these as well as its street postcode shows once, under the street one.
 */
export function isPostOfficeBoxPostcode(postcode: string): boolean {
  const n = Number(postcode);
  return (n >= 1000 && n <= 1999) || (n >= 200 && n <= 299) || (n >= 8000 && n <= 8999) || (n >= 9000 && n <= 9999) || (n >= 5800 && n <= 5999) || (n >= 6800 && n <= 6999) || (n >= 7800 && n <= 7999) || (n >= 900 && n <= 999);
}

/** The same suburb (name, state and position) once: Kogarah is 2217, not also its post-box postcode 1485. */
export function dedupeSuburbs(suburbs: Suburb[]): Suburb[] {
  const kept = new Map<string, Suburb>();
  for (const suburb of suburbs) {
    const key = `${plain(suburb.name)}|${suburb.state}|${suburb.location.lat.toFixed(3)},${suburb.location.lng.toFixed(3)}`;
    const have = kept.get(key);
    if (!have || (isPostOfficeBoxPostcode(have.postcode) && !isPostOfficeBoxPostcode(suburb.postcode))) kept.set(key, suburb);
  }
  return [...kept.values()];
}

function index(): Entry[] {
  if (!entries) {
    entries = dedupeSuburbs(parseSuburbs(csv)).map((suburb) => {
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
/**
 * The nearest bundled suburb to a point, within `maxMetres`, or null. Used only
 * to turn a position the phone already has into a coarse area name for the
 * optional anonymous usage count; it asks for no new location permission.
 */
export function nearestSuburb(point: { lng: number; lat: number }, maxMetres = 25_000): Suburb | null {
  const all = index();
  let best: Suburb | null = null;
  let bestMetres = maxMetres;
  for (const entry of all) {
    const metres = metresBetween([point.lng, point.lat], [entry.suburb.location.lng, entry.suburb.location.lat]);
    if (metres < bestMetres) {
      bestMetres = metres;
      best = entry.suburb;
    }
  }
  return best;
}

export function suburbCount(): number {
  return index().length;
}
