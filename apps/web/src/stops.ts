import type { Place } from './api';
import { cumulative } from './nav';
import { alongRoute } from './ways';

/**
 * Stops on a drive, as in other maps apps: from your location through stop A,
 * stop B… to the destination, in the order chosen. The traveller can add,
 * remove and move stops, and say "find me an Indian restaurant on the way",
 * which adds the best match along the route as a stop.
 */

export const MAX_STOPS = 8;
const LETTERS = 'ABCDEFGH';

/** "A", "B"…: a stop's letter on the map and in the list. */
export const stopLetter = (index: number): string => LETTERS[index] ?? String(index + 1);

/** The stops with one moved up (-1) or down (+1); unchanged at either end. */
export function moveStop<T>(stops: T[], index: number, step: -1 | 1): T[] {
  const target = index + step;
  if (index < 0 || index >= stops.length || target < 0 || target >= stops.length) return stops;
  const next = [...stops];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

/**
 * The trip's points (the stops, then the destination) with one taken out and
 * put back at another place: whatever ends up last is the destination.
 * Unchanged when either index is outside the list.
 */
export function movePoint<T>(points: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= points.length || to >= points.length) return points;
  const next = [...points];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

/** Which row a dragged row is over, from how far it has been dragged and how tall a row is. */
export function dragTarget(from: number, draggedPx: number, rowPx: number, count: number): number {
  if (rowPx <= 0) return from;
  return Math.max(0, Math.min(count - 1, from + Math.round(draggedPx / rowPx)));
}

/** The point the given distance along a line, for searching ahead of the driver. */
export function pointAlong(line: Array<[number, number]>, metres: number): { lng: number; lat: number } | null {
  if (!line.length) return null;
  const along = cumulative(line);
  const index = along.findIndex((value) => value >= metres);
  const point = line[index === -1 ? line.length - 1 : index]!;
  return { lng: point[0], lat: point[1] };
}

/**
 * Of the places found, the best stop for a driver at `fromMetres` along the
 * route: ahead of them, as close to the road as possible, then the sooner one.
 * A kilometre off the route costs about two of driving, so closeness weighs most.
 * Null when nothing is ahead within 5 km of the route.
 */
export function bestStopAlong(places: Place[], line: Array<[number, number]>, fromMetres = 0): { place: Place; metresAlong: number; metresOff: number } | null {
  const along = cumulative(line);
  let best: { place: Place; metresAlong: number; metresOff: number; score: number } | null = null;
  for (const place of places) {
    const where = alongRoute(place.location, line, along);
    if (where.metresAlong < fromMetres + 200 || where.metresOff > 5_000) continue;
    const score = where.metresOff * 2 + (where.metresAlong - fromMetres) * 0.15;
    if (!best || score < best.score) best = { place, ...where, score };
  }
  return best ? { place: best.place, metresAlong: best.metresAlong, metresOff: best.metresOff } : null;
}

/** Puts a new stop among the others in the order the route reaches them. */
export function insertByRoute(stops: Place[], place: Place, line: Array<[number, number]>): Place[] {
  const along = cumulative(line);
  const at = (item: Place) => alongRoute(item.location, line, along).metresAlong;
  const where = at(place);
  const index = stops.findIndex((stop) => at(stop) > where);
  return index === -1 ? [...stops, place] : [...stops.slice(0, index), place, ...stops.slice(index)];
}

const ALONG_WORDS = /\b(?:on|along) (?:the|my|our) (?:way|route|drive|trip)\b|\bon the way\b|\ben route\b|\bon my way\b/;
const THINGS = /\b(restaurants?|cafes?|caf[eé]|coffee|takeaway|take away|food|eat|lunch|dinner|breakfast|petrol|fuel|servo|service station|gas station|supermarket|grocer(?:y|ies)|chemist|pharmacy|atm|toilets?|bathroom|rest stop|rest area|bakery|pub|bar|hotel|motel|mcdonald'?s|kfc|hungry jack'?s|subway|starbucks|woolworths|coles|aldi|bunnings|7-?eleven|ampol|bp|shell|caltex|metro petroleum|charger|charging|ev)\b/;
const QUERY_FOR: Array<[RegExp, string]> = [
  [/^(?:petrol|fuel|servo|gas station|service station|gas)$/, 'petrol station'],
  [/^(?:charger|charging|ev|ev charger|charging station)$/, 'EV charging station'],
  [/^(?:toilets?|bathroom)$/, 'public toilet'],
  [/^(?:food|something to eat|eat|a bite)$/, 'restaurant'],
  [/^(?:coffee)$/, 'coffee'],
];

/**
 * "On the way, find me an Indian restaurant", "add a stop at Woolworths",
 * "I need petrol on the way": what to look for along the route, or null when
 * the words are not such a request.
 */
export function alongQuery(said: string): string | null {
  const text = said.toLowerCase().replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  const stopAt = /\b(?:add (?:a |another )?stop (?:at|to|for|in)|(?:make a )?stop (?:at|by|in) (?:a |an |the )?|pull (?:in|over) (?:at|for))\s*(.+)$/.exec(text);
  let wanted = stopAt?.[1] ?? null;
  if (!wanted) {
    const along = ALONG_WORDS.test(text);
    const find = /\b(?:find|show|get|search for|look for|looking for|need|want|take me to|i'?d like)\s+(?:me\s+|us\s+)?(.+)$/.exec(text);
    if (!find) return null;
    // "Find somewhere for coffee" with no route words stays a general food question.
    if (!along && (!THINGS.test(find[1]!) || /^(?:somewhere|something|anywhere|anything)\b/.test(find[1]!))) return null;
    wanted = find[1]!;
  }
  const query = wanted
    .replace(ALONG_WORDS, ' ')
    .replace(/\b(?:please|thanks|thank you|nearby|near me|near here|around here|close by|quickly|now)\b/g, ' ')
    .replace(/^\s*(?:somewhere|something|anywhere|anything|a place|places?)\s+(?:to get|to have|for|with|that (?:has|sells))\s+/g, '')
    .replace(/^(?:\s*(?:a|an|the|some|any|good|nice|nearest|closest|cheapest|best|quick|place|places)\b\s*)+/g, '')
    .replace(/\s+(?:to|for)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!query || query.length < 2) return null;
  return QUERY_FOR.find(([pattern]) => pattern.test(query))?.[1] ?? query;
}

/** "Indian restaurant" from "indian restaurant": the words a person would say back. */
export const spokenQuery = (query: string): string => query.replace(/\b(\w)/, (letter) => letter.toUpperCase());

/** Which stop a route's leg ends at: leg i ends at stop i, the last leg at the destination. Stops reached are those whose leg end is behind the driver. */
export function stopsReached(legs: Array<{ endMetres: number }> | undefined, metresAlong: number, within = 40): number {
  if (!legs || legs.length < 2) return 0;
  let reached = 0;
  for (const leg of legs.slice(0, -1)) if (metresAlong >= leg.endMetres - within) reached += 1;
  return reached;
}
