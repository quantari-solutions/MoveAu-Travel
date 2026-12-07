import type { Cuisine, Diet, FuelType, PriceLevel } from '@moveau/shared-types';
import { findPlace, normalise, placePhrase } from './places';
import { parseTime, type LocalTime } from './time';

export const ASSISTANT_INTENTS = ['find_parking', 'cheapest_fuel', 'plan_trip', 'traffic', 'set_food_preferences', 'unknown'] as const;
export type AssistantIntent = (typeof ASSISTANT_INTENTS)[number];

export const ASSISTANT_PRIORITIES = ['fastest', 'cheapest', 'fewest_transfers', 'least_walking', 'best_park_and_ride'] as const;
export type AssistantPriority = (typeof ASSISTANT_PRIORITIES)[number];

/** Eating preferences said in a request ("I'm vegetarian", "I love Thai"). */
export interface FoodStatement {
  diets: Diet[];
  likes: Cuisine[];
  avoid: Cuisine[];
  maxPriceLevel: PriceLevel | null;
}

/** What the traveller asked for, in a form MoveAU can act on. Nothing here is data. */
export interface AssistantQuery {
  intent: AssistantIntent;
  /** The place as named (for a trip, the destination), or null when none was named. */
  place: string | null;
  /** Where a trip starts, when named. */
  origin: string | null;
  /** Whether a trip's time is when to leave or when to arrive. */
  timeKind: 'depart' | 'arrive' | null;
  /** Eating preferences stated in the request, or null. */
  food: FoodStatement | null;
  fuelType: FuelType | null;
  litres: number | null;
  priority: AssistantPriority | null;
  parkAndRideOnly: boolean;
  time: LocalTime | null;
}

const has = (text: string, pattern: RegExp) => pattern.test(text);

const FUEL_WORDS = /\b(fuel|petrol|diesel|unleaded|ulp|e10|e85|u91|p95|p98|lpg|autogas|servo|service station|fill up|fill the car|refuel|top up the tank|price of (?:91|95|98))\b/;
const TRAFFIC_WORDS = /\b(traffic|accidents?|crash(?:es)?|incidents?|roadworks?|road works?|closures?|closed|jams?|congestion|congested|hazards?|delays? on|breakdowns?|is the [a-z0-9 ]+ (?:road|rd|motorway|highway) open)\b/;
const PARKING_WORDS = /\b(park|parking|car ?parks?|spots?|spaces?|bays?|park and ride|park n ride|commuter car ?park)\b/;
const COMMUTE_WORDS = /\b(commute|commuting|get to|go to|going to|travel to|way to|route|trip|journey|directions|how long|drive or|or drive|by train|by metro|by bus|train|metro|bus|to work|to the city|to martin place|head(?:ing)? to)\b/;
const COMPARE_WORDS = /\b(fastest|quickest|cheapest|best way|should i|better to|or the|compare|options)\b/;

/** Fuel names as people say them, most specific first. */
const FUEL_PATTERNS: Array<[RegExp, FuelType]> = [
  [/\bpremium diesel\b|\bpdl\b/, 'PDL'],
  [/\bdiesel\b|\bdl\b/, 'DL'],
  [/\be85\b/, 'E85'],
  [/\be10\b|\bethanol\b/, 'E10'],
  [/\b(?:p ?98|premium 98|98 (?:octane|unleaded|premium)|ultimate)\b|\b98\b/, 'P98'],
  [/\b(?:p ?95|premium 95|95 (?:octane|unleaded|premium))\b|\b95\b/, 'P95'],
  [/\blpg\b|\bautogas\b|\bgas\b/, 'LPG'],
  [/\b(?:u ?91|91|regular|unleaded|ulp)\b/, 'U91'],
  [/\bpremium\b/, 'P95'],
];

const PRIORITY_PATTERNS: Array<[RegExp, AssistantPriority]> = [
  [/\b(fastest|quickest|fast|soonest|earliest|in a hurry)\b/, 'fastest'],
  [/\b(cheapest|cheaper|cheap|save money|lowest cost|least money)\b/, 'cheapest'],
  [/\b(fewest (?:transfers|changes)|no (?:transfers|changes)|direct|one seat)\b/, 'fewest_transfers'],
  [/\b(least walking|less walking|shortest walk|not much walking|walk less|minimal walking)\b/, 'least_walking'],
  [/\b(park and ride|park n ride)\b/, 'best_park_and_ride'],
];

