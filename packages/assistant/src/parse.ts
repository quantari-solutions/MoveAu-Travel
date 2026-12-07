import type { FuelType } from '@moveau/shared-types';
import { findPlace, placePhrase } from './places';
import { parseTime, type LocalTime } from './time';

export const ASSISTANT_INTENTS = ['find_parking', 'cheapest_fuel', 'plan_commute', 'traffic', 'unknown'] as const;
export type AssistantIntent = (typeof ASSISTANT_INTENTS)[number];

export const ASSISTANT_PRIORITIES = ['fastest', 'cheapest', 'fewest_transfers', 'least_walking', 'best_park_and_ride'] as const;
export type AssistantPriority = (typeof ASSISTANT_PRIORITIES)[number];

/** What the traveller asked for, in a form MoveAU can act on. Nothing here is data. */
export interface AssistantQuery {
  intent: AssistantIntent;
  /** The place as named, or null when none was named. */
  place: string | null;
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
  if (intent !== 'plan_commute') return null;
  for (const [pattern, priority] of PRIORITY_PATTERNS) if (pattern.test(lower)) return priority;
  return null;
}

/**
 * The free, offline understanding engine. It recognises the four things
 * MoveAU can answer today: parking near a place, the cheapest fuel after the
 * detour, the demo commute comparison, and reported traffic incidents.
 */
export function parseRequest(text: string): AssistantQuery {
  const lower = lowerText(text);
  let intent: AssistantIntent = 'unknown';
  if (has(lower, FUEL_WORDS) || (fuelTypeIn(lower) !== null && /\b(cheap|cheapest|price|prices|fill|near|nearest)\b/.test(lower) && !has(lower, COMMUTE_WORDS))) {
    intent = 'cheapest_fuel';
  } else if (has(lower, TRAFFIC_WORDS)) {
    intent = 'traffic';
  } else if (has(lower, PARKING_WORDS)) {
    intent = has(lower, COMMUTE_WORDS) && has(lower, COMPARE_WORDS) ? 'plan_commute' : 'find_parking';
  } else if (has(lower, COMMUTE_WORDS)) {
    intent = 'plan_commute';
  }

  const found = findPlace(text);
  // "Traffic on the way to the city" is about the route, not the destination, so it covers the whole area.
  const routeTraffic = intent === 'traffic' && /\b(on the way|on my way|way to|commute|route|drive to|driving to)\b/.test(lower);
  const place = routeTraffic ? null : (found?.place.name ?? placePhrase(text));
  return {
    intent,
    place,
    fuelType: intent === 'cheapest_fuel' ? fuelTypeIn(lower) : null,
    litres: intent === 'cheapest_fuel' ? litresIn(lower) : null,
    priority: priorityIn(lower, intent),
    parkAndRideOnly: intent === 'find_parking' && /\b(park and ride|park n ride|commuter car ?park|for the (?:metro|train))\b/.test(lower),
    time: intent === 'find_parking' || intent === 'plan_commute' ? parseTime(lower) : null,
  };
}
