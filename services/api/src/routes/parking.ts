import type { FastifyInstance } from 'fastify';
import type { ParkingRecord } from '@moveau/database';
import { classifyAvailability, parkingIndicator, predictAvailability, walkingMinutes } from '@moveau/parking';
import { CARPARK_HISTORY_PATH, parseCarparkHistory } from '@moveau/provider-adapters';
import { PARKING_CATEGORIES, type ParkingCategory, type ParkingOccupancy } from '@moveau/shared-types';
import { ACCESSIBLE_ATTRIBUTION, ACCESSIBLE_GAP, ACCESSIBLE_NO_LIVE_COUNT, accessibleBaysAt, type AccessibleParking } from '../accessible-parking';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';
import { shapeOf, TfnswError, type TfnswClient } from '../tfnsw';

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

/** The Sydney calendar date, YYYY-MM-DD. */
export function sydneyDate(epochMs: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(epochMs);
}

/** Past readings kept from a backfill: one every 5 minutes is plenty for the ±15 minute slots. */
export function thinReadings<T extends { observedAt: number }>(readings: T[], stepMs = 5 * 60_000): T[] {
  const kept: T[] = [];
  for (const reading of readings) {
    if (!kept.length || reading.observedAt - kept[kept.length - 1]!.observedAt >= stepMs) kept.push(reading);
  }
  return kept;
}

export interface ParkingDeps {
  tfnsw?: TfnswClient | null;
  /** Accessible bays from OpenStreetMap; null or absent when switched off. */
  accessible?: AccessibleParking | null;
}

