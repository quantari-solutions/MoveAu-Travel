import type { LngLat } from '@moveau/shared-types';

/**
 * Places the assistant can recognise by name. These are fixed geographic
 * points (station entrances and suburb centres), not live data. A request
 * naming a place outside this list is answered with "I don't know that place
 * yet", never with a guessed location.
 */
export interface Place {
  name: string;
  kind: 'station' | 'suburb' | 'city';
  location: LngLat;
  /** Other ways people say or spell it. Lower case. */
  aliases: string[];
}

const station = (name: string, lat: number, lng: number, aliases: string[] = []): Place => ({
  name, kind: 'station', location: { lat, lng }, aliases: [`${name.toLowerCase()} station`, `${name.toLowerCase()} metro`, ...aliases],
});
const suburb = (name: string, lat: number, lng: number, aliases: string[] = []): Place => ({ name, kind: 'suburb', location: { lat, lng }, aliases });

export const PLACES: Place[] = [
  // Sydney Metro North West and its Park&Ride stations.
  station('Tallawong', -33.6916, 150.906),
  station('Rouse Hill', -33.6913, 150.9244),
  station('Kellyville', -33.7135, 150.9353),
  station('Bella Vista', -33.7306, 150.944),
  station('Norwest', -33.7322, 150.9622),
  station('Hills Showground', -33.7278, 150.9873, ['showground', 'castle hill showground']),
  station('Castle Hill', -33.7297, 151.004),
  station('Cherrybrook', -33.7367, 151.032),
  station('Epping', -33.7727, 151.0822),
  station('Macquarie University', -33.7752, 151.1153, ['macquarie uni', 'mq uni']),
  station('Macquarie Park', -33.7787, 151.1255),
  station('North Ryde', -33.7965, 151.134),
  station('Chatswood', -33.7969, 151.1806),
  { name: 'Martin Place', kind: 'city', location: { lat: -33.8679, lng: 151.2108 }, aliases: ['martin place station', 'sydney cbd', 'the cbd', 'cbd', 'the city', 'city', 'sydney city'] },
  station('Central', -33.8832, 151.207, ['central station', 'sydney central']),
  station('Schofields', -33.704477, 150.873817),
  station('Hornsby', -33.702801, 151.098494),
  station('Seven Hills', -33.77443, 150.936513, ['7 hills', '7 hills station']),
  station('West Ryde', -33.807172, 151.090229),
  station('Blacktown', -33.7686, 150.9058),
  station('Parramatta', -33.817, 151.0049),
  station('North Sydney', -33.8404, 151.2073),
  station('Penrith', -33.7507, 150.6942),
  station('Liverpool', -33.9248, 150.9264),
  suburb('Baulkham Hills', -33.7612, 150.9874, ['baulko']),
  suburb('Glenhaven', -33.7037, 151.0026),
  suburb('Pennant Hills', -33.7383, 151.0718),
  suburb('Box Hill', -33.6417, 150.8961),
  // Rosehill is a different suburb from Rouse Hill; listing it stops "Rose Hill" being read as Rouse Hill.
  suburb('Rosehill', -33.8197, 151.0244, ['rose hill']),
  { name: 'Melbourne CBD', kind: 'city', location: { lat: -37.8136, lng: 144.9631 }, aliases: ['melbourne', 'melbourne city', 'melbourne cbd'] },
];

/** Where the demonstration commute starts. Used only in demo and mixed modes, and always said out loud. */
export const DEMO_HOME: Place = PLACES.find((place) => place.name === 'Rouse Hill')!;

