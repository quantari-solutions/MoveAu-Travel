import type { FastifyInstance } from 'fastify';
import { rideBetween, straightMetres } from '@moveau/journey-planner';
import { DEMO_NETWORK, demoFoodPlaces, demoJourneyOptions } from '@moveau/provider-adapters';
import { CUISINES, DIETS, FUEL_TYPES, OPAL_CARDS, type FoodPreferences, type FuelType, type LngLat, type OpalCard } from '@moveau/shared-types';
import { foodNearDestination, foodOnTheWay, planTrip, type CuratedOption, type FoodPick, type TripRequest } from '@moveau/trips';
import type { FoodPlace } from '@moveau/shared-types';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';
import { FOOD_PLACES_GAP, OVERPASS_ATTRIBUTION, type FoodPlaces } from '../food-places';
import { gatherLiveTrip, type LiveTripDeps } from '../live-trips';
import { findStopId } from '../tfnsw';
import { freshen } from './parking';

export const NETWORK_GAP = 'Live public transport trips need the Transport for NSW Trip Planner, which is switched off or has no key on this server.';
export const FOOD_GAP = 'Food suggestions need a places provider, which is not connected yet.';
export const NO_PREFERENCES_NOTE = 'Tell MoveAU what you like to eat in Profile and these will suit you.';

const PARK_AND_RIDE_READ_GAP = 'Park&Ride car parks could not be read just now, so this plan may be missing one.';
const PARKING_READ_GAP = 'Car parks near the destination could not be read just now.';
const FUEL_READ_GAP = 'Fuel prices could not be read just now.';
const DELAYS_READ_GAP = 'Delays and incidents could not all be read just now, so there may be some this plan does not list.';

const pointSchema = { type: 'object', additionalProperties: false, required: ['lng', 'lat'], properties: { lng: lngSchema, lat: latSchema } } as const;
/** The chosen route's shape, thinned by the app, so food on the way follows the road rather than the straight line. */
const viaSchema = { type: 'array', minItems: 2, maxItems: 80, items: pointSchema, description: 'Points along the chosen driving route, start to end (at most 80).' } as const;

const foodSchema = {
  type: 'object',
  additionalProperties: false,
  description: 'Eating preferences, used for this request only and never stored.',
  properties: {
    diets: { type: 'array', maxItems: DIETS.length, uniqueItems: true, items: { type: 'string', enum: [...DIETS] } },
    likes: { type: 'array', maxItems: CUISINES.length, uniqueItems: true, items: { type: 'string', enum: [...CUISINES] } },
    avoid: { type: 'array', maxItems: CUISINES.length, uniqueItems: true, items: { type: 'string', enum: [...CUISINES] } },
    maxPriceLevel: { type: ['integer', 'null'], minimum: 1, maximum: 4 },
  },
} as const;

/** Places to eat within reach of the way and the destination, from the places provider; null when it could not answer. */
async function placesFor(food: FoodPlaces | null, path: LngLat[], to: LngLat): Promise<FoodPlace[] | null> {
  if (!food) return null;
  const [onTheWay, atEnd] = await Promise.all([food.along(path, 500), food.near(to, 900)]);
  if (onTheWay === null && atEnd === null) return null;
  const byId = new Map<string, FoodPlace>();
  for (const place of [...(onTheWay ?? []), ...(atEnd ?? [])]) byId.set(place.id, place);
  return [...byId.values()];
}

/** How long a finished plan waits for places to eat before it goes out without them. */
export const FOOD_WAIT_MS = 2_000;

/** The answer when it comes within `ms`; null when it is late. */
async function within<T>(answer: Promise<T | null>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

const placeSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['location'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    location: { type: 'object', additionalProperties: false, required: ['lng', 'lat'], properties: { lng: lngSchema, lat: latSchema } },
    stopId: { type: 'string', minLength: 1, maxLength: 40, pattern: '^[A-Za-z0-9:_-]+$', description: "Transport for NSW's stop id when the place is a station or stop: the trip is then planned from or to that stop itself." },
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
    food: foodSchema,
    suggestFood: { type: 'boolean', default: true },
    via: viaSchema,
    opalCard: {
      type: 'string',
      enum: [...OPAL_CARDS],
      default: 'adult',
      description: 'The Opal card to price public transport fares for. Child/Youth and Concession pay the same fares. Used for this request only; never stored or logged.',
    },
  },
} as const;

