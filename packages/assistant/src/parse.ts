import type { Cuisine, Diet, FuelType, PriceLevel } from '@moveau/shared-types';
import { findPlace, normalise, placePhrase, resolvePlace } from './places';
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

/** A place to stop at on the way, and how long to stay there. */
export interface TripVia {
  place: string;
  /** Minutes to spend there: 0 for "via" with no break. */
  minutes: number;
}

/** What the traveller asked for, in a form MoveAU can act on. Nothing here is data. */
export interface AssistantQuery {
  intent: AssistantIntent;
  /** The place as named (for a trip, the destination), or null when none was named. */
  place: string | null;
  /** Where a trip starts, when named. */
  origin: string | null;
  /** A stop on the way with a break ("a 10 minute break at Seven Hills", "via Blacktown"), or null. */
  via?: TripVia | null;
  /** Places to go on to after the destination, in order: "to Chatkazz, then from there to Parramatta" has stops ["Parramatta"]. */
  stops?: string[];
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
// "park" alone is in too many place names (Harris Park, Macquarie Park) to mean parking: it counts only as the verb, with its object.
const PARKING_WORDS = /\b(park (?:at|near|in|there|here|the car|my car|close|nearby)|where (?:can|do|should|could|to) (?:i|we) park|parking|car ?parks?|spots?|spaces?|bays?|park and ride|park n ride|commuter car ?park)\b/;
const COMMUTE_WORDS = /\b(commute|commuting|get to|go to|going to|travel to|way to|route|trip|journey|directions|how long|drive or|or drive|by train|by metro|by bus|train|metro|bus|to work|to the city|to martin place|head(?:ing)? to|reach|arrive|arriving|leave from|leaving from|start from|starting from|set off|when (?:do|should|must) i (?:need to )?(?:leave|start|go|set off)|what time (?:do|should|must) i (?:need to )?(?:leave|start|go|set off))\b/;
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

const TRIP_WORDS = /\b(from [a-z].* to |take me to|drive to|driving to|navigate|directions|how do i get|how can i get|best way|plan a trip|plan my trip|plan the trip|plan my (?:day|journey|route)|trip to|reach|arrive (?:at|in)|get me to|(?:want|need|would like|like) to (?:go|get|travel|head) to|be (?:at|in) [a-z].* by)\b/;
/** Verbs that name where a trip ends: "reach Parramatta", "arrive at Central", "get to the city". */
const DESTINATION_VERBS = '(?:reach|arrive (?:at|in)|arriving (?:at|in)|get to|get me to|go to|going to|travel to|trip to|way to|drive to|driving to|take me to|head(?:ing)? to|directions to|route to|be at|be in)';
/** Words that name where a trip starts: "from Schofields", "leave from Schofields", "starting at Blacktown". */
const ORIGIN_WORDS = '(?:from|leave from|leaving from|leaving|leave|depart from|departing from|start from|starting from|starting at|start at)';
const NOT_DESTINATIONS = new Set(['work', 'the office', 'home', 'my place', 'me', 'here']);

/** Cuts a place phrase where the place name ends: "the city by 9" becomes "the city". */
function cut(phrase: string): string {
  return phrase.split(/\s(?:at|by|on|for|tomorrow|today|tonight|this|around|before|after|please|leaving|leave|arriving|arrive|reach|and|but|with|via|in the|in between|if|when|what|i|we|then|so|from|to|into|towards)\b|[.,;?!]|\s\d/)[0]!.trim();
}

const MINUTES = '(\\d{1,3})\\s*(?:minutes?|mins?|min)';
const VIA_PLACE = '([a-z0-9][a-z0-9 ]{1,40}?)';
/** A stop on the way: "a 10 minute break at Seven Hills", "stop at Blacktown for 15 minutes", "break of 10 minutes at 7 Hills", "via Blacktown". */
const VIA_PATTERNS: Array<{ pattern: RegExp; place: number; minutes: number | null }> = [
  { pattern: new RegExp(`\\b(?:(?:take|have|make|with|need|needed|had to take|have to take)\\s+(?:a |an )?)?(?:break|stop|stopover|stop over|rest|pause|wait|halt)\\s+(?:of|for)\\s+${MINUTES}\\s+(?:at|in)\\s+${VIA_PLACE}(?=\\s(?:at|by|on|for|tomorrow|today|tonight|this|around|before|after|please|leaving|leave|arriving|arrive|reach|and|but|with|if|when|what|i|we|then|so|from|to)\\b|[.,;?!]|$)`, 'i'), place: 2, minutes: 1 },
  { pattern: new RegExp(`\\b(?:(?:take|have|make|with|need|needed)\\s+)?(?:a |an )?${MINUTES}\\s+(?:break|stop|stopover|stop over|rest|pause|wait|halt)\\s+(?:at|in)\\s+${VIA_PLACE}(?=\\s(?:at|by|on|for|tomorrow|today|tonight|this|around|before|after|please|leaving|leave|arriving|arrive|reach|and|but|with|if|when|what|i|we|then|so|from|to)\\b|[.,;?!]|$)`, 'i'), place: 2, minutes: 1 },
  { pattern: new RegExp(`\\b(?:break|stop|stopover|stop over|rest|pause|wait|halt|stopping|breaking)\\s+(?:at|in)\\s+${VIA_PLACE}\\s+for\\s+${MINUTES}\\b`, 'i'), place: 1, minutes: 2 },
  { pattern: new RegExp(`\\b(?:via|through|stopping at|with a stop at|stop at|stopover at)\\s+${VIA_PLACE}(?=\\s(?:at|by|on|for|tomorrow|today|tonight|this|around|before|after|please|leaving|leave|arriving|arrive|reach|and|but|with|if|when|what|i|we|then|so|from|to)\\b|[.,;?!]|$)`, 'i'), place: 1, minutes: null },
];

/** The stop on the way named in the words, and the words with it taken out so it is not read as the destination. */
export function viaIn(text: string): { via: TripVia | null; rest: string } {
  const lower = lowerText(text);
  for (const { pattern, place, minutes } of VIA_PATTERNS) {
    const match = pattern.exec(lower);
    if (!match) continue;
    const name = namedPlace(match[place]);
    if (!name) continue;
    const stay = minutes === null ? 0 : Number(match[minutes]);
    if (!Number.isFinite(stay) || stay > 600) continue;
    return { via: { place: name, minutes: stay }, rest: `${lower.slice(0, match.index)} ${lower.slice(match.index + match[0].length)}`.replace(/\s+/g, ' ') };
  }
  return { via: null, rest: lower };
}

const SMALL_WORDS = new Set(['in', 'at', 'on', 'of', 'the', 'and', 'near', 'by']);
const titleCase = (words: string) => words.replace(/\b[a-z]+/g, (word, at: number) => (at > 0 && SMALL_WORDS.has(word) ? word : word[0]!.toUpperCase() + word.slice(1)));

/**
 * The place a phrase names. A known station or suburb said on its own is
 * that place; words around one ("Chatkazz in Harris Park", "the Thai
 * restaurant in Epping") name somewhere more exact, kept as said so MoveAU
 * can look it up.
 */
function namedPlace(phrase: string | undefined): string | null {
  if (!phrase) return null;
  const clean = cut(normalise(phrase).trim());
  if (!clean || NOT_DESTINATIONS.has(clean)) return null;
  const found = findPlace(clean);
  // "reach Parramatta" captured after "want to": the verb is not part of the name.
  const bare = clean.replace(/^(?:(?:reach|arrive at|arrive in|get to|go to|be at|be in|travel to|head to|towards|to|go|get|see|visit)\s+)+/, '').replace(/^(?:the|a)\s+/, '');
  if (found && (found.exact ? ` ${bare} `.includes(` ${found.heard} `) && bare.replace(found.heard, '').trim().replace(/^(?:station|metro)$/, '') === '' : bare.split(' ').length <= 3)) return found.place.name;
  return bare.length >= 3 && bare.split(' ').length <= 6 ? titleCase(bare) : null;
}

/** Where one clause of a request says to go on to: "then from there to Parramatta", "after that head to Chatswood", "and then Penrith". */
const ONWARD = new RegExp(`^(?:\\s*(?:and|,)?\\s*)?(?:from there|from that place|after that|afterwards|after which|next|later)?\\s*(?:,\\s*)?(?:(?:i|we) (?:want|need|would like|have|'?d like) to\\s+)?(?:(?:go|head|travel|get|continue|move|carry) (?:on )?(?:to|towards)|${DESTINATION_VERBS}|to|towards)?\\s*(.+)$`, 'i');

/**
 * A request with more than one destination, cut into the first trip and the
 * places to go on to, in order. "I want to go to Chatkazz in Harris Park,
 * then from there to Parramatta, and after that Penrith" gives the first
 * clause and the stops Parramatta and Penrith. The places are named, not
 * resolved: MoveAU looks each up.
 */
export function legsIn(text: string): { first: string; stops: string[] } {
  const lower = lowerText(text);
  const parts = lower.split(/\s*(?:,\s*)?\b(?:and then|then|after that|afterwards|after which|from there|and from there|and after that|next i|next we)\b\s*/);
  if (parts.length < 2) return { first: text, stops: [] };
  const stops: string[] = [];
  for (const part of parts.slice(1)) {
    const clause = part.replace(/^(?:,|and)\s*/, '').trim();
    if (!clause) continue;
    const match = ONWARD.exec(clause);
    const name = namedPlace(match?.[1] ?? clause);
    if (name) stops.push(name);
  }
  return { first: parts[0]!.trim(), stops };
}

/** Origin and destination of a trip: "from A to B", "to B from A", "reach B from A", "leave from A and arrive at B", or "to B". */
export function tripPlacesIn(text: string): { origin: string | null; destination: string | null } {
  const lower = viaIn(text).rest;
  const known = (name: string | null) => name !== null && resolvePlace(name) !== null;
  const fromTo = /\bfrom\s+(.+?)\s+(?:to|into|towards)\s+(.+)$/.exec(lower);
  const toFrom = /\b(?:to|towards)\s+(.+?)\s+from\s+(.+)$/.exec(lower);
  const byVerb = new RegExp(`\\b${DESTINATION_VERBS}\\s+(.+)$`).exec(lower);
  const destinations = [fromTo ? namedPlace(fromTo[2]) : null, toFrom ? namedPlace(toFrom[1]) : null, byVerb ? namedPlace(byVerb[1]) : null];
  // A place MoveAU knows beats a guess at a phrase: "reach Parramatta … I had to take a break" names Parramatta, not "Take A".
  const destination = destinations.find(known) ?? destinations.find((name) => name !== null) ?? null;
  const origins = [
    fromTo ? namedPlace(fromTo[1]) : null,
    toFrom ? namedPlace(toFrom[2]) : null,
    ...[...lower.matchAll(new RegExp(`\\b${ORIGIN_WORDS}\\s+([a-z0-9].*)$`, 'g'))].map((match) => namedPlace(match[1])),
  ].filter((name) => name !== destination);
  const origin = origins.find(known) ?? origins.find((name) => name !== null) ?? null;
  if (destination) return { origin, destination };
  const found = findPlace(lower);
  // "from Kellyville to" names only where it starts; a bare place name is where it goes.
  if (found && origin !== found.place.name) return { origin, destination: found.place.name };
  return { origin, destination: null };
}

/**
 * The free, offline understanding engine. It recognises the four things
 * MoveAU can answer today: parking near a place, the cheapest fuel after the
 * detour, the demo commute comparison, and reported traffic incidents.
 */
export function parseRequest(fullText: string): AssistantQuery {
  // "…, then from there to X": the first trip is read as usual; the places after it are its stops.
  const legs = legsIn(fullText);
  const text = legs.stops.length ? legs.first : fullText;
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
  if (legs.stops.length && (intent === 'unknown' || intent === 'plan_trip')) intent = 'plan_trip';

  const trip = intent === 'plan_trip' ? tripPlacesIn(text) : null;
  const via = intent === 'plan_trip' ? viaIn(text).via : null;
  const found = findPlace(text);
  // "Traffic on the way to the city" is about the route, not the destination, so it covers the whole area.
  const routeTraffic = intent === 'traffic' && /\b(on the way|on my way|way to|commute|route|drive to|driving to)\b/.test(lower);
  const place = trip ? trip.destination : routeTraffic || intent === 'set_food_preferences' ? null : (found?.place.name ?? placePhrase(text));
  // The time belongs to the whole request: "then go to Martin Place by 6pm" is when the last leg must arrive.
  const time = intent === 'find_parking' || intent === 'plan_trip' ? parseTime(via ? viaIn(fullText).rest : lowerText(fullText)) : null;
  // "Leaving at 7:30" is when to leave; "reach by 10", "be there at 10" and "when do I need to leave to arrive at 10" are all about arriving.
  const whole = lowerText(fullText);
  const arriving = /\b(reach|arrive|arriving|arrival|get there|be there|be at|be in|by \d|before \d|in time|when (?:do|should|must) i|what time (?:do|should|must) i)\b/.test(whole);
  const leaving = /\b(leave|leaving|depart|departing|set off|setting off|start at|starting at|start from|starting from)\b/.test(whole);
  return {
    intent,
    place,
    origin: trip?.origin ?? null,
    via,
    stops: intent === 'plan_trip' && legs.stops.length ? legs.stops : [],
    timeKind: intent === 'plan_trip' && time ? (leaving && !arriving ? 'depart' : 'arrive') : null,
    food,
    fuelType: intent === 'cheapest_fuel' ? fuelTypeIn(lower) : null,
    litres: intent === 'cheapest_fuel' ? litresIn(lower) : null,
    priority: priorityIn(lower, intent),
    parkAndRideOnly: intent === 'find_parking' && /\b(park and ride|park n ride|commuter car ?park|for the (?:metro|train))\b/.test(lower),
    time,
  };
}
