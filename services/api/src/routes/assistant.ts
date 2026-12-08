import type { FastifyInstance } from 'fastify';
import { parseRequest, runAssistant, type ApiCaller, type AssistantQuery } from '@moveau/assistant';
import { budgetStatus, decidePaidRequest } from '@moveau/cost-engine';
import { aiAssistantStatus, AI_ASSISTANT_DESCRIPTOR } from '@moveau/provider-adapters';
import { FUEL_TYPES, type FoodPreferences, type FuelType, type LngLat, type OpalCard } from '@moveau/shared-types';
import type { Understander } from '../assistant-claude';
import { modelSku } from '../assistant-models';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';
import { monthStart, monthToDate } from '../spend';
import { tripBodySchema } from './trips';

export interface AssistantRouteOptions {
  /** Reads other MoveAU endpoints, as the app does. */
  call: ApiCaller;
  /** Claude, when configured. Without it the built-in parser answers. */
  understander?: Understander | null;
}

const utcDate = (now: number) => new Date(now).toISOString().slice(0, 10);
export const ASSISTANT_REQUEST_SKU = 'anthropic-assistant-request';

/**
 * Whether this request may go to Claude: switched on, paid APIs approved, a
 * known price, the paid-API budget not paused, and under the monthly request
 * cap. Claude bills in US dollars and MoveAU does not guess an exchange rate,
 * so its own spend is bounded by the request cap rather than the AUD budget.
 */
export async function claudeGate(context: AppContext, understander: Understander | null | undefined): Promise<{ allowed: boolean; reason: string }> {
  const { config } = context;
  const status = aiAssistantStatus(config);
  if (status.status !== 'CONNECTED') return { allowed: false, reason: status.reason };
  if (!understander) return { allowed: false, reason: 'Claude is not set up on this server.' };
  if (!modelSku(config.AI_ASSISTANT_MODEL)) return { allowed: false, reason: `No price for ${config.AI_ASSISTANT_MODEL} is in the pricing register, so it is not used.` };
  // Ask MoveAU is not essential: it pauses above 90% of the paid-API budget, as other non-essential paid calls do.
  const { spentAud } = await monthToDate(context);
  const decision = decidePaidRequest(budgetStatus(config.MONTHLY_API_BUDGET_AUD, spentAud), { essential: false, hasCache: false });
  if (!decision.allowed) return { allowed: false, reason: decision.reason };
  const used = (await context.store.usageSince(monthStart(context.now())))
    .filter((row) => row.sku === ASSISTANT_REQUEST_SKU)
    .reduce((sum, row) => sum + row.requests, 0);
  if (used >= config.AI_ASSISTANT_MONTHLY_REQUEST_LIMIT) return { allowed: false, reason: 'This month’s Claude request cap is reached.' };
  return { allowed: true, reason: 'Within the monthly cap.' };
}

interface Body {
  text: string;
  near?: LngLat;
  defaults?: { fuelType?: FuelType; litres?: number; consumption?: number };
  food?: Partial<FoodPreferences>;
  suggestFood?: boolean;
  opalCard?: OpalCard;
}

export function assistantRoutes(app: FastifyInstance, context: AppContext, options: AssistantRouteOptions): void {
  app.post<{ Body: Body }>(
    '/assistant/query',
    {
      schema: {
        tags: ['assistant'],
        summary: 'Ask MoveAU: understands a typed or spoken request and answers with the best option from MoveAU data',
        description:
          'The answer is built from the same endpoints the app uses. Claude, when switched on, only turns the words into a structured query; it never sees `near` and never writes the answer.',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['text'],
          properties: {
            text: { type: 'string', minLength: 1, maxLength: 300 },
            near: { type: 'object', additionalProperties: false, required: ['lng', 'lat'], properties: { lng: lngSchema, lat: latSchema }, description: 'Only when the traveller chose to share their location.' },
            defaults: {
              type: 'object',
              additionalProperties: false,
              properties: {
                fuelType: { type: 'string', enum: [...FUEL_TYPES] },
                litres: { type: 'number', exclusiveMinimum: 0, maximum: 200 },
                consumption: { type: 'number', minimum: 2, maximum: 40 },
              },
            },
            food: { ...tripBodySchema.properties.food, description: 'The traveller’s saved eating preferences, for food suggestions on trips. Never sent to Claude and never stored.' },
            suggestFood: { type: 'boolean' },
            opalCard: { ...tripBodySchema.properties.opalCard, description: 'The traveller’s Opal card, for fares on trips. Never sent to Claude and never stored.' },
          },
        },
      },
      // Each question can cost money when Claude is on, so it has a tighter limit than the rest of the API.
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (request) => {
      const text = request.body.text.replace(/\s+/g, ' ').trim();
      if (!text) throw new ApiError(400, 'BAD_REQUEST', 'Ask a question, for example "parking at Tallawong".');
      const now = context.now();
      const notices: string[] = [];
      let query: AssistantQuery | null = null;
      let engine: 'rules' | 'claude' = 'rules';

      const gate = await claudeGate(context, options.understander);
      if (gate.allowed && options.understander) {
        const sku = modelSku(context.config.AI_ASSISTANT_MODEL)!;
        const record = async (ok: boolean, inputTokens: number, outputTokens: number) => {
          await context.store.recordUsage(AI_ASSISTANT_DESCRIPTOR.id, ASSISTANT_REQUEST_SKU, utcDate(now), ok);
          if (inputTokens) await context.store.recordUsage(AI_ASSISTANT_DESCRIPTOR.id, `${sku}-input`, utcDate(now), true, inputTokens);
          if (outputTokens) await context.store.recordUsage(AI_ASSISTANT_DESCRIPTOR.id, `${sku}-output`, utcDate(now), true, outputTokens);
        };
        try {
          const understood = await options.understander(text);
          await record(true, understood.inputTokens, understood.outputTokens);
          query = understood.query;
          engine = 'claude';
        } catch (error) {
          const spent = error as { inputTokens?: number; outputTokens?: number };
          await record(false, spent.inputTokens ?? 0, spent.outputTokens ?? 0);
          // The request text is never logged; only the kind of failure.
          request.log.warn({ err: { name: (error as Error).name, message: (error as Error).message } }, 'Claude understanding failed; using the built-in parser');
          notices.push('AI understanding was unavailable, so the built-in parser answered.');
        }
      }
      query ??= parseRequest(text);

      const defaults = request.body.defaults ?? {};
      const answer = await runAssistant({
        text,
        query,
        engine,
        call: options.call,
        now,
        dataMode: context.config.DATA_MODE,
        near: request.body.near ?? null,
        defaults: { fuelType: defaults.fuelType ?? 'U91', litres: defaults.litres ?? 50, consumption: defaults.consumption ?? 8 },
        food: request.body.food ? { diets: request.body.food.diets ?? [], likes: request.body.food.likes ?? [], avoid: request.body.food.avoid ?? [], maxPriceLevel: request.body.food.maxPriceLevel ?? null } : null,
        suggestFood: request.body.suggestFood ?? true,
        opalCard: request.body.opalCard ?? 'adult',
        notices,
      });
      return envelope(context, answer);
    },
  );
}