function lowerText(text: string): string {
  return text.toLowerCase().replace(/&/g, ' and ').replace(/[’']/g, '').replace(/\s+/g, ' ').trim();
}

export function fuelTypeIn(text: string): FuelType | null {
  const lower = lowerText(text);
  for (const [pattern, type] of FUEL_PATTERNS) if (pattern.test(lower)) return type;
  return null;
}

function litresIn(lower: string): number | null {
  const match = /\b(\d{1,3}(?:\.\d+)?)\s*(?:litres?|liters?|l)\b/.exec(lower);
  if (!match) return null;
  const litres = Number(match[1]);
  return litres > 0 && litres <= 200 ? litres : null;
}

function priorityIn(lower: string, intent: AssistantIntent): AssistantPriority | null {
  if (intent !== 'plan_trip') return null;
  for (const [pattern, priority] of PRIORITY_PATTERNS) if (pattern.test(lower)) return priority;
  return null;
}

const DIET_PATTERNS: Array<[RegExp, Diet]> = [
  [/\bvegan\b/, 'vegan'],
  [/\b(vegetarian|veggie|vego)\b/, 'vegetarian'],
  [/\bhalal\b/, 'halal'],
  [/\bkosher\b/, 'kosher'],
  [/\b(gluten ?free|coeliac|celiac|no gluten)\b/, 'gluten_free'],
];
const CUISINE_PATTERNS: Array<[RegExp, Cuisine]> = [
  [/\bthai\b/, 'thai'],
  [/\b(indian|curry|curries)\b/, 'indian'],
  [/\b(chinese|dumplings?|yum cha)\b/, 'chinese'],
  [/\b(japanese|sushi|ramen)\b/, 'japanese'],
  [/\bkorean\b/, 'korean'],
  [/\b(vietnamese|pho|banh mi)\b/, 'vietnamese'],
  [/\b(italian|pasta)\b/, 'italian'],
  [/\bpizzas?\b/, 'pizza'],
  [/\bburgers?\b/, 'burgers'],
  [/\b(mexican|tacos?|burritos?)\b/, 'mexican'],
  [/\b(lebanese|kebabs?)\b/, 'lebanese'],
  [/\b(greek|souvlaki|gyros?)\b/, 'greek'],
  [/\b(seafood|fish)\b/, 'seafood'],
  [/\b(cafes?|coffee|brunch|breakfast)\b/, 'cafe'],
  [/\b(bakery|bakeries|pastr(?:y|ies)|pies?)\b/, 'bakery'],
  [/\b(healthy|salads?)\b/, 'healthy'],
  [/\b(australian|pub food|aussie)\b/, 'australian'],
];
const LIKE_VERBS = /\b(?:i (?:really )?(?:like|love|enjoy|prefer|fancy|want)|im (?:a )?(?:fan of|into)|my favourite(?: food| cuisine)?(?: is)?|we (?:like|love))\b/;
const AVOID_VERBS = /\b(?:i (?:dont|do not|never|cant|cannot|wont) (?:like|eat|have|stand)|i (?:hate|avoid)|(?:im |i am )?allergic to|no more|not a fan of|avoid)\b/;

function cuisinesIn(text: string): Cuisine[] {
  return CUISINE_PATTERNS.filter(([pattern]) => pattern.test(text)).map(([, cuisine]) => cuisine);
}

/** Eating preferences in the words, or null. Diets count anywhere; likes and dislikes need a verb. */
export function foodStatementIn(text: string): FoodStatement | null {
  const lower = lowerText(text);
  const diets = DIET_PATTERNS.filter(([pattern]) => pattern.test(lower)).map(([, diet]) => diet);
  if (diets.includes('vegan') && !diets.includes('vegetarian')) diets.push('vegetarian');
  const likes: Cuisine[] = [];
  const avoid: Cuisine[] = [];
  // Split on sentence breaks and "but" so "I love Thai but not seafood" reads both ways.
  for (const clause of lower.split(/[.,;!?]| but | and (?=i )| although /)) {
    const avoidAt = clause.search(AVOID_VERBS);
    const likeAt = clause.search(LIKE_VERBS);
    if (avoidAt >= 0) avoid.push(...cuisinesIn(clause.slice(avoidAt)));
    else if (likeAt >= 0) likes.push(...cuisinesIn(clause.slice(likeAt)));
    else if (/^\s*(?:not|no)\b/.test(clause)) avoid.push(...cuisinesIn(clause));
  }
  let maxPriceLevel: PriceLevel | null = null;
  if (/\b(cheap eats|on a budget|budget|nothing fancy|inexpensive|cheap food)\b/.test(lower)) maxPriceLevel = 2;
  else if (/\b(mid ?range|not too expensive)\b/.test(lower)) maxPriceLevel = 3;
  if (!diets.length && !likes.length && !avoid.length && maxPriceLevel === null) return null;
  const unique = <T,>(items: T[]) => [...new Set(items)];
  return { diets: unique(diets), likes: unique(likes.filter((cuisine) => !avoid.includes(cuisine))), avoid: unique(avoid), maxPriceLevel };
}

const TRIP_WORDS = /\b(from [a-z].* to |take me to|drive to|driving to|navigate|directions|how do i get|how can i get|best way|plan a trip|plan my trip|trip to)\b/;
const NOT_DESTINATIONS = new Set(['work', 'the office', 'home', 'my place', 'me', 'here']);

/** Cuts a place phrase where the place name ends: "the city by 9" becomes "the city". */
function cut(phrase: string): string {
  return phrase.split(/\s(?:at|by|on|for|tomorrow|today|tonight|this|around|before|after|please|leaving|arriving|and|with|via|in the|if)\b|\s\d/)[0]!.trim();
}

function namedPlace(phrase: string | undefined): string | null {
  if (!phrase) return null;
  const clean = cut(normalise(phrase).trim());
  if (!clean || NOT_DESTINATIONS.has(clean)) return null;
  const found = findPlace(clean);
  if (found) return found.place.name;
  const bare = clean.replace(/^(?:the|a)\s+/, '');
  return bare.length >= 3 && bare.split(' ').length <= 4 ? bare.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) : null;
}

/** Origin and destination of a trip: "from A to B", "to B from A", or "to B". */
export function tripPlacesIn(text: string): { origin: string | null; destination: string | null } {
  const lower = lowerText(text);
  const fromTo = /\bfrom\s+(.+?)\s+(?:to|into|towards)\s+(.+)$/.exec(lower);
  if (fromTo) return { origin: namedPlace(fromTo[1]), destination: namedPlace(fromTo[2]) };
  const toFrom = /\b(?:to|towards)\s+(.+?)\s+from\s+(.+)$/.exec(lower);
  if (toFrom) return { origin: namedPlace(toFrom[2]), destination: namedPlace(toFrom[1]) };
  const found = findPlace(text);
  if (found) return { origin: null, destination: found.place.name };
  const to = /\b(?:get to|go to|going to|travel to|trip to|way to|drive to|driving to|take me to|head(?:ing)? to|directions to|route to)\s+(.+)$/.exec(lower);
  return { origin: null, destination: to ? namedPlace(to[1]) : null };
}

/**
 * The free, offline understanding engine. It recognises the four things
 * MoveAU can answer today: parking near a place, the cheapest fuel after the
 * detour, the demo commute comparison, and reported traffic incidents.
 */
export function parseRequest(text: string): AssistantQuery {
  const lower = lowerText(text);
  let intent: AssistantIntent = 'unknown';
  if (has(lower, TRIP_WORDS) && !has(lower, FUEL_WORDS)) {
    intent = 'plan_trip';
  } else if (has(lower, FUEL_WORDS) || (fuelTypeIn(lower) !== null && /\b(cheap|cheapest|price|prices|fill|near|nearest)\b/.test(lower) && !has(lower, COMMUTE_WORDS))) {
    intent = 'cheapest_fuel';
  } else if (has(lower, TRAFFIC_WORDS)) {
    intent = 'traffic';
  } else if (has(lower, PARKING_WORDS)) {
    intent = has(lower, COMMUTE_WORDS) && has(lower, COMPARE_WORDS) ? 'plan_trip' : 'find_parking';
  } else if (has(lower, COMMUTE_WORDS)) {
    intent = 'plan_trip';
  }
  const food = foodStatementIn(text);
  if (intent === 'unknown' && food) intent = 'set_food_preferences';

  const trip = intent === 'plan_trip' ? tripPlacesIn(text) : null;
  const found = findPlace(text);
  // "Traffic on the way to the city" is about the route, not the destination, so it covers the whole area.
  const routeTraffic = intent === 'traffic' && /\b(on the way|on my way|way to|commute|route|drive to|driving to)\b/.test(lower);
  const place = trip ? trip.destination : routeTraffic || intent === 'set_food_preferences' ? null : (found?.place.name ?? placePhrase(text));
  const time = intent === 'find_parking' || intent === 'plan_trip' ? parseTime(lower) : null;
  return {
    intent,
    place,
    origin: trip?.origin ?? null,
    timeKind: intent === 'plan_trip' && time ? (/\b(leave|leaving|depart|departing|set off|setting off|start at|starting at)\b/.test(lower) ? 'depart' : 'arrive') : null,
    food,
    fuelType: intent === 'cheapest_fuel' ? fuelTypeIn(lower) : null,
    litres: intent === 'cheapest_fuel' ? litresIn(lower) : null,
    priority: priorityIn(lower, intent),
    parkAndRideOnly: intent === 'find_parking' && /\b(park and ride|park n ride|commuter car ?park|for the (?:metro|train))\b/.test(lower),
    time,
  };
}
