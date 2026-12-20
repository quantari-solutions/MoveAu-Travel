import { FUEL_SPOKEN, INTENT_WORD, PRIORITY_WORD, describeFood } from './answer';
import { parseRequest, tripPlacesIn, type AssistantQuery } from './parse';
import { PLACES, levenshtein, namesOf, normalise, resolvePlace } from './places';
import type { LocalTime } from './time';

/**
 * What MoveAU makes of a request while it is still being said, and what else
 * the words might have meant. It runs on the device, on the words alone, with
 * no data and no network, so the screen can follow the traveller as they speak.
 */

export type SlotKey = 'intent' | 'from' | 'to' | 'via' | 'near' | 'when' | 'how' | 'fuel' | 'litres' | 'food';

export interface UnderstoodSlot {
  key: SlotKey;
  label: string;
  value: string;
  /** False for a place MoveAU doesn't know: the screen marks it as a question. */
  known: boolean;
}

/** A place that was named but that MoveAU doesn't know, and the known places it may have been. */
export interface PlaceDoubt {
  role: 'from' | 'to' | 'via' | 'near';
  /** The place as heard. */
  heard: string;
  /** Known places it sounds or looks like, most likely first. Empty when nothing is close. */
  options: string[];
}

export interface Understanding {
  text: string;
  query: AssistantQuery;
  slots: UnderstoodSlot[];
  doubts: PlaceDoubt[];
  /** MoveAU can act on the words as they are: it knows what is asked and every place named. */
  sure: boolean;
}

