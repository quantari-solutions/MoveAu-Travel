import { api, type Place } from './api';
import { getLocation, startLocation, type Fix } from './location';
import { metresBetween } from './nav';
import { suburbsMatching } from './suburbs';

/**
 * Place search shared by every place picker (Directions, Trips From and To):
 * the same query is asked of the server once per visit, results come back
 * the way other apps write them ("Schofields, NSW 2762"), and the
 * traveller's position always goes with the query so the nearest places
 * rank first.
 */

const cache = new Map<string, Promise<Place[]>>();
const MAX_CACHED = 300;

/** The position to rank by: the one passed, else the latest the phone has given. Following starts if it has not. */
function positionFor(fix: Pick<Fix, 'lng' | 'lat'> | null | undefined): { lng: number; lat: number } | null {
  const latest = fix ?? getLocation().fix;
  if (!latest) void startLocation();
  return latest ? { lng: latest.lng, lat: latest.lat } : null;
}

/**
 * The places the app can name at once, without the network: the suburbs it
 * carries, nearest first. Shown the moment a letter is typed; the server's
 * stations, streets and places merge in behind them.
 */
export function instantPlaces(query: string, fix: Pick<Fix, 'lng' | 'lat'> | null | undefined, limit = 5): Place[] {
  const q = query.trim();
  if (q.length < 2) return [];
  return suburbsMatching(q, positionFor(fix), limit);
}

/**
 * Beyond this a suburb is "far away": another state or the other end of this
 * one. A traveller in Sydney typing "Wynyard" means the station, not the
 * Tasmanian town, so far suburbs wait behind the server's nearer places and
 * say how far they are.
 */
export const FAR_METRES = 250_000;

type Near = { lng: number; lat: number } | null | undefined;

/** Metres from the traveller to the place, when the phone knows where they are. */
export function metresTo(place: Pick<Place, 'location'>, near: Near): number | null {
  return near ? metresBetween([near.lng, near.lat], [place.location.lng, place.location.lat]) : null;
}

/** True when the traveller's position is known and the place is beyond FAR_METRES. */
export function isFar(place: Pick<Place, 'location'>, near: Near): boolean {
  const metres = metresTo(place, near);
  return metres !== null && metres > FAR_METRES;
}

/** "about 1,050 km away" for a far place, or nothing: a nudge that a suburb is in another state. */
export function farWords(place: Pick<Place, 'location'>, near: Near): string | null {
  const metres = metresTo(place, near);
  if (metres === null || metres <= FAR_METRES) return null;
  const km = Math.round(metres / 10_000) * 10;
  return `about ${km.toLocaleString('en-AU')} km away`;
}

const sameSpot = (a: Place, b: Place) => Math.abs(a.location.lng - b.location.lng) < 0.01 && Math.abs(a.location.lat - b.location.lat) < 0.01;
const sameName = (a: Place, b: Place) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

/**
 * The instant suburbs near the traveller first, then the server's places that
 * are not the same suburb again, then the far-away suburbs: with a position
 * known, Wynyard Station (Sydney) comes before Wynyard, TAS.
 */
export function mergePlaces(instant: Place[], fromServer: Place[], limit = 12, near: Near = null, query = ''): Place[] {
  const out = instant.filter((place) => !isFar(place, near));
  const far = instant.filter((place) => isFar(place, near));
  const have = [...instant];
  for (const place of fromServer) {
    // The same suburb again is dropped; two branches of one business share a name but not a spot, and both stay.
    if (have.some((known) => sameName(known, place) && (place.kind === 'suburb' || sameSpot(known, place)))) continue;
    out.push(place);
    have.push(place);
  }
  return bestMatchFirst([...out, ...far], query, near).slice(0, limit);
}

// An apostrophe joins its word ("McDonald's" reads as "mcdonalds", as people type it); other punctuation separates words.
const plainText = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2018\u2019`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** 3 the whole name, 2 the name begins with what was typed, 1 every typed word starts a word of the name or address, 0 otherwise. */
export function matchScore(place: Pick<Place, 'name' | 'address'>, query: string): number {
  const typed = plainText(query);
  const name = plainText(place.name);
  if (!typed || !name) return 0;
  if (name === typed) return 3;
  if (name.startsWith(typed)) return 2;
  const own = `${name} ${plainText(place.address ?? '')}`.split(' ');
  return typed.split(' ').every((word) => own.some((part) => part.startsWith(word))) ? 1 : 0;
}

/** The places named for the words typed first, nearest first when the position is known; then the rest in their order. */
export function bestMatchFirst(places: Place[], query: string, near: Near = null): Place[] {
  if (!query.trim()) return places;
  return places
    .map((place, index) => ({ place, index, matched: matchScore(place, query) > 0, metres: metresTo(place, near) ?? 0 }))
    .sort((a, b) => Number(b.matched) - Number(a.matched) || (a.matched && near ? a.metres - b.metres : 0) || a.index - b.index)
    .map(({ place }) => place);
}

/**
 * Every place for what was typed: the instant suburbs, then the server's
 * stations, streets, addresses and places merged in. If the server does not
 * answer, the suburbs still do, so a trip to a suburb never waits on it.
 */
export function searchPlaces(query: string, fix: Pick<Fix, 'lng' | 'lat'> | null | undefined): Promise<Place[]> {
  const q = query.trim();
  const near = positionFor(fix);
  // Rounded as the server rounds it, so moving a few metres does not empty the cache.
  const key = `${q.toLowerCase()}|${near ? `${near.lng.toFixed(2)},${near.lat.toFixed(2)}` : ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const instant = instantPlaces(q, near);
  const pending = api.places(q, near).then(
    (answer) => mergePlaces(instant, answer.data, 12, near, q),
    (error: unknown) => {
      cache.delete(key);
      if (instant.length) return instant;
      throw error;
    },
  );
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
  cache.set(key, pending);
  return pending;
}