export function normalise(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9.:\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

/** Words that never name a place, so fuzzy matching skips them. */
const NOT_PLACES = new Set(
  ('a an and any are at be best by can car cheap cheaper cheapest closed do diesel e10 fast faster fastest find for from fuel get go how i in is it ' +
    'litres me my near nearest now of on or park parking petrol please price prices ride road show space spaces spot spots station the there ' +
    'to today tomorrow traffic train trip way what when where which will with near morning evening tonight am pm metro bus drive driving ' +
    'free full open cost costs much many long take time leave arrive work home city town reach break stop minutes minute mins want need start see between').split(' '),
);

/** How many letters must change to turn one word into the other. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length]!;
}

export function namesOf(place: Place): string[] {
  return [place.name.toLowerCase(), ...place.aliases];
}

export interface PlaceMatch {
  place: Place;
  /** The words in the request that named it. */
  heard: string;
  exact: boolean;
}

/**
 * Finds a known place named in free text. Exact names win, longest first.
 * Otherwise one or two small slips are forgiven (speech recognition often
 * writes "Tallowong" or "Kelly Ville"), but only for names of five letters or more.
 */
export function findPlace(text: string): PlaceMatch | null {
  const haystack = normalise(text);
  const candidates = PLACES.flatMap((place) => namesOf(place).map((name) => ({ place, name })));
  candidates.sort((a, b) => b.name.length - a.name.length);
  for (const { place, name } of candidates) {
    if (haystack.includes(` ${name} `)) return { place, heard: name, exact: true };
  }

  const words = haystack.trim().split(' ').filter(Boolean);
  let best: { match: PlaceMatch; distance: number } | null = null;
  for (let size = 3; size >= 1; size--) {
    for (let start = 0; start + size <= words.length; start++) {
      const gram = words.slice(start, start + size);
      if (gram.some((word) => NOT_PLACES.has(word) || /\d/.test(word))) continue;
      const spoken = gram.join(' ');
      const joined = gram.join('');
      for (const place of PLACES) {
        for (const name of namesOf(place)) {
          if (name.length < 5) continue;
          const allowed = name.length >= 8 ? 2 : 1;
          const distance = Math.min(levenshtein(spoken, name), levenshtein(joined, name.replace(/ /g, '')));
          if (distance <= allowed && (best === null || distance < best.distance)) best = { match: { place, heard: spoken, exact: false }, distance };
        }
      }
    }
  }
  return best?.match ?? null;
}

const NOT_PLACE_PHRASES = new Set(['me', 'here', 'my location', 'where i am', 'home', 'my place', 'work', 'the office', 'the morning', 'the afternoon', 'the evening', 'the night', 'the moment']);

/**
 * The words after "at", "in", "near" and similar that seem to name a place,
 * even one MoveAU doesn't know. Used so "parking in Bondi" is answered with
 * "I don't know Bondi yet" instead of results for somewhere else.
 */
export function placePhrase(text: string): string | null {
  const lower = normalise(text).trim().replace(/[.:]/g, ' ');
  const match = /\b(?:at|in|near|around|nearby|close to|next to)\s+([a-z][a-z ]{1,40}?)(?=\s+(?:at|by|on|for|from|to|with|tomorrow|today|tonight|this|in|around|before|after|please)\b|\s+\d|$)/.exec(lower);
  if (!match) return null;
  let phrase = match[1]!.trim();
  if (NOT_PLACE_PHRASES.has(phrase)) return null;
  phrase = phrase.replace(/^(?:the|a)\s+/, '');
  const words = phrase.split(' ');
  if (!words.length || words.every((word) => NOT_PLACES.has(word))) return null;
  return phrase.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

/** A known place whose name or alias is exactly these words (a trailing "station" or "metro" allowed): never a place merely mentioned inside a longer name. */
export function resolvePlaceExactly(name: string | null | undefined): Place | null {
  if (!name || !name.trim()) return null;
  const words = normalise(name).trim().replace(/^(?:the )?/, '');
  const bare = words.replace(/ (?:station|metro)$/, '');
  return PLACES.find((place) => namesOf(place).some((known) => known === words || known === bare)) ?? null;
}

/** Resolves a place name given by the language model or typed by the user. */
export function resolvePlace(name: string | null | undefined): Place | null {
  if (!name || !name.trim()) return null;
  return findPlace(name)?.place ?? null;
}
