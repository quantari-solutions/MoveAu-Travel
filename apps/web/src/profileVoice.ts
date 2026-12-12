/**
 * Set up the profile by voice. "My name is Manan, I drive a red Toyota
 * Corolla on 95, a 50 litre tank. Adult Opal. I'm vegetarian and love Indian.
 * I work Monday to Friday, need to be at work by 9, home is in Schofields and
 * work is Parramatta, I take the train, I need 45 minutes to get ready."
 *
 * Everything here is worked out on this phone, with the same rules Ask MoveAU
 * uses for fuel and food. The name, car and days never leave the phone. Only
 * the names of home and work go to the place search, to find where they are.
 * (When cloud hearing is on, the recording itself goes to the hearing service
 * to be turned into words, and nothing else.)
 */
import { fuelTypeIn, foodStatementIn, parseTime, type FoodStatement } from '@moveau/assistant';
import { CUISINE_LABELS, DIET_LABELS, FUEL_TYPE_LABELS, OPAL_CARD_LABELS, type FuelType, type OpalCard } from '@moveau/shared-types';
import { CAR_COLOURS } from './carBody';
import { suggestCars } from './cars';
import type { Place } from './api';
import { DEFAULT_ROUTINE, type Routine, type Settings } from './settings';

export interface ProfileWords {
  name?: string;
  car?: string;
  carColour?: string;
  fuelType?: FuelType;
  litres?: number;
  consumption?: number;
  opalCard?: OpalCard;
  food?: FoodStatement;
  mealBudget?: number;
  accessibleParking?: boolean;
  routine?: {
    days?: number[];
    arriveBy?: string;
    home?: string;
    work?: string;
    mode?: Routine['mode'];
    readyMinutes?: number;
  };
}

const lower = (text: string) => text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
const titleCase = (words: string) => words.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
const WORD_NUMBERS: Record<string, number> = { 'half an': 0.5, 'half a': 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fortyfive: 45, 'forty-five': 45, 'forty five': 45, fifty: 50, sixty: 60, ninety: 90 };
const numberIn = (text: string): number | null => {
  const digits = /\d+(?:\.\d+)?/.exec(text);
  if (digits) return Number(digits[0]);
  // Longer phrases first, so "half an" wins over "an".
  const word = Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).find((name) => new RegExp(`\\b${name}\\b`).test(text));
  return word ? WORD_NUMBERS[word]! : null;
};

const DAY_WORDS: Array<[RegExp, number]> = [
  [/\bmon(?:day)?s?\b/, 1], [/\btue(?:s|sday)?s?\b/, 2], [/\bwed(?:nesday)?s?\b/, 3], [/\bthu(?:r|rs|rsday)?s?\b/, 4], [/\bfri(?:day)?s?\b/, 5], [/\bsat(?:urday)?s?\b/, 6], [/\bsun(?:day)?s?\b/, 7],
];
const dayOf = (word: string): number | null => DAY_WORDS.find(([pattern]) => pattern.test(word))?.[1] ?? null;