export function parkingRoutes(app: FastifyInstance, context: AppContext, deps: ParkingDeps = {}): void {
  /** facility|date pairs already loaded from Transport for NSW's history, so each day is asked for once per process. */
  const loaded = new Set<string>();

  /**
   * Loads the same weekday from the past few weeks from the Car Park API's
   * history call, so an arrival estimate can start from real past readings
   * instead of waiting weeks for MoveAU's own.
   */
  async function backfill(record: ParkingRecord, arriveAt: number, log: (event: Record<string, unknown>) => void): Promise<{ days: number; readings: number; failure: string | null }> {
    const tfnsw = deps.tfnsw;
    const providerId = record.facility.providerFacilityId;
    if (!tfnsw || record.facility.providerId !== 'tfnsw-carpark' || !providerId || record.facility.source.synthetic) return { days: 0, readings: 0, failure: null };
    const today = sydneyDate(context.now());
    const dates = [1, 2, 3, 4, 5]
      .map((weeks) => sydneyDate(arriveAt - weeks * 7 * 86_400_000))
      .filter((date) => date < today && !loaded.has(`${record.facility.id}|${date}`))
      .slice(0, 4);
    if (!dates.length) return { days: 0, readings: 0, failure: null };
    let readings = 0;
    let days = 0;
    let failure: string | null = null;
    await Promise.all(
      dates.map(async (date) => {
        try {
          const body = await tfnsw.get(CARPARK_HISTORY_PATH, { facility: providerId, eventdate: date });
          const parsed = parseCarparkHistory(body);
          const rows = thinReadings(parsed.readings).map((reading) => ({ facilityId: record.facility.id, observedAt: reading.observedAt, available: reading.available, synthetic: false }));
          if (rows.length) await context.store.appendOccupancyHistory(rows);
          loaded.add(`${record.facility.id}|${date}`);
          readings += rows.length;
          days++;
          // When nothing could be read, the answer's field names (never its values) show what TfNSW sent.
          log({ event: 'carpark-history', ok: true, facility: providerId, readings: rows.length, skipped: parsed.skipped, ...(parsed.readings.length || parsed.skipped ? {} : { shape: shapeOf(body) }) });
        } catch (error) {
          failure = error instanceof TfnswError ? error.failure : 'error';
          log({ event: 'carpark-history', ok: false, facility: providerId, failure, status: error instanceof TfnswError ? error.status : null });
        }
      }),
    );
    return { days, readings, failure };
  }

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

  app.get<{ Querystring: { lng: number; lat: number; radius: number; limit: number } }>(
    '/parking/accessible',
    {
      schema: {
        tags: ['parking'],
        summary: 'Accessible (disabled) parking bays near a point, nearest first, from OpenStreetMap. Where the bays are, never whether they are free.',
        querystring: {
          type: 'object',
          required: ['lng', 'lat'],
          properties: {
            lng: lngSchema, lat: latSchema,
            radius: { type: 'integer', minimum: 50, maximum: 20_000, default: 2000 },
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 60 },
          },
        },
      },
    },
    async (request) => {
      const { lng, lat, radius, limit } = request.query;
      if (!deps.accessible) throw new ApiError(503, 'NOT_AVAILABLE', 'Accessible parking from OpenStreetMap is switched off on this server.');
      const spots = await deps.accessible.near({ lng, lat }, radius);
      if (spots === null) throw new ApiError(502, 'UPSTREAM_UNREACHABLE', ACCESSIBLE_GAP);
      const notices = [ACCESSIBLE_ATTRIBUTION, ACCESSIBLE_NO_LIVE_COUNT, ...(spots.length ? [] : ['No accessible bays are mapped within this distance. OpenStreetMap only knows the bays mappers have recorded.'])];
      return envelope(context, spots.slice(0, limit), notices);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/parking/facilities/:id',
    { schema: { tags: ['parking'], summary: 'One facility with its latest availability, and the accessible bays OpenStreetMap maps there', params: { type: 'object', properties: { id: { type: 'string', maxLength: 120 } } } } },
    async (request) => {
      const record = await context.store.parkingFacility(request.params.id);
      if (!record) throw new ApiError(404, 'NOT_FOUND', 'Parking facility not found.');
      // The provider's own accessible count when it has one; otherwise what mappers have recorded at this spot.
      const mapped = record.facility.accessibleSpaces === null && !record.facility.source.synthetic ? await accessibleBaysAt(deps.accessible ?? null, record.facility.location) : { asked: false, bays: null, spotId: null };
      const accessible =
        record.facility.accessibleSpaces !== null
          ? { bays: record.facility.accessibleSpaces, source: record.facility.source.providerName, liveCount: false }
          : mapped.asked
            ? { bays: mapped.bays, source: mapped.spotId ? 'OpenStreetMap' : null, liveCount: false }
            : null;
      return envelope(context, { ...present(record, context.now()), accessible }, accessible?.source === 'OpenStreetMap' ? [ACCESSIBLE_ATTRIBUTION] : []);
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
      let history = await context.store.occupancyHistory(request.params.id, now - HISTORY_WINDOW_MS);
      let prediction = predictAvailability({ history, arriveAt, timeZone: 'Australia/Sydney' });
      let loadedHistory: { days: number; readings: number; failure: string | null } | null = null;
      if (prediction.status === 'INSUFFICIENT_DATA') {
        loadedHistory = await backfill(record, arriveAt, (event) => request.log.info(event));
        if (loadedHistory.readings) {
          history = await context.store.occupancyHistory(request.params.id, now - HISTORY_WINDOW_MS);
          prediction = predictAvailability({ history, arriveAt, timeZone: 'Australia/Sydney' });
        }
      }
      const occupancy = freshen(record.occupancy, now);
      const live = occupancy ? { available: occupancy.available, capacity: occupancy.capacity, approximate: occupancy.approximate, state: occupancy.state, observedAt: occupancy.source.observedAt } : null;
      const fromTfnsw = record.facility.providerId === 'tfnsw-carpark';
      const note =
        prediction.status === 'OK'
          ? fromTfnsw ? 'From Transport for NSW’s records of this car park and MoveAU’s live readings.' : 'From MoveAU’s live readings of this car park.'
          : fromTfnsw && loadedHistory?.failure
            ? 'Transport for NSW’s past records for this car park could not be loaded just now, so there is no estimate yet. Try again in a minute.'
            : fromTfnsw
              ? 'Transport for NSW has too few past records of this car park for that day and time to estimate from.'
              : 'MoveAU started recording this car park with its live data on 8 Dec 2026. An estimate needs a few weeks of readings for that day and time; until then, use the live count.';
      return envelope(
        context,
        { facilityId: record.facility.id, arriveAt: new Date(arriveAt).toISOString(), synthetic: record.facility.source.synthetic, prediction, live, note },
        ['Predictions are estimates from past readings. They are not live availability and are not guaranteed.'],
      );
    },
  );
}