/** How long to wait after the last keystroke before asking. */
export const SEARCH_DEBOUNCE_MS = 150;

const KIND_LABELS: Record<string, string> = {
  suburb: 'Suburb',
  station: 'Station',
  stop: 'Stop',
  street: 'Street',
  address: 'Address',
  place: 'Place',
  city: 'City',
  town: 'Town',
  village: 'Village',
  locality: 'Locality',
  arts_centre: 'Arts centre',
  university: 'University',
  hospital: 'Hospital',
  school: 'School',
  park: 'Park',
  airport: 'Airport',
  aerodrome: 'Airport',
  beach: 'Beach',
  attraction: 'Attraction',
  shopping: 'Shopping',
  mall: 'Shopping centre',
  supermarket: 'Supermarket',
  restaurant: 'Restaurant',
  cafe: 'Cafe',
  bus_stop: 'Bus stop',
  ferry_terminal: 'Ferry wharf',
  halt: 'Station',
  tram_stop: 'Light rail stop',
  parking: 'Car park',
  fuel: 'Fuel station',
};

/** "Suburb", "Station", "Arts centre": the kind of place, in words. */
export function kindLabel(kind: string | null): string {
  if (!kind) return 'Place';
  return KIND_LABELS[kind] ?? kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

type Kinded = { kind: string | null; modes?: string[] | null; name?: string };

const STOP_KINDS = new Set(['station', 'halt', 'stop', 'bus_stop', 'tram_stop', 'ferry_terminal', 'bus_station', 'train_station', 'subway_station', 'transit_station', 'light_rail_station', 'ferry_terminal']);
const MODE_OF_KIND: Record<string, string> = { bus_stop: 'bus', bus_station: 'bus', tram_stop: 'light_rail', light_rail_station: 'light_rail', ferry_terminal: 'ferry', halt: 'train', train_station: 'train', subway_station: 'metro' };
const ICON_OF_KIND: Record<string, string> = {
  suburb: 'pin', parking: 'parking', fuel: 'fuel', gas_station: 'fuel', restaurant: 'food', cafe: 'food', fast_food: 'food', food_court: 'food', pub: 'food', bar: 'food',
};
const STOP_WORDS: Record<string, string> = { train: 'Train station', metro: 'Metro station', light_rail: 'Light rail stop', ferry: 'Ferry wharf', bus: 'Bus stop', coach: 'Coach stop' };
const MODE_WORDS: Record<string, string> = { train: 'train', metro: 'Metro', light_rail: 'light rail', ferry: 'ferry', bus: 'bus', coach: 'coach' };

/**
 * The main thing that stops at a station or stop: 'train', 'metro',
 * 'light_rail', 'ferry', 'bus' or 'coach'; null for a place that is not a
 * stop. Transport for NSW's own list of modes decides when the place carries
 * one; otherwise the kind does, and for a plain "station" or "stop" the name
 * ("… Wharf", "… Light Rail", "… Metro").
 */
export function stopMode(place: Kinded): string | null {
  if (place.modes?.length) return place.modes[0]!;
  const kind = place.kind ?? '';
  if (!STOP_KINDS.has(kind)) return null;
  if (MODE_OF_KIND[kind]) return MODE_OF_KIND[kind]!;
  const name = place.name ?? '';
  if (/\bwharf\b/i.test(name)) return 'ferry';
  if (/\blight rail\b/i.test(name)) return 'light_rail';
  if (/\bmetro\b/i.test(name)) return 'metro';
  return kind === 'stop' ? 'bus' : 'train';
}

/** The icon for a search result: a train, Metro, tram, ferry, bus or coach for a stop; fuel, food or parking for those; a pin for the rest. */
export function placeIcon(place: Kinded): string {
  return stopMode(place) ?? ICON_OF_KIND[place.kind ?? ''] ?? 'pin';
}

/** "Train station", "Bus stop", "Ferry wharf", with the other modes that stop there ("Train station · also Metro, bus"); other places as kindLabel has them. */
export function placeKind(place: Kinded): string {
  const mode = stopMode(place);
  if (!mode) return kindLabel(place.kind);
  const others = (place.modes ?? []).filter((other) => other !== mode).map((other) => MODE_WORDS[other] ?? other);
  return others.length ? `${STOP_WORDS[mode] ?? 'Stop'} · also ${others.join(', ')}` : (STOP_WORDS[mode] ?? 'Stop');
}

/** The credit under a list of places: "Powered by Google" first whenever Google gave any of them, as Google's terms require. */
export function placesCredit(places: ReadonlyArray<{ source?: string }> | null | undefined): string {
  return places?.some((place) => place.source === 'google') ? 'Places: Powered by Google · Transport for NSW · © OpenStreetMap contributors' : 'Places: Transport for NSW · © OpenStreetMap contributors';
}

/** "Schofields, NSW 2762": the place's name with its address, as one line. */
export function placeLine(place: Pick<Place, 'name' | 'address'>): string {
  return place.address ? `${place.name}, ${place.address}` : place.name;
}

const PLACE_RANK: Record<string, number> = { station: 0, halt: 0, ferry_terminal: 0, tram_stop: 1, stop: 1, bus_stop: 1, suburb: 3 };

/** What kind of result a place is for ranking: a station or stop, a suburb, or a named place (business, landmark, address, street). */
export function placeGroup(place: { kind: string | null; modes?: string[] | null; stopId?: string | null }): 'stop' | 'suburb' | 'place' {
  if (place.kind === 'suburb') return 'suburb';
  if (place.stopId || stopMode(place) || (place.kind !== null && PLACE_RANK[place.kind] !== undefined && PLACE_RANK[place.kind]! < 3)) return 'stop';
  return 'place';
}

/** Driving: the business or place typed first, then stations, then suburbs. Public transport: stations and stops first, then suburbs, then places. */
const GROUP_ORDER: Record<'drive' | 'transit', Record<'stop' | 'suburb' | 'place', number>> = {
  drive: { place: 0, stop: 1, suburb: 2 },
  transit: { stop: 0, suburb: 1, place: 2 },
};

/**
 * Results in the order a traveller scans them. First the places actually
 * named for what was typed (the whole name or its start), then those where
 * every typed word starts a word of the name or address; within each, the
 * kinds the mode calls for (driving: the business typed; public transport:
 * the station), nearest first. Results that match nothing typed are the
 * provider's loose guesses ("Koala" bringing Kogarah) and are dropped
 * whenever anything matched; they stay only when nothing did. Google's
 * answers always count as matched: Google reads typos and other spellings.
 */
export function rankPlaces<T extends Place>(places: T[], query: string, near: Near = null, travel: 'drive' | 'transit' = 'drive'): T[] {
  if (!query.trim()) return places;
  // Google already matched the words itself, typos included ("Parramata"): its answers are never dropped as loose guesses.
  const scored = places.map((place, index) => ({ place, index, score: Math.max(matchScore(place, query), place.source === 'google' ? 1 : 0), group: GROUP_ORDER[travel][placeGroup(place)], metres: metresTo(place, near) ?? 0 }));
  const matched = scored.filter((entry) => entry.score > 0);
  const kept = matched.length ? matched : scored;
  return kept
    .sort((a, b) => Math.min(2, b.score) - Math.min(2, a.score) || a.group - b.group || (near ? a.metres - b.metres : 0) || a.index - b.index)
    .map(({ place }) => place);
}
/** Stations first, then stops, then streets and places, then suburbs: on the Trips tab "Sch" means Schofields Station before the suburb. */
export function stationsFirst<T extends { kind: string | null }>(places: T[]): T[] {
  return places
    .map((place, index) => ({ place, index }))
    .sort((a, b) => (PLACE_RANK[a.place.kind ?? ''] ?? 2) - (PLACE_RANK[b.place.kind ?? ''] ?? 2) || a.index - b.index)
    .map(({ place }) => place);
}

/**
 * MoveAU's word for a Google rating: Excellent above 4.8, Good from 4.0 to
 * 4.8, Moderate below 4. Null when Google gave no rating: nothing is invented.
 */
export function ratingWord(place: { rating?: number; ratings?: number }): 'Excellent' | 'Good' | 'Moderate' | null {
  const rating = place.rating;
  if (typeof rating !== 'number' || !(rating > 0)) return null;
  if (rating > 4.8) return 'Excellent';
  if (rating >= 4) return 'Good';
  return 'Moderate';
}

/** "Excellent · 4.9 ★ (1,204)" for a result row; empty when Google gave no rating. */
export function ratingLine(place: { rating?: number; ratings?: number }): string {
  const word = ratingWord(place);
  if (!word) return '';
  const count = place.ratings ? ` (${place.ratings.toLocaleString('en-AU')})` : '';
  return `${word} · ${place.rating!.toFixed(1)} ★${count}`;
}