/** "Monday to Friday", "weekdays", "every day", "Monday, Wednesday and Friday", "Tuesday through Saturday". */
export function daysIn(text: string): number[] | null {
  if (/\b(?:every ?day|all week|seven days|7 days)\b/.test(text)) return [1, 2, 3, 4, 5, 6, 7];
  if (/\b(?:weekdays|monday to friday|mon to fri|mon-fri|monday through friday)\b/.test(text)) return [1, 2, 3, 4, 5];
  const range = /\b((?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\s+(?:to|through|till|until|-)\s+((?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\b/.exec(text);
  if (range) {
    const from = dayOf(range[1]!);
    const to = dayOf(range[2]!);
    if (from && to) {
      const days: number[] = [];
      for (let day = from; ; day = (day % 7) + 1) {
        days.push(day);
        if (day === to || days.length === 7) break;
      }
      return days;
    }
  }
  const days = DAY_WORDS.filter(([pattern]) => pattern.test(text)).map(([, day]) => day);
  return days.length ? days : null;
}

const SMALL_HOURS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const digitsForWords = (spoken: string) => spoken.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, (word) => String(SMALL_HOURS[word]));

/** "be at work by 9", "start at 8:30", "arrive by 9 am", "need to be there by nine", "be at Parramatta by 9". */
function arriveByIn(text: string): string | null {
  const match = /\b(?:be (?:at|in) [a-z ]*?|start(?: work)?|arrive(?: at work)?|get (?:to work|there)|work starts?|at work)\s+(by|at|from|around|before)\s+([^,.;]+)/.exec(text) ?? /\b(by|before)\s+((?:\d{1,2}(?::\d{2})?|[a-z]+)\s*(?:am|pm|o'?clock)?)\s*(?:in the morning)?(?=[,.;]|$| (?:and|i|we|home|work|from))/.exec(text);
  if (!match) return null;
  const spoken = digitsForWords(match[2]!).replace(/\s+(?:and|i|we|home|work|from)\b.*$/, '');
  const time = parseTime(`${match[1]} ${spoken}`);
  if (!time) return null;
  // A bare "by 9" at work means the morning; "by 5" means the afternoon only when said as 5 pm.
  const bare = !/\b(am|pm)\b/.test(spoken);
  const hour = bare && time.hour >= 13 && time.hour <= 23 ? time.hour - 12 : time.hour;
  return `${String(hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;
}

const DAY_START = /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekdays|every|mon|tue|wed|thu|fri|sat|sun|from|home|work|there|the office|by|at|in)\b/;

/** The place after "home is", "I live in", "work is at", "I work in"; cut at the next clause. The first match that names a place wins. */
function placeAfter(text: string, pattern: RegExp): string | null {
  for (const match of text.matchAll(pattern)) {
    const rest = match[1]!.split(/[,.;]| and (?:i |my |work |home |then )| but | i | my work| work is| home is| by | at (?:\d|nine|eight|seven|six|ten)| from /)[0]!.trim();
    const cleaned = rest.replace(/^(?:in|at|near|around)\s+/, '').replace(/\s+(?:station|train station)$/, ' Station').trim();
    if (cleaned && cleaned.length <= 60 && !DAY_START.test(cleaned) && !/^\d/.test(cleaned)) return titleCase(cleaned);
  }
  return null;
}

/** Reads what was said about the traveller into profile fields; anything not mentioned is left out. */
export function profileWordsIn(said: string): ProfileWords {
  const text = lower(said);
  const words: ProfileWords = {};

  const name = /\b(?:my name is|my name's|call me|i am|i'm|this is|it's|its)\s+([a-z][a-z'-]{1,24})(?=[,.;!]|\s|$)/.exec(text);
  if (name && !/^(?:a|an|the|vegetarian|vegan|driving|going|working|at|in|on|from|not|here|hungry|halal|allergic|fine|good|ok|okay|new|also|usually|normally|mostly)$/.test(name[1]!)) words.name = titleCase(name[1]!);

  const colour = CAR_COLOURS.find(([id]) => new RegExp(`\\b${id}\\b`).test(text));
  if (colour && /\b(?:car|drive|driving|toyota|holden|mazda|hyundai|kia|ford|honda|nissan|tesla|bmw|mercedes|audi|volkswagen|vw|subaru|mitsubishi|suzuki|isuzu|mg|byd|lexus|jeep|ute|suv|hatch|sedan)\b/.test(text)) words.carColour = colour[0];
  const carPhrase = /\b(?:i drive|i've got|i have|my car is|my car's|i own|driving)\s+(?:a|an|the)?\s*(?:(?:red|white|black|silver|blue|gold|green|grey|gray|new|old|little|big|small)\s+)*([a-z0-9][a-z0-9 -]{1,40}?)(?=[,.;]| on | with | and | that | which | running | uses | takes |$)/.exec(text);
  if (carPhrase) {
    const typed = carPhrase[1]!.replace(/\b(?:car|ute|suv|hatch|hatchback|sedan|wagon)\b/g, ' ').trim();
    // "I drive in", "I drive to work": not a car.
    const notACar = /^(?:in|to|into|there|home|from|at|on|up|down|every|most|myself|a lot|lot|my|the|car|ute|suv|van|truck)\b/.test(typed) || typed.length < 3;
    const known = !notACar ? suggestCars(typed, 1)[0] : undefined;
    if (known) words.car = known;
    else if (typed && !notACar) words.car = titleCase(typed);
  }

  if (/\b(?:fuel|petrol|diesel|runs on|takes|uses|unleaded|premium|e10|lpg|95|98|91)\b/.test(text)) {
    const fuel = fuelTypeIn(text.replace(/\b\d{1,3}\s*(?:litres?|liters?|l)\b/g, ' ').replace(/\b(?:by|at|before)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?/g, ' '));
    if (fuel) words.fuelType = fuel;
  }
  const litres = /\b(\d{1,3})\s*(?:litres?|liters?|l)\b(?: tank)?|\btank (?:is|of|holds|takes)?\s*(?:about |around )?(\d{1,3})\b/.exec(text);
  if (litres) {
    const value = Number(litres[1] ?? litres[2]);
    if (value >= 5 && value <= 200) words.litres = value;
  }
  const consumption = /\b(\d{1,2}(?:\.\d)?)\s*(?:litres?|liters?|l)\s*(?:per|a|\/|every)\s*(?:hundred|100)\b/.exec(text);
  if (consumption) {
    const value = Number(consumption[1]);
    if (value >= 2 && value <= 40) words.consumption = value;
  }

  if (/\b(?:child|youth|student|school) (?:opal|card|fare)|\bopal.*\b(?:child|youth|student)\b|\bi'?m (?:a )?(?:student|at school|under 16)\b/.test(text)) words.opalCard = 'child';
  else if (/\bconcession\b|\bsenior'?s?\b|\bpensioner\b|\bhealth ?care card\b/.test(text)) words.opalCard = 'concession';
  else if (/\badult (?:opal|card|fare)|\bopal.*\badult\b/.test(text)) words.opalCard = 'adult';

  const food = foodStatementIn(said);
  if (food) words.food = food;
  const budget = /\b(?:up to|under|less than|max(?:imum)?|budget (?:of|is)|no more than|around|about)\s*\$?\s*(\d{1,3})\s*(?:dollars?|bucks)?\s*(?:a|per|for a|each)?\s*(?:meal|head|person|lunch|dinner|food)\b|\$\s?(\d{1,3})\s*(?:a|per)\s*(?:meal|head|person)\b/.exec(text);
  if (budget) {
    const value = Number(budget[1] ?? budget[2]);
    if (value > 0 && value <= 999) words.mealBudget = value;
  }

  if (/\b(?:disabled|disability|accessible|mobility) (?:parking|permit|bays?|spaces?)\b|\bmobility parking scheme\b|\bmps permit\b/.test(text)) words.accessibleParking = !/\b(?:don't|do not|no longer|not)\b.*\b(?:disabled|disability|accessible|mobility)\b/.test(text);

  const routine: NonNullable<ProfileWords['routine']> = {};
  const days = daysIn(text);
  if (days && /\b(?:work|office|shift|job|routine|commute|go in)\b/.test(text)) routine.days = days;
  const arriveBy = arriveByIn(text);
  if (arriveBy) routine.arriveBy = arriveBy;
  const home = placeAfter(text, /\b(?:home is|i live|my home is|my house is|home's|from home in|live)\s+(?:in|at|near|around)?\s*([^.;]+)/g);
  if (home) routine.home = home;
  // "work is Parramatta", "I work in the city", or "be at Parramatta by 9": the place to be at by the time.
  const work = placeAfter(text, /\b(?:work is|i work|my work is|my office is|the office is|work's|my job is|workplace is)\s+(?:in|at|near|around|from)?\s*([^.;]+)/g) ?? placeAfter(text, /\b(?:be|get) (?:at|in|to)\s+(.+?)\s+(?:by|before|at) (?:\d|nine|eight|seven|six|ten)/g);
  if (work) routine.work = work;
  if (/\b(?:(?:take|catch|ride|use|by|on) (?:the )?(?:train|metro|bus|ferry|light rail|tram|public transport)|public transport)\b/.test(text)) routine.mode = 'public_transport';
  else if (/\b(?:drive to work|drive in|by car|take the car|i drive in|drive there)\b/.test(text)) routine.mode = 'drive';
  const ready = /\b(?:need|take|takes|give me|want|about|around|allow)\s+(?:about |around )?(\d{1,3}|[a-z-]+(?: [a-z]+)?)\s*(?:minutes?|mins?|hour|hours?)\s+(?:to get ready|to get up|to be ready|in the morning|before (?:i )?leav(?:e|ing)|getting ready|to leave)\b/.exec(text) ?? /\b(?:get(?:ting)? ready (?:takes|in|is))\s+(?:about |around )?(\d{1,3}|[a-z-]+(?: [a-z]+)?)\s*(?:minutes?|mins?|hours?)\b/.exec(text);
  if (ready) {
    const value = numberIn(ready[1]!);
    if (value !== null) {
      const minutes = /\bhours?\b/.test(ready[0]) ? value * 60 : value;
      if (minutes >= 5 && minutes <= 240) routine.readyMinutes = Math.round(minutes);
    }
  }
  if (Object.keys(routine).length) words.routine = routine;
  return words;
}

export type FindPlace = (name: string) => Promise<Place | null>;

/**
 * Turns what was understood into a change to the profile draft, finding home
 * and work on the map through the place search, and says what was set. Only
 * the place names are looked up; the rest stays on the phone.
 */
export async function applyProfileWords(words: ProfileWords, current: Settings, findPlace: FindPlace): Promise<{ patch: Partial<Settings>; set: string[]; missing: string[]; unfound: string[] }> {
  const patch: Partial<Settings> = {};
  const set: string[] = [];
  const unfound: string[] = [];
  if (words.name) {
    patch.name = words.name;
    set.push(`your name, ${words.name}`);
  }
  if (words.car) {
    patch.car = words.car;
    set.push(`your car, ${words.carColour ? `a ${words.carColour} ` : ''}${words.car}`);
  }
  if (words.carColour) patch.carColour = words.carColour;
  if (words.fuelType) {
    patch.fuelType = words.fuelType;
    set.push(`fuel, ${FUEL_TYPE_LABELS[words.fuelType]}`);
  }
  if (words.litres) {
    patch.litres = words.litres;
    set.push(`a ${words.litres} litre tank`);
  }
  if (words.consumption) {
    patch.consumption = words.consumption;
    set.push(`${words.consumption} litres per 100 kilometres`);
  }
  if (words.opalCard) {
    patch.opalCard = words.opalCard;
    set.push(`${OPAL_CARD_LABELS[words.opalCard]} Opal card`);
  }
  if (words.food) {
    const food = { ...current.food, diets: [...new Set([...current.food.diets, ...words.food.diets])], likes: [...new Set([...current.food.likes.filter((cuisine) => !words.food!.avoid.includes(cuisine)), ...words.food.likes])], avoid: [...new Set([...current.food.avoid.filter((cuisine) => !words.food!.likes.includes(cuisine)), ...words.food.avoid])], maxPriceLevel: words.food.maxPriceLevel ?? current.food.maxPriceLevel };
    patch.food = food;
    if (words.food.likes[0] && !current.favouriteCuisine) patch.favouriteCuisine = words.food.likes[0];
    const parts = [...words.food.diets.map((diet) => DIET_LABELS[diet].toLowerCase()), ...(words.food.likes.length ? [`likes ${words.food.likes.map((cuisine) => CUISINE_LABELS[cuisine]).join(', ')}`] : []), ...(words.food.avoid.length ? [`avoids ${words.food.avoid.map((cuisine) => CUISINE_LABELS[cuisine]).join(', ')}`] : [])];
    if (parts.length) set.push(`food: ${parts.join('; ')}`);
  }
  if (words.mealBudget) {
    patch.mealBudget = words.mealBudget;
    set.push(`up to $${words.mealBudget} a meal`);
  }
  if (words.accessibleParking !== undefined) {
    patch.accessibleParking = words.accessibleParking;
    set.push(words.accessibleParking ? 'accessible parking first' : 'accessible parking off');
  }
  if (words.routine) {
    const routine: Routine = { ...(current.routine ?? DEFAULT_ROUTINE) };
    const spoken = words.routine;
    if (spoken.days) {
      routine.days = spoken.days;
      set.push(`work days ${spoken.days.length === 7 ? 'every day' : spoken.days.length === 5 && spoken.days[0] === 1 && spoken.days[4] === 5 ? 'Monday to Friday' : spoken.days.map((day) => ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][day - 1]).join(', ')}`);
    }
    if (spoken.arriveBy) {
      routine.arriveBy = spoken.arriveBy;
      const [hour, minute] = spoken.arriveBy.split(':').map(Number) as [number, number];
      set.push(`at work by ${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour < 12 ? 'am' : 'pm'}`);
    }
    if (spoken.mode) {
      routine.mode = spoken.mode;
      set.push(spoken.mode === 'drive' ? 'driving to work' : 'public transport to work');
    }
    if (spoken.readyMinutes) {
      routine.readyMinutes = spoken.readyMinutes;
      set.push(`${spoken.readyMinutes} minutes to get ready`);
    }
    const [home, work] = await Promise.all([spoken.home ? findPlace(spoken.home) : null, spoken.work ? findPlace(spoken.work) : null]);
    if (spoken.home) {
      if (home) {
        routine.home = { name: home.name, location: home.location, ...(home.stopId ? { stopId: home.stopId } : {}) };
        set.push(`home at ${home.name}`);
      } else unfound.push(spoken.home);
    }
    if (spoken.work) {
      if (work) {
        routine.work = { name: work.name, location: work.location, ...(work.stopId ? { stopId: work.stopId } : {}) };
        set.push(`work at ${work.name}`);
      } else unfound.push(spoken.work);
    }
    patch.routine = routine;
  }
  const routine = patch.routine ?? current.routine;
  const missing: string[] = [];
  if (routine) {
    if (!routine.home) missing.push('where home is');
    if (!routine.work) missing.push('where work is');
  }
  return { patch, set, missing, unfound };
}

/** What MoveAU says back after a spoken set-up. */
export function profileReply(result: Awaited<ReturnType<typeof applyProfileWords>>, heardSomething: boolean): string {
  const parts: string[] = [];
  if (result.set.length) parts.push(`I've set ${result.set.join(', ')}.`);
  else if (heardSomething) parts.push("I didn't catch anything for your profile. Try, for example: my name is Sam, I drive a white Mazda 3 on 95, I'm vegetarian, I work Monday to Friday and need to be at Parramatta by 9, home is Schofields.");
  if (result.unfound.length) parts.push(`I couldn't find ${result.unfound.join(' or ')} on the map. Say the suburb or station name.`);
  if (result.missing.length && result.set.length) parts.push(`Tell me ${result.missing.join(' and ')} to finish your routine.`);
  if (result.set.length && !result.missing.length && !result.unfound.length) parts.push('Tap Save profile to keep it.');
  return parts.join(' ');
}