/** Another way to read what was said, offered for the traveller to pick. */
export interface Reading {
  /** The request to ask, as words. */
  text: string;
  /** What it means, for the screen: "Trip from Kellyville to Parramatta". */
  label: string;
  /** The places in it that differ from the first reading, for a spoken question: "Did you mean Parramatta?" */
  changed: string[];
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "8:00 am", "7:30 pm tomorrow". */
export function describeLocalTime(time: LocalTime): string {
  const hour = time.hour % 12 === 0 ? 12 : time.hour % 12;
  return `${hour}:${String(time.minute).padStart(2, '0')} ${time.hour < 12 ? 'am' : 'pm'}${time.dayOffset === 1 ? ' tomorrow' : ''}`;
}

const placeSlot = (key: 'from' | 'to' | 'near', label: string, name: string): UnderstoodSlot => ({ key, label, value: name, known: resolvePlace(name) !== null });

/** Reads a request, finished or not, into the parts the screen shows. */
export function understand(text: string): Understanding {
  let query = parseRequest(text);
  // Half-said: "from Kellyville to" is a trip that hasn't got its destination yet.
  const started = query.intent === 'unknown' ? /\bfrom\s+(.+?)(?:\s+(?:to|into|towards))?\s*$/i.exec(text) : null;
  const origin = started ? tripPlacesIn(`from ${started[1]} to -`).origin : null;
  if (origin) query = { ...query, intent: 'plan_trip', origin, place: null };
  const slots: UnderstoodSlot[] = [];
  if (query.intent !== 'unknown') slots.push({ key: 'intent', label: 'Asking for', value: query.intent === 'cheapest_fuel' ? 'Cheapest fuel' : INTENT_WORD[query.intent], known: true });
  if (query.intent === 'plan_trip') {
    if (query.origin) slots.push(placeSlot('from', 'From', query.origin));
    if (query.place) slots.push(placeSlot('to', 'To', query.place));
    if (query.via) slots.push({ key: 'via', label: 'Via', value: query.via.minutes ? `${query.via.place}, ${query.via.minutes} min break` : query.via.place, known: resolvePlace(query.via.place) !== null });
  } else if (query.place) {
    slots.push(placeSlot('near', query.intent === 'unknown' ? 'Place' : 'Near', query.place));
  }
  if (query.time) {
    const when = describeLocalTime(query.time);
    slots.push({ key: 'when', label: 'When', value: query.timeKind === 'depart' ? `Leave ${when}` : query.timeKind === 'arrive' ? `Arrive by ${when}` : capital(when), known: true });
  }
  if (query.priority) slots.push({ key: 'how', label: 'How', value: PRIORITY_WORD[query.priority], known: true });
  if (query.parkAndRideOnly) slots.push({ key: 'how', label: 'How', value: 'Park&Ride only', known: true });
  if (query.fuelType) slots.push({ key: 'fuel', label: 'Fuel', value: capital(FUEL_SPOKEN[query.fuelType]), known: true });
  if (query.litres !== null) slots.push({ key: 'litres', label: 'Fill', value: `${query.litres} L`, known: true });
  if (query.food) slots.push({ key: 'food', label: 'Food', value: capital(describeFood(query.food)), known: true });

  const doubts: PlaceDoubt[] = slots
    .filter((slot): slot is UnderstoodSlot & { key: 'from' | 'to' | 'via' | 'near' } => (slot.key === 'from' || slot.key === 'to' || slot.key === 'via' || slot.key === 'near') && !slot.known)
    .map((slot) => ({ role: slot.key, heard: slot.key === 'via' ? slot.value.replace(/, \d+ min break$/, '') : slot.value, options: suggestPlaces(slot.key === 'via' ? slot.value.replace(/, \d+ min break$/, '') : slot.value) }));
  return { text, query, slots, doubts, sure: query.intent !== 'unknown' && doubts.length === 0 && !origin };
}

/** A label for a whole reading: "Trip from Kellyville to Parramatta, arrive by 9:00 am". */
export function describeUnderstanding(understanding: Understanding): string {
  const slot = (key: SlotKey) => understanding.slots.find((item) => item.key === key)?.value ?? null;
  const q = understanding.query;
  const extras = [slot('when'), slot('how')].filter((item): item is string => item !== null).map((item) => item.charAt(0).toLowerCase() + item.slice(1));
  const tail = extras.length ? `, ${extras.join(', ')}` : '';
  const near = slot('near') ? ` near ${slot('near')}` : '';
  switch (q.intent) {
    case 'plan_trip':
      return `Trip${slot('from') ? ` from ${slot('from')}` : ''}${slot('to') ? ` to ${slot('to')}` : ''}${slot('via') ? ` via ${slot('via')}` : ''}${tail}`;
    case 'find_parking':
      return `Parking${near}${tail}`;
    case 'cheapest_fuel':
      return `Cheapest ${q.fuelType ? FUEL_SPOKEN[q.fuelType] : 'fuel'}${near}${q.litres !== null ? `, ${q.litres} L` : ''}`;
    case 'traffic':
      return `Traffic${near}`;
    case 'set_food_preferences':
      return `Food: ${slot('food') ?? ''}`;
    default:
      return `“${understanding.text.trim()}”`;
  }
}

/**
 * A rough key for how a name sounds in Australian English, so a misheard
 * name still finds the place: doubled letters count once, "ph" is "f", an "r"
 * after a vowel is silent ("Hornsby" sounds like "Honsby"), "-ing" at the end
 * can lose its "g", and every run of vowels counts as one vowel.
 */
export function soundKey(text: string): string {
  let key = text.toLowerCase().replace(/[^a-z]/g, '');
  key = key.replace(/q/g, 'k').replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/z/g, 's').replace(/x/g, 'ks').replace(/wh/g, 'w');
  key = key.replace(/(.)\1+/g, '$1');
  key = key.replace(/ng$/, 'n');
  key = key.replace(/([aeiouy])r(?=[^aeiouy]|$)/g, '$1');
  key = key.replace(/^y/, 'J').replace(/[aeiouy]+/g, 'a').replace(/J/g, 'y');
  return key.replace(/(.)\1+/g, '$1');
}

const similarity = (a: string, b: string): number => (a && b ? 1 - levenshtein(a, b) / Math.max(a.length, b.length) : 0);

/** How likely a place is the one heard: by spelling, by sound, or because the words start its name. */
function closeness(heard: string, name: string): number {
  const said = heard.replace(/ /g, '');
  const written = name.replace(/ /g, '');
  const spelling = similarity(said, written);
  const sound = similarity(soundKey(said), soundKey(written)) * 0.95;
  const start = said.length >= 4 && written.startsWith(said) && written !== said ? 0.8 : 0;
  return Math.max(spelling, sound, start);
}

// Below this, a suburb MoveAU doesn't know ("Surry Hills") starts to pull in one it does (Seven Hills).
const CLOSE_ENOUGH = 0.75;

/** Known places a name might have been, most likely first: "Paramatter" gives Parramatta. */
export function suggestPlaces(heard: string, limit = 3): string[] {
  const words = normalise(heard).trim().replace(/[.:]/g, '').replace(/ (?:station|metro)$/, '');
  if (words.length < 3) return [];
  return PLACES.map((place) => ({ name: place.name, score: Math.max(...namesOf(place).map((name) => closeness(words, name))) }))
    .filter((candidate) => candidate.score >= CLOSE_ENOUGH)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((candidate) => candidate.name);
}

