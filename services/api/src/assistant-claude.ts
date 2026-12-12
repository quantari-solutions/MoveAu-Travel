/**
 * Optional Claude step for Ask MoveAU. Claude turns the words of a request
 * into the same structured query the built-in parser produces. It sees only
 * the words: no location, no account, no data. MoveAU then answers from its
 * own data, so Claude never writes a price, a count or a time.
 *
 * Server-side only. The key never reaches the browser.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { ASSISTANT_INTENTS, ASSISTANT_PRIORITIES, PLACES, type AssistantQuery } from '@moveau/assistant';
import type { AppConfig } from '@moveau/configuration';
import { CUISINES, DIETS, FUEL_TYPES, type PriceLevel } from '@moveau/shared-types';

export interface Understanding {
  query: AssistantQuery;
  /** The model that answered (a server-side fallback can differ from the one asked for). */
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** Turns request text into a structured query. Throws when it cannot. */
export type Understander = (text: string) => Promise<Understanding>;

export const UnderstandingSchema = z.object({
  intent: z.enum(ASSISTANT_INTENTS),
  place: z.string().nullable(),
  origin: z.string().nullable(),
  via: z.object({ place: z.string(), minutes: z.number().int() }).nullable(),
  stops: z.array(z.string()),
  timeKind: z.enum(['depart', 'arrive']).nullable(),
  food: z
    .object({
      diets: z.array(z.enum(DIETS)),
      likes: z.array(z.enum(CUISINES)),
      avoid: z.array(z.enum(CUISINES)),
      maxPriceLevel: z.number().int().nullable(),
    })
    .nullable(),
  fuelType: z.enum(FUEL_TYPES).nullable(),
  litres: z.number().nullable(),
  priority: z.enum(ASSISTANT_PRIORITIES).nullable(),
  parkAndRideOnly: z.boolean(),
  time: z.object({ hour: z.number().int(), minute: z.number().int(), dayOffset: z.number().int() }).nullable(),
});

/** The fixed instructions, the same for every request. */
export const SYSTEM_PROMPT = `You turn a traveller's request to MoveAU, an Australian travel app, into a structured query. The request was typed, or spoken and then transcribed by speech recognition, so expect misheard or misspelt words (for example "tall a wong" for Tallawong).

Only fill in the fields. Do not answer the request: MoveAU looks up parking, fuel prices, journeys and incidents from its own data.

intent:
- find_parking: where to park, car park spaces, Park&Ride availability.
- cheapest_fuel: fuel or petrol prices, where to fill up.
- plan_trip: getting from one place to another: the best way (drive, metro, train, bus, Park&Ride, walk or cycle), how long it takes, what it costs, delays on the way.
- traffic: incidents, crashes, roadworks, closures, congestion.
- set_food_preferences: the traveller says what they eat or like to eat, and asks for nothing else.
- unknown: anything else.

place: the station, suburb or city the request is about; for plan_trip, the destination. When it matches one of these, write the name exactly as listed: ${PLACES.map((place) => place.name).join(', ')}. For "the city" or "the CBD" in Sydney, write Martin Place. If it names somewhere not listed, write the name as said. Use null for "near me", "here", or when no place is named. For traffic "on the way" somewhere, use null.

origin: for plan_trip, where the trip starts, written the same way as place. Null when not said ("from here" or "from home" is null).
via: for plan_trip, a place to stop at on the way, written the same way as place, with minutes the break there (0 for "via" with no break): "a 10 minute break at Seven Hills" is {"place": "Seven Hills", "minutes": 10}. Null when no stop is named.
stops: for plan_trip, the places to go on to after the destination, in order, when the request names more than one destination: "to Chatkazz in Harris Park, then from there to Parramatta, and after that Penrith" has place "Chatkazz in Harris Park" and stops ["Parramatta", "Penrith"]. A restaurant, shop or business is written with its name and suburb as said ("Koala Living Castle Hill"); MoveAU looks it up. An empty list otherwise.
timeKind: for plan_trip with a time, "arrive" for arriving by then and "depart" for leaving then. "When do I need to leave to reach X at 10" is arrive. Null without a time.
food: eating preferences said in the request, or null. diets lists only requirements they state (vegetarian, vegan, halal, kosher, gluten_free). likes and avoid list cuisines: ${CUISINES.join(', ')}. maxPriceLevel is 1 to 4 when they mention a budget (cheap eats is 2), otherwise null. Never guess preferences that were not said.

fuelType: U91 (unleaded, regular, 91), E10, P95 (premium 95, or "premium" alone), P98, E85, DL (diesel), PDL (premium diesel), LPG (gas, autogas). Null when not said.
litres: the number of litres if said, otherwise null.
priority, for plan_trip only: fastest, cheapest, fewest_transfers, least_walking or best_park_and_ride. Null when not said.
parkAndRideOnly: true only when they ask for Park&Ride or commuter car parks.
time: the clock time they want to park or arrive, as a 24-hour hour and minute, with dayOffset 0 for today and 1 for tomorrow. Without am or pm, read 1 to 6 as afternoon and 7 to 11 as morning. Null when no time is said.`;

