import type { FastifyInstance } from 'fastify';
import { buildBreakdown, commuteCosts, type CommuteCalendar } from '@moveau/cost-engine';
import { compareJourneys, type ComparePreferences, type EvaluatedJourney, type JourneyLabel, type JourneyOptionInput } from '@moveau/journey-planner';
import { demoJourneyOptions } from '@moveau/provider-adapters';
import { COST_ITEM_KINDS, DATA_STATES, LEG_MODES, PRICE_CERTAINTIES, type CostItem } from '@moveau/shared-types';
import { ApiError, envelope, type AppContext } from '../http';
import { freshen } from './parking';

const LABELS: JourneyLabel[] = ['fastest', 'cheapest', 'fewest_transfers', 'least_walking', 'most_reliable', 'best_park_and_ride'];

const costItemSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'label', 'amountCents', 'certainty', 'optional', 'explanation'],
  properties: {
    kind: { type: 'string', enum: [...COST_ITEM_KINDS] },
    label: { type: 'string', minLength: 1, maxLength: 80 },
    amountCents: { type: ['integer', 'null'], minimum: 0, maximum: 10_000_000 },
    minCents: { type: 'integer', minimum: 0, maximum: 10_000_000, description: 'The least it could be, when the price is a range.' },
    certainty: { type: 'string', enum: [...PRICE_CERTAINTIES] },
    optional: { type: 'boolean' },
    explanation: { type: 'string', maxLength: 300 },
  },
} as const;

const calendarSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { daysPerWeek: { type: 'integer', minimum: 1, maximum: 7 }, daysPerYear: { type: 'integer', minimum: 1, maximum: 366 } },
} as const;

const optionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title', 'kind', 'legs', 'costItems', 'departAt', 'reliability', 'parking', 'disruptions'],
  properties: {
    id: { type: 'string', maxLength: 40 },
    title: { type: 'string', maxLength: 120 },
    kind: { type: 'string', enum: ['drive', 'public_transport', 'drive_park_ride', 'walk', 'cycle', 'bus_and_train', 'mixed'] },
    legs: {
      type: 'array', minItems: 1, maxItems: 20,
      items: {
        type: 'object', additionalProperties: false, required: ['mode', 'label', 'durationMinutes', 'distanceKm', 'state'],
        properties: {
          mode: { type: 'string', enum: [...LEG_MODES] }, label: { type: 'string', maxLength: 120 },
          durationMinutes: { type: 'number', minimum: 0, maximum: 1440 }, distanceKm: { type: ['number', 'null'], minimum: 0, maximum: 2000 },
          state: { type: 'string', enum: [...DATA_STATES] },
        },
      },
    },
    costItems: { type: 'array', maxItems: 30, items: costItemSchema },
    departAt: { type: 'integer', minimum: 0 },
    reliability: { type: ['number', 'null'], minimum: 0, maximum: 1 },
    parking: {
      type: ['object', 'null'], additionalProperties: false, required: ['facilityId', 'availableSpaces', 'state'],
      properties: { facilityId: { type: 'string', maxLength: 120 }, availableSpaces: { type: ['integer', 'null'], minimum: 0 }, state: { type: 'string', enum: [...DATA_STATES] } },
    },
    disruptions: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 200 } },
  },
} as const;

/** Parking is paid once a day, so the return trip excludes it. */
function withCommute(journey: EvaluatedJourney, calendar: CommuteCalendar = {}) {
  const inbound = buildBreakdown(journey.costItems.filter((item) => item.kind !== 'parking'));
  const commute = commuteCosts(journey.cost, inbound, calendar);
  return { ...journey, commute: { ...commute, basis: `${commute.basis} The return trip excludes parking, which is charged once a day.` } };
}

function compareOrThrow(options: JourneyOptionInput[], preferences: ComparePreferences) {
  try {
    return compareJourneys(options, preferences);
  } catch (error) {
    throw new ApiError(400, 'BAD_INPUT', (error as Error).message);
  }
}

export function journeyRoutes(app: FastifyInstance, context: AppContext): void {
  app.get<{ Querystring: { arriveBy?: string; sortBy?: JourneyLabel } }>(
    '/journeys/demo-commute',
    {
      schema: {
        tags: ['journeys'],
        summary: 'The four-way Rouse Hill to Martin Place comparison, built from demo data and the live Tallawong car park state',
        querystring: { type: 'object', properties: { arriveBy: { type: 'string', format: 'date-time' }, sortBy: { type: 'string', enum: LABELS } } },
      },
    },
    async (request) => {
      if (context.config.DATA_MODE === 'live') throw new ApiError(404, 'NOT_AVAILABLE', 'The demo commute is only available in demo or mixed mode.');
      const now = context.now();
      const tallawong = await context.store.parkingFacility('demo-carpark:27');
      const occupancy = freshen(tallawong?.occupancy ?? null, now);
      const available = occupancy && (occupancy.state === 'CONFIRMED_AVAILABLE' || occupancy.state === 'CONFIRMED_OCCUPIED') ? occupancy.available : null;
      const comparison = compareOrThrow(demoJourneyOptions(now, available), {
        arriveBy: request.query.arriveBy ? Date.parse(request.query.arriveBy) : undefined,
        sortBy: request.query.sortBy,
      });
      return envelope(context, { ...comparison, journeys: comparison.journeys.map((journey) => withCommute(journey)), synthetic: true });
    },
  );

  app.post<{ Body: { options: JourneyOptionInput[]; preferences?: ComparePreferences; calendar?: CommuteCalendar } }>(
    '/journeys/compare',
    {
      schema: {
        tags: ['journeys'],
        summary: 'Rank journey options you supply. Labels are only awarded with evidence (e.g. no "most reliable" without history).',
        body: {
          type: 'object', additionalProperties: false, required: ['options'],
          properties: {
            options: { type: 'array', minItems: 1, maxItems: 10, items: optionSchema },
            preferences: {
              type: 'object', additionalProperties: false,
              properties: { arriveBy: { type: 'integer' }, maxWalkingMinutes: { type: 'number', minimum: 0 }, requireAccessible: { type: 'boolean' }, sortBy: { type: 'string', enum: LABELS } },
            },
            calendar: calendarSchema,
          },
        },
      },
    },
    async (request) => {
      const comparison = compareOrThrow(request.body.options, request.body.preferences ?? {});
      return envelope(context, { ...comparison, journeys: comparison.journeys.map((journey) => withCommute(journey, request.body.calendar)) });
    },
  );

  app.post<{ Body: { items: CostItem[]; returnItems?: CostItem[]; calendar?: CommuteCalendar } }>(
    '/journeys/cost',
    {
      schema: {
        tags: ['journeys'],
        summary: 'Cost breakdown and commute totals. Any unknown required item makes the total unknown.',
        body: {
          type: 'object', additionalProperties: false, required: ['items'],
          properties: { items: { type: 'array', maxItems: 30, items: costItemSchema }, returnItems: { type: 'array', maxItems: 30, items: costItemSchema }, calendar: calendarSchema },
        },
      },
    },
    async (request) => {
      try {
        const outbound = buildBreakdown(request.body.items);
        const inbound = buildBreakdown(request.body.returnItems ?? request.body.items);
        return envelope(context, { outbound, inbound, commute: commuteCosts(outbound, inbound, request.body.calendar) });
      } catch (error) {
        throw new ApiError(400, 'BAD_INPUT', (error as Error).message);
      }
    },
  );
}
