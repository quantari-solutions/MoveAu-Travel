import type { FastifyInstance } from 'fastify';
import { rideBetween, straightMetres } from '@moveau/journey-planner';
import { DEMO_NETWORK, demoFoodPlaces, demoJourneyOptions } from '@moveau/provider-adapters';
import { CUISINES, DIETS, FUEL_TYPES, OPAL_CARDS, type FoodPreferences, type FuelType, type LngLat, type OpalCard } from '@moveau/shared-types';
import { planTrip, type CuratedOption, type TripRequest } from '@moveau/trips';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';
import { gatherLiveTrip, type LiveTripDeps } from '../live-trips';
import { freshen } from './parking';

export const NETWORK_GAP = 'Live public transport trips need the Transport for NSW Trip Planner, which is switched off or has no key on this server.';
export const FOOD_GAP = 'Food suggestions need a places provider, which is not connected yet.';

const placeSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['location'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    location: { type: 'object', additionalProperties: false, required: ['lng', 'lat'], properties: { lng: lngSchema, lat: latSchema } },
  },
} as const;

export const tripBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['from', 'to'],
  properties: {
    from: placeSchema,
    to: placeSchema,
    at: { type: 'string', format: 'date-time', description: 'When to leave, or when to arrive by. Defaults to now.' },
    timeKind: { type: 'string', enum: ['depart', 'arrive'], default: 'depart' },
    vehicle: {
      type: 'object',
      additionalProperties: false,
      properties: {
        fuelType: { type: 'string', enum: [...FUEL_TYPES] },
        litres: { type: 'number', minimum: 1, maximum: 200 },
        consumption: { type: 'number', minimum: 2, maximum: 30 },
      },
    },
    food: {
      type: 'object',
      additionalProperties: false,
      description: 'Eating preferences, used for this request only and never stored.',
      properties: {
        diets: { type: 'array', maxItems: DIETS.length, uniqueItems: true, items: { type: 'string', enum: [...DIETS] } },
        likes: { type: 'array', maxItems: CUISINES.length, uniqueItems: true, items: { type: 'string', enum: [...CUISINES] } },
        avoid: { type: 'array', maxItems: CUISINES.length, uniqueItems: true, items: { type: 'string', enum: [...CUISINES] } },
        maxPriceLevel: { type: ['integer', 'null'], minimum: 1, maximum: 4 },
      },
    },
    suggestFood: { type: 'boolean', default: true },
    opalCard: {
      type: 'string',
      enum: [...OPAL_CARDS],
      default: 'adult',
      description: 'The Opal card to price public transport fares for. Child/Youth and Concession pay the same fares. Used for this request only; never stored or logged.',
    },
  },
} as const;

export interface TripBody {
  from: { name?: string; location: LngLat };
  to: { name?: string; location: LngLat };
  at?: string;
  timeKind?: 'depart' | 'arrive';
  vehicle?: { fuelType?: FuelType; litres?: number; consumption?: number };
  food?: Partial<FoodPreferences>;
  suggestFood?: boolean;
  opalCard?: OpalCard;
}

const ROUSE_HILL = { lng: 150.9244, lat: -33.6913 };
const MARTIN_PLACE = { lng: 151.2108, lat: -33.8679 };

/** The demo commute (Rouse Hill to Martin Place) keeps its curated options, so every screen agrees. */
async function curatedCommute(context: AppContext, from: LngLat, to: LngLat, now: number): Promise<CuratedOption[]> {
  if (context.config.DATA_MODE === 'live') return [];
  if (straightMetres(from, ROUSE_HILL) > 1500 || straightMetres(to, MARTIN_PLACE) > 700) return [];
  const tallawong = await context.store.parkingFacility('demo-carpark:27');
  const occupancy = freshen(tallawong?.occupancy ?? null, now);
  const available = occupancy && (occupancy.state === 'CONFIRMED_AVAILABLE' || occupancy.state === 'CONFIRMED_OCCUPIED') ? occupancy.available : null;
  const options = demoJourneyOptions(now, available);
  const byId = (id: string) => options.find((option) => option.id === id)!;
  const ride = (fromId: string) => rideBetween(DEMO_NETWORK, 'M1', fromId, '200070');
  return [
    { kind: 'drive', option: byId('A'), rides: [] },
    {
      kind: 'park_and_ride', option: byId('B'), rides: [ride('2155384')!],
      parkAndRide: { facilityId: 'demo-carpark:27', name: tallawong?.facility.name ?? 'Park&Ride – Tallawong P2', availableSpaces: available, state: available === null ? 'UNKNOWN' : 'ESTIMATED' },
    },
    { kind: 'public_transport', option: byId('D'), rides: [ride('2153477')!] },
  ];
}