/** Known places that sound the same as a known place, such as Rouse Hill and Rosehill. A recogniser can mix them up. */
export function soundAlikes(name: string): string[] {
  const key = soundKey(name);
  return PLACES.filter((place) => place.name !== name && namesOf(place).some((other) => similarity(soundKey(other), key) >= 0.85)).map((place) => place.name);
}

/** The text with one place swapped for another, or null when the words for the first can't be found. */
function swapPlace(text: string, heard: string[], replacement: string): string | null {
  for (const words of heard) {
    const parts = words.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    if (!parts.length) continue;
    const pattern = new RegExp(`\\b${parts.join('[^a-z0-9]+')}\\b`, 'i');
    if (pattern.test(text)) return text.replace(pattern, replacement);
  }
  return null;
}

/** The same request means the same thing, whatever the words. */
function meaning(understanding: Understanding): string {
  const q = understanding.query;
  if (q.intent === 'unknown') return `unknown:${normalise(understanding.text).trim()}`;
  return JSON.stringify([q.intent, q.origin, q.place, q.via ?? null, q.time, q.timeKind, q.fuelType, q.litres, q.priority, q.parkAndRideOnly, q.food]);
}

const placesOf = (understanding: Understanding) => understanding.slots.filter((slot) => slot.key === 'from' || slot.key === 'to' || slot.key === 'near').map((slot) => slot.value);

/**
 * Other readings of what was said, worth offering: the recogniser's other
 * guesses, and the request with a misheard place swapped for known places
 * that sound like it. Only readings MoveAU can act on, and only ones that mean
 * something different from the first.
 *
 * `alternatives` are the recogniser's guesses, most likely first (or just the
 * typed text). With `soundAlikes`, places that sound the same as one that was
 * understood are offered too, for speech, where "Rose Hill" may be Rouse Hill.
 */
export function readingsToOffer(alternatives: string[], options: { limit?: number; soundAlikes?: boolean } = {}): Reading[] {
  const limit = options.limit ?? 4;
  const texts = [...new Set(alternatives.map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean))];
  if (!texts.length) return [];
  const first = understand(texts[0]!);

  /** The words with a doubtful place swapped for each known place it may be (and, for speech, each place that sounds the same). */
  const corrections = (text: string, reading: Understanding): string[] => {
    const out: string[] = [];
    for (const doubt of reading.doubts) {
      for (const option of doubt.options) {
        const swapped = swapPlace(text, [doubt.heard], option);
        if (swapped) out.push(swapped);
      }
    }
    if (!options.soundAlikes) return out;
    for (const slot of reading.slots) {
      if ((slot.key !== 'from' && slot.key !== 'to' && slot.key !== 'near') || !slot.known) continue;
      const place = PLACES.find((item) => item.name === slot.value);
      if (!place) continue;
      for (const alike of soundAlikes(place.name)) {
        const swapped = swapPlace(text, namesOf(place), alike);
        if (swapped) out.push(swapped);
      }
    }
    return out;
  };

  // Most likely first: the heard words with a place corrected, then the recogniser's other guesses, then corrections of its second guess.
  const second = texts[1];
  const candidates = [...corrections(texts[0]!, first), ...texts.slice(1), ...(second ? corrections(second, understand(second)) : [])];
  const seen = new Set([meaning(first)]);
  const firstPlaces = new Set(placesOf(first));
  const offers: Reading[] = [];
  for (const text of candidates) {
    const reading = understand(text);
    if (!reading.sure || seen.has(meaning(reading))) continue;
    seen.add(meaning(reading));
    offers.push({ text, label: describeUnderstanding(reading), changed: placesOf(reading).filter((place) => !firstPlaces.has(place)) });
    if (offers.length >= limit) break;
  }
  return offers;
}

/**
 * Puts a recogniser's guesses for each stretch of speech together into guesses
 * for the whole request: the best guess for every stretch first, then the same
 * with one stretch heard another way.
 */
export function combineHeard(segments: string[][], limit = 5): string[] {
  const join = (parts: string[]) => parts.join(' ').replace(/\s+/g, ' ').trim();
  const best = segments.map((guesses) => guesses[0] ?? '');
  const out = [join(best)];
  for (let index = segments.length - 1; index >= 0; index--) {
    for (const guess of segments[index]!.slice(1)) out.push(join(best.map((part, at) => (at === index ? guess : part))));
  }
  return [...new Set(out.filter(Boolean))].slice(0, limit);
}
