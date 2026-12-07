import type { FastifyInstance } from 'fastify';
import type { ParkingRecord } from '@moveau/database';
import { classifyAvailability, parkingIndicator, predictAvailability, walkingMinutes } from '@moveau/parking';
import { PARKING_CATEGORIES, type ParkingCategory, type ParkingOccupancy } from '@moveau/shared-types';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';

/** A reading older than this is shown as stale, whatever the worker last stored. */
export const PARKING_READ_FRESHNESS_MS = 20 * 60_000;
const HISTORY_WINDOW_MS = 56 * 86_400_000;

/** Re-checks freshness at read time, so a stopped worker cannot leave old counts looking live. */
export function freshen(occupancy: ParkingOccupancy | null, now: number): ParkingOccupancy | null {
  if (occupancy === null) return null;
  if (occupancy.state !== 'CONFIRMED_AVAILABLE' && occupancy.state !== 'CONFIRMED_OCCUPIED') return occupancy;
  const observedAt = occupancy.source.observedAt ? Date.parse(occupancy.source.observedAt) : null;
  const state = classifyAvailability({ available: occupancy.available, observedAt, now, freshnessMs: PARKING_READ_FRESHNESS_MS, authoritative: true });
  return state === occupancy.state ? occupancy : { ...occupancy, state };
}

function present(record: ParkingRecord, now: number) {
  const occupancy = freshen(record.occupancy, now);
  const state = occupancy?.state ?? 'LOCATION_ONLY';
  return {
    facility: record.facility,
    occupancy,
    indicator: parkingIndicator(state, occupancy?.available ?? null, occupancy?.capacity ?? record.facility.totalSpaces, null, { approximate: occupancy?.approximate ?? false }),
    distanceMetres: record.distanceMetres === null ? null : Math.round(record.distanceMetres),
    walkingMinutes: record.distanceMetres === null ? null : walkingMinutes(record.distanceMetres),
  };
}

export function parkingRoutes(app: FastifyInstance, context: AppContext): void {
  app.get<{ Querystring: { lng: number; lat: number; radius: number; categories?: string; limit: number } }>(
    '/parking/nearby',
    {
      schema: {
        tags: ['parking'],
        summary: 'Parking near a point, nearest first, with live availability where a provider supplies it',
        querystring: {
          type: 'object',
          required: ['lng', 'lat'],
          properties: {
            lng: lngSchema, lat: latSchema,
            radius: { type: 'integer', minimum: 50, maximum: 50_000, default: 2000 },
            categories: { type: 'string', description: `Comma-separated: ${PARKING_CATEGORIES.join(', ')}` },
            limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
          },
        },
      },
    },
    async (request) => {
      const { lng, lat, radius, limit } = request.query;
      const categories = request.query.categories?.split(',').map((item) => item.trim()).filter(Boolean);
      const unknown = categories?.filter((item) => !(PARKING_CATEGORIES as readonly string[]).includes(item)) ?? [];
      if (unknown.length > 0) throw new ApiError(400, 'BAD_CATEGORY', `Unknown parking categories: ${unknown.join(', ')}`);
      const records = await context.store.nearbyParking({ center: { lng, lat }, radiusMetres: radius, limit, categories: categories as ParkingCategory[] | undefined });
      const now = context.now();
      const notices = records.length === 0 ? ['No parking facilities are known within this radius. Coverage is limited to connected providers.'] : [];
      return envelope(context, records.map((record) => present(record, now)), notices);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/parking/facilities/:id',
    { schema: { tags: ['parking'], summary: 'One facility with its latest availability', params: { type: 'object', properties: { id: { type: 'string', maxLength: 120 } } } } },
    async (request) => {
      const record = await context.store.parkingFacility(request.params.id);
      if (!record) throw new ApiError(404, 'NOT_FOUND', 'Parking facility not found.');
      return envelope(context, present(record, context.now()));
    },
  );

  app.get<{ Params: { id: string }; Querystring: { hours: number } }>(
    '/parking/facilities/:id/history',
    {
      schema: {
        tags: ['parking'], summary: 'Recorded availability over recent hours',
        params: { type: 'object', properties: { id: { type: 'string', maxLength: 120 } } },
        querystring: { type: 'object', properties: { hours: { type: 'integer', minimum: 1, maximum: 168, default: 24 } } },
      },
    },
    async (request) => {
      const record = await context.store.parkingFacility(request.params.id);
      if (!record) throw new ApiError(404, 'NOT_FOUND', 'Parking facility not found.');
      const readings = await context.store.occupancyHistory(request.params.id, context.now() - request.query.hours * 3_600_000);
      return envelope(context, { facilityId: request.params.id, synthetic: record.facility.source.synthetic, readings: readings.map((r) => ({ observedAt: new Date(r.observedAt).toISOString(), available: r.available })) });
    },
  );

  app.get<{ Params: { id: string }; Querystring: { arriveAt: string } }>(
    '/parking/facilities/:id/prediction',
    {
      schema: {
        tags: ['parking'], summary: 'Statistical estimate of free spaces at an arrival time. Not a live count.',
        params: { type: 'object', properties: { id: { type: 'string', maxLength: 120 } } },
        querystring: { type: 'object', required: ['arriveAt'], properties: { arriveAt: { type: 'string', format: 'date-time' } } },
      },
    },
    async (request) => {
      const record = await context.store.parkingFacility(request.params.id);
      if (!record) throw new ApiError(404, 'NOT_FOUND', 'Parking facility not found.');
      const arriveAt = Date.parse(request.query.arriveAt);
      const now = context.now();
      if (arriveAt < now - 5 * 60_000 || arriveAt > now + 14 * 86_400_000) throw new ApiError(400, 'BAD_TIME', 'arriveAt must be between now and 14 days ahead.');
      const history = await context.store.occupancyHistory(request.params.id, now - HISTORY_WINDOW_MS);
      const prediction = predictAvailability({ history, arriveAt, timeZone: 'Australia/Sydney' });
      return envelope(
        context,
        { facilityId: record.facility.id, arriveAt: new Date(arriveAt).toISOString(), synthetic: record.facility.source.synthetic, prediction },
        ['Predictions are estimates from past readings. They are not live availability and are not guaranteed.'],
      );
    },
  );
}