export function tripRoutes(app: FastifyInstance, context: AppContext, deps: { live?: LiveTripDeps | null } = {}): void {
  app.post<{ Body: TripBody }>(
    '/trips/plan',
    {
      // Each plan asks Transport for NSW and the router several times.
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['journeys'],
        summary: 'A trip briefing: every way to travel with its time and cost, delays on the way, fuel on the way, food, and parking at the destination',
        body: tripBodySchema,
      },
    },
    async (request) => {
      const body = request.body;
      const now = context.now();
      const at = body.at ? Date.parse(body.at) : now;
      if (Math.abs(at - now) > 14 * 86_400_000) throw new ApiError(400, 'BAD_INPUT', 'Plan trips within two weeks of today.');
      const from = body.from.location;
      const to = body.to.location;
      const direct = straightMetres(from, to);
      if (direct < 50) throw new ApiError(400, 'BAD_INPUT', 'The start and the destination are the same place.');
      if (direct > 2_000_000) throw new ApiError(400, 'BAD_INPUT', 'MoveAU plans trips of up to 2,000 km.');
      const vehicle = { fuelType: body.vehicle?.fuelType ?? 'U91', litres: body.vehicle?.litres ?? 50, consumption: body.vehicle?.consumption ?? 8 };
      const food: FoodPreferences | null = body.food
        ? { diets: body.food.diets ?? [], likes: body.food.likes ?? [], avoid: body.food.avoid ?? [], maxPriceLevel: body.food.maxPriceLevel ?? null }
        : null;
      const pad = 0.03;
      const bbox = {
        west: Math.min(from.lng, to.lng) - pad,
        south: Math.min(from.lat, to.lat) - pad,
        east: Math.max(from.lng, to.lng) + pad,
        north: Math.max(from.lat, to.lat) + pad,
      };
      const middle = { lng: (from.lng + to.lng) / 2, lat: (from.lat + to.lat) / 2 };
      const demo = context.config.DATA_MODE !== 'live';
      const [parkAndRide, destinationParking, fuel, alerts, incidents, segments, curated] = await Promise.all([
        context.store.nearbyParking({ center: from, radiusMetres: 15_000, limit: 30, categories: ['park_and_ride'] }),
        context.store.nearbyParking({ center: to, radiusMetres: 1_500, limit: 20 }),
        context.store.nearbyFuel({ center: middle, radiusMetres: Math.min(60_000, direct / 2 + 6_000), limit: 100, fuelType: vehicle.fuelType }),
        context.store.alerts(),
        context.store.incidents({ bbox }),
        context.store.segments({ bbox }),
        curatedCommute(context, from, to, now),
      ]);
      const fresh = <T extends { occupancy: Parameters<typeof freshen>[0] }>(records: T[]) => records.map((record) => ({ ...record, occupancy: freshen(record.occupancy, now) }));
      const timeKind = body.timeKind ?? 'depart';
      // Live public transport, Park&Ride and road routes, when the server has them. Sample-data mode keeps its own network.
      const gathered = deps.live && !demo
        ? await gatherLiveTrip({ ...deps.live, log: (event) => request.log.info(event) }, { from, to, at, timeKind, parkAndRide: fresh(parkAndRide).filter((record) => !record.facility.source.synthetic) })
        : null;
      const tripRequest: TripRequest = {
        from: { name: body.from.name ?? 'Your start', location: from },
        to: { name: body.to.name ?? 'Your destination', location: to },
        at,
        timeKind,
        vehicle,
        food,
        suggestFood: body.suggestFood ?? true,
        opalCard: body.opalCard ?? 'adult',
      };
      const briefing = planTrip(tripRequest, {
        now,
        live: gathered?.live ?? null,
        roads: gathered?.roads ?? {},
        network: demo ? DEMO_NETWORK : null,
        networkGap: NETWORK_GAP,
        parkAndRide: fresh(parkAndRide),
        destinationParking: fresh(destinationParking),
        fuel,
        alerts,
        incidents,
        segments,
        food: demo ? demoFoodPlaces(now) : null,
        foodGap: FOOD_GAP,
        curated,
      });
      return envelope(context, briefing);
    },
  );
}
