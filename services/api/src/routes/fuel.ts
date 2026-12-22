import type { FastifyInstance } from 'fastify';
import type { FuelRecord } from '@moveau/database';
import { calculateFuelSavings, classifyFuelPrice, effectivePrice, estimatedDetourKm, rankStations, type SavingsInput } from '@moveau/fuel';
import { FUEL_TYPES, FUEL_TYPE_LABELS, type FuelPrice, type FuelType } from '@moveau/shared-types';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';

function priceView(price: FuelPrice | null, now: number) {
  if (!price) return null;
  const aged = classifyFuelPrice(price.reportedAt ? Date.parse(price.reportedAt) : null, now);
  return {
    centsPerLitre: price.centsPerLitre, effectiveFrom: price.effectiveFrom, effectiveUntil: price.effectiveUntil, reportedAt: price.reportedAt,
    state: aged === 'STALE' || aged === 'UNKNOWN' ? aged : price.state, synthetic: price.source.synthetic,
  };
}

function present(record: FuelRecord, now: number) {
  const byType = new Map<FuelType, FuelPrice[]>();
  for (const price of record.prices) byType.set(price.fuelType, [...(byType.get(price.fuelType) ?? []), price]);
  return {
    station: record.station,
    distanceMetres: record.distanceMetres === null ? null : Math.round(record.distanceMetres),
    prices: [...byType.entries()].map(([fuelType, prices]) => {
      const { current, upcoming } = effectivePrice(prices, now);
      return { fuelType, label: FUEL_TYPE_LABELS[fuelType], current: priceView(current, now), upcoming: priceView(upcoming, now) };
    }),
  };
}

const nearbyQuery = {
  type: 'object',
  required: ['lng', 'lat'],
  properties: {
    lng: lngSchema, lat: latSchema,
    radius: { type: 'integer', minimum: 100, maximum: 50_000, default: 5000 },
    fuelType: { type: 'string', enum: [...FUEL_TYPES] },
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
  },
} as const;

/** The most stations weighed for "cheapest": more than any 50 km circle in Australia holds. */
const CHEAPEST_POOL = 3_000;

export function fuelRoutes(app: FastifyInstance, context: AppContext): void {
  app.get('/fuel/types', { schema: { tags: ['fuel'], summary: 'Fuel type codes and labels' } }, async () =>
    envelope(context, FUEL_TYPES.map((code) => ({ code, label: FUEL_TYPE_LABELS[code] }))),
  );

  app.get<{ Querystring: { lng: number; lat: number; radius: number; fuelType?: FuelType; limit: number } }>(
    '/fuel/stations',
    { schema: { tags: ['fuel'], summary: 'Stations near a point with current and upcoming prices (c/L)', querystring: nearbyQuery } },
    async (request) => {
      const { lng, lat, radius, fuelType, limit } = request.query;
      const records = await context.store.nearbyFuel({ center: { lng, lat }, radiusMetres: radius, limit, fuelType });
      return envelope(context, records.map((record) => present(record, context.now())));
    },
  );

  app.get<{ Querystring: { lng: number; lat: number; radius: number; fuelType: FuelType; limit: number; litres: number; consumption: number } }>(
    '/fuel/cheapest',
    {
      schema: {
        tags: ['fuel'],
        summary: 'Stations ranked by fill cost plus the fuel burnt on the detour',
        querystring: {
          ...nearbyQuery,
          required: ['lng', 'lat', 'fuelType'],
          properties: {
            ...nearbyQuery.properties,
            litres: { type: 'number', exclusiveMinimum: 0, maximum: 200, default: 50 },
            consumption: { type: 'number', minimum: 2, maximum: 40, default: 8, description: 'L/100 km' },
          },
        },
      },
    },
    async (request) => {
      const { lng, lat, radius, fuelType, limit, litres, consumption } = request.query;
      const now = context.now();
      // Every station in the radius that sells the fuel is weighed, and the cut is made after ranking: the cheapest is never a station left out for being further away than the nearest few.
      const records = await context.store.nearbyFuel({ center: { lng, lat }, radiusMetres: radius, limit: CHEAPEST_POOL, fuelType });
      const options = records.flatMap((record) => {
        const current = effectivePrice(record.prices, now).current;
        if (!current || classifyFuelPrice(current.reportedAt ? Date.parse(current.reportedAt) : null, now) === 'STALE') return [];
        return [{ stationId: record.station.id, name: record.station.name, location: record.station.location, centsPerLitre: current.centsPerLitre, detourKm: estimatedDetourKm(record.distanceMetres ?? 0), routed: false, synthetic: current.source.synthetic }];
      });
      const ranked = rankStations(options, litres, consumption).slice(0, limit).map((station) => ({ ...station, synthetic: options.find((o) => o.stationId === station.stationId)!.synthetic }));
      return envelope(context, { fuelType, litres, consumptionLitresPer100Km: consumption, stations: ranked }, [
        'Detours are estimated as straight-line distance x 1.3, there and back. No routing engine is connected.',
        'Stale prices (no report from the station for over 7 days) are left out.',
      ]);
    },
  );

  app.post<{ Body: SavingsInput }>(
    '/fuel/savings',
    {
      schema: {
        tags: ['fuel'],
        summary: 'Is driving further for cheaper fuel worth it? Unknown tolls make the net result unknown.',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['currentCentsPerLitre', 'alternativeCentsPerLitre', 'litres', 'additionalDistanceKm', 'consumptionLitresPer100Km'],
          properties: {
            currentCentsPerLitre: { type: 'number', minimum: 50, maximum: 500 },
            alternativeCentsPerLitre: { type: 'number', minimum: 50, maximum: 500 },
            litres: { type: 'number', exclusiveMinimum: 0, maximum: 200 },
            additionalDistanceKm: { type: 'number', minimum: 0, maximum: 500 },
            consumptionLitresPer100Km: { type: 'number', minimum: 2, maximum: 40 },
            additionalTollsCents: { type: ['integer', 'null'], minimum: 0, maximum: 100_000 },
            runningCostCentsPerKm: { type: ['number', 'null'], minimum: 0, maximum: 200 },
            additionalMinutes: { type: ['number', 'null'], minimum: 0, maximum: 600 },
          },
        },
      },
    },
    async (request) => {
      try {
        return envelope(context, calculateFuelSavings(request.body));
      } catch (error) {
        throw new ApiError(400, 'BAD_INPUT', (error as Error).message);
      }
    },
  );
}