/** Models whose refusals can be rescued by a server-side fallback (Claude Haiku 5.5 has none). */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1']);

export function createClaudeUnderstander(config: AppConfig): Understander | null {
  if (!config.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY, timeout: 15_000, maxRetries: 1 });
  const model = config.AI_ASSISTANT_MODEL;
  return async (text) => {
    const response = await client.beta.messages.parse({
      model,
      // Room for brief thinking plus a short JSON object; the cap also bounds the cost of one request.
      max_tokens: 2048,
      output_config: { effort: 'low', format: betaZodOutputFormat(UnderstandingSchema) },
      ...(FALLBACK_MODELS.has(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: text }],
    });
    const usage = response.usage;
    const inputTokens = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    const base = { model: response.model, inputTokens, outputTokens: usage.output_tokens ?? 0 };
    if (response.stop_reason === 'refusal') throw Object.assign(new Error('Claude declined the request.'), base);
    if (response.stop_reason === 'max_tokens') throw Object.assign(new Error('Claude ran out of room before finishing.'), base);
    const parsed = response.parsed_output;
    if (!parsed) throw Object.assign(new Error('Claude returned no structured query.'), base);
    return { ...base, query: cleanQuery(parsed) };
  };
}

/** Drops values the schema allows but MoveAU cannot use: impossible times, silly litres, blank places. */
export function cleanQuery(parsed: z.infer<typeof UnderstandingSchema>): AssistantQuery {
  const t = parsed.time;
  const time = t && t.hour >= 0 && t.hour <= 23 && t.minute >= 0 && t.minute <= 59 && t.dayOffset >= 0 && t.dayOffset <= 7 ? t : null;
  const litres = parsed.litres !== null && parsed.litres > 0 && parsed.litres <= 200 ? parsed.litres : null;
  const food = parsed.food && (parsed.food.diets.length || parsed.food.likes.length || parsed.food.avoid.length || parsed.food.maxPriceLevel !== null)
    ? { ...parsed.food, maxPriceLevel: parsed.food.maxPriceLevel !== null && parsed.food.maxPriceLevel >= 1 && parsed.food.maxPriceLevel <= 4 ? (parsed.food.maxPriceLevel as PriceLevel) : null }
    : null;
  const trip = parsed.intent === 'plan_trip';
  const via = trip && parsed.via && parsed.via.place.trim() && parsed.via.minutes >= 0 && parsed.via.minutes <= 600 ? { place: parsed.via.place.trim(), minutes: parsed.via.minutes } : null;
  const stops = trip ? parsed.stops.map((stop) => stop.trim()).filter((stop) => stop.length >= 2 && stop.length <= 80).slice(0, 6) : [];
  return { ...parsed, place: parsed.place?.trim() || null, origin: trip ? parsed.origin?.trim() || null : null, via, stops, timeKind: trip && time ? parsed.timeKind : null, food, litres, time };
}