export interface TripBody {
  from: { name?: string; location: LngLat; stopId?: string };
  to: { name?: string; location: LngLat; stopId?: string };
  at?: string;
  timeKind?: 'depart' | 'arrive';
  vehicle?: { fuelType?: FuelType; litres?: number; consumption?: number };
  food?: Partial<FoodPreferences>;
  suggestFood?: boolean;
  opalCard?: OpalCard;
  via?: LngLat[];
}

export interface FoodBody {
  along?: LngLat[];
  near?: LngLat;
  at?: string;
  minutes?: number;
  food?: Partial<FoodPreferences>;
}

export const preferencesOf = (food: Partial<FoodPreferences> | undefined): FoodPreferences | null =>
  food ? { diets: food.diets ?? [], likes: food.likes ?? [], avoid: food.avoid ?? [], maxPriceLevel: food.maxPriceLevel ?? null } : null;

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

export function tripRoutes(app: FastifyInstance, context: AppContext, deps: { live?: LiveTripDeps | null; food?: FoodPlaces | null } = {}): void {
  app.post<{ Body: FoodBody }>(
    '/trips/food',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['journeys'],
        summary: 'Three places to eat on the way (driving a route) and three near the destination, from OpenStreetMap, suited to the preferences sent',
        body: {
          type: 'object',
          additionalProperties: false,
          anyOf: [{ required: ['along'] }, { required: ['near'] }],
          properties: {
            along: viaSchema,
            near: { ...pointSchema, description: 'The destination, for places within a short walk of it.' },
            at: { type: 'string', format: 'date-time', description: 'When the trip starts (for which places are open). Defaults to now.' },
            minutes: { type: 'number', minimum: 1, maximum: 1440, description: 'How long the drive takes, so each place is checked for the time you pass it.' },
            food: foodSchema,
          },
        },
      },
    },
    async (request) => {
      const body = request.body;
      const now = context.now();
      const at = body.at ? Date.parse(body.at) : now;
      const preferences = preferencesOf(body.food);
      const notes: string[] = [];
      if (!deps.food || context.config.DATA_MODE !== 'live') {
        return envelope(context, { onTheWay: [] as FoodPick[], nearDestination: [] as FoodPick[], note: FOOD_GAP, attribution: null as string | null });
      }
      const path = body.along ?? [];
      const to = body.near ?? path[path.length - 1]!;
      const [alongPlaces, nearPlaces] = await Promise.all([path.length >= 2 ? deps.food.along(path, 500) : Promise.resolve([] as FoodPlace[]), body.near ? deps.food.near(body.near, 900) : Promise.resolve([] as FoodPlace[])]);
      if (alongPlaces === null && nearPlaces === null) return envelope(context, { onTheWay: [], nearDestination: [], note: FOOD_PLACES_GAP, attribution: null });
      const minutes = body.minutes ?? Math.max(5, Math.round(path.length >= 2 ? (straightMetres(path[0]!, to) / 1000) * 1.5 : 10));
      const onTheWay = path.length >= 2 && alongPlaces ? foodOnTheWay(path[0]!, to, alongPlaces, preferences, at, minutes, path) : [];
      const nearDestination = body.near && nearPlaces ? foodNearDestination(body.near, nearPlaces, preferences, at + minutes * 60_000) : [];
      if (!preferences) notes.push(NO_PREFERENCES_NOTE);
      if (alongPlaces === null || nearPlaces === null) notes.push(FOOD_PLACES_GAP);
      if (path.length >= 2 && !onTheWay.length) notes.push('Nothing suitable is open on the way.');
      if (body.near && !nearDestination.length) notes.push('Nothing suitable is open near the destination.');
      return envelope(context, { onTheWay, nearDestination, note: notes.join(' ') || null, attribution: OVERPASS_ATTRIBUTION });
    },
  );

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
      const food = preferencesOf(body.food);
      const pad = 0.03;
      const bbox = {
        west: Math.min(from.lng, to.lng) - pad,
        south: Math.min(from.lat, to.lat) - pad,
        east: Math.max(from.lng, to.lng) + pad,
        north: Math.max(from.lat, to.lat) + pad,
      };
      const middle = { lng: (from.lng + to.lng) / 2, lat: (from.lat + to.lat) / 2 };
      const demo = context.config.DATA_MODE !== 'live';
      const path = body.via ?? [from, to];
      // Places to eat are looked up alongside the plan, never ahead of it: a busy food source must not hold it up.
      const foodLookup = demo || body.suggestFood === false ? Promise.resolve(null) : placesFor(deps.food ?? null, path, to).catch(() => null);
      // A read that fails leaves its part of the plan out, and the plan says so.
      const gaps = new Set<string>();
      const optional = async <T>(part: string, gap: string, read: () => Promise<T>): Promise<T | null> => {
        try {
          return await read();
        } catch (error) {
          // The part and the kind of error only: no places in the log.
          request.log.warn({ event: 'trip-read', part, ok: false, failure: error instanceof Error ? error.name : 'error' });
          gaps.add(gap);
          return null;
        }
      };
      // A station picked without its stop id (an OpenStreetMap result, or a remembered trip) gets it looked up, so station to station still means the stop itself.
      const stopIdOf = async (end: { name?: string; stopId?: string }, location: LngLat): Promise<string | null> => {
        if (!deps.live || demo) return null;
        if (end.stopId) return end.stopId;
        if (!deps.live.tfnsw || !end.name || !/\b(station|wharf|interchange)\b/i.test(end.name)) return null;
        return findStopId(deps.live.tfnsw, end.name, location);
      };
      const [parkAndRideRead, destinationParkingRead, fuelRead, alerts, incidents, segments, curated, fromStopId, toStopId] = await Promise.all([
        optional('park-and-ride', PARK_AND_RIDE_READ_GAP, () => context.store.nearbyParking({ center: from, radiusMetres: 15_000, limit: 30, categories: ['park_and_ride'] })),
        optional('destination-parking', PARKING_READ_GAP, () => context.store.nearbyParking({ center: to, radiusMetres: 1_500, limit: 20 })),
        optional('fuel', FUEL_READ_GAP, () => context.store.nearbyFuel({ center: middle, radiusMetres: Math.min(60_000, direct / 2 + 6_000), limit: 100, fuelType: vehicle.fuelType })),
        optional('alerts', DELAYS_READ_GAP, () => context.store.alerts()),
        optional('incidents', DELAYS_READ_GAP, () => context.store.incidents({ bbox })),
        optional('segments', DELAYS_READ_GAP, () => context.store.segments({ bbox })),
        optional('demo-commute', PARK_AND_RIDE_READ_GAP, () => curatedCommute(context, from, to, now)),
        stopIdOf(body.from, from),
        stopIdOf(body.to, to),
      ]);
      const parkAndRide = parkAndRideRead ?? [];
      const fresh = <T extends { occupancy: Parameters<typeof freshen>[0] }>(records: T[]) => records.map((record) => ({ ...record, occupancy: freshen(record.occupancy, now) }));
      const timeKind = body.timeKind ?? 'depart';
      // Live public transport, Park&Ride and road routes, when the server has them. Sample-data mode keeps its own network.
      const gathered = deps.live && !demo
        ? await gatherLiveTrip(
            { ...deps.live, log: (event) => request.log.info(event) },
            { from: { ...from, stopId: fromStopId }, to: { ...to, stopId: toStopId }, fromName: body.from.name, toName: body.to.name, at, timeKind, now, parkAndRide: parkAndRideRead && fresh(parkAndRideRead).filter((record) => !record.facility.source.synthetic) },
          )
        : null;
      const places = await within(foodLookup, FOOD_WAIT_MS);
      // Station to station: the traveller named both stops, so the answer is the services between them and nothing else.
      const stationToStation = !!fromStopId && !!toStopId && !demo;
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
      const planned = planTrip(tripRequest, {
        now,
        live: gathered?.live ?? null,
        roads: gathered?.roads ?? {},
        network: demo ? DEMO_NETWORK : null,
        networkGap: NETWORK_GAP,
        parkAndRide: fresh(parkAndRide),
        destinationParking: fresh(destinationParkingRead ?? []),
        fuel: fuelRead ?? [],
        alerts: alerts ?? [],
        incidents: incidents ?? [],
        segments: segments ?? [],
        food: demo ? demoFoodPlaces(now) : places,
        foodGap: deps.food ? FOOD_PLACES_GAP : FOOD_GAP,
        curated: curated ?? [],
        ...(body.via ? { path: body.via } : {}),
      });
      // What could not be read is said to be unread, not said to be missing.
      const briefing = {
        ...planned,
        ...(destinationParkingRead ? {} : { parking: { ...planned.parking, note: PARKING_READ_GAP } }),
        ...(fuelRead || !planned.fuel ? {} : { fuel: { ...planned.fuel, note: FUEL_READ_GAP } }),
        notices: [...planned.notices, ...gaps],
      };
      // Station to station: only the services between the two stops; no Park&Ride, walk or cycle around them.
      const answer = stationToStation ? { ...briefing, modes: briefing.modes.filter((mode) => mode.kind === 'public_transport') } : briefing;
      return envelope(context, places ? { ...answer, notices: [...answer.notices, OVERPASS_ATTRIBUTION] } : answer);
    },
  );
}
