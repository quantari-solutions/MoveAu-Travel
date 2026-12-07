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
import { FUEL_TYPES } from '@moveau/shared-types';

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
  fuelType: z.enum(FUEL_TYPES).nullable(),
  litres: z.number().nullable(),
  priority: z.enum(ASSISTANT_PRIORITIES).nullable(),
  parkAndRideOnly: z.boolean(),
  time: z.object({ hour: z.number().int(), minute: z.number().int(), dayOffset: z.number().int() }).nullable(),
});

/** Kept byte-for-byte stable between requests so it can be cached. */
export const SYSTEM_PROMPT = `You turn a traveller's request to MoveAU, an Australian travel app, into a structured query. The request was typed, or spoken and then transcribed by speech recognition, so expect misheard or misspelt words (for example "tall a wong" for Tallawong).

Only fill in the fields. Do not answer the request: MoveAU looks up parking, fuel prices, journeys and incidents from its own data.

intent:
- find_parking: where to park, car park spaces, Park&Ride availability.
- cheapest_fuel: fuel or petrol prices, where to fill up.
- plan_commute: the best way to get somewhere (drive, metro, train, bus or Park&Ride), how long it takes or what it costs.
- traffic: incidents, crashes, roadworks, closures, congestion.
- unknown: anything else.

place: the station, suburb or city the request is about. When it matches one of these, write the name exactly as listed: ${PLACES.map((place) => place.name).join(', ')}. For "the city" or "the CBD" in Sydney, write Martin Place. If it names somewhere not listed, write the name as said. Use null for "near me", "here", or when no place is named. For traffic "on the way" somewhere, use null.

fuelType: U91 (unleaded, regular, 91), E10, P95 (premium 95, or "premium" alone), P98, E85, DL (diesel), PDL (premium diesel), LPG (gas, autogas). Null when not said.
litres: the number of litres if said, otherwise null.
priority, for plan_commute only: fastest, cheapest, fewest_transfers, least_walking or best_park_and_ride. Null when not said.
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
  return { ...parsed, place: parsed.place?.trim() || null, litres, time };
}
