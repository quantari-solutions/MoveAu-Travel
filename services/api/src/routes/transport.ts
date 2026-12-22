import type { FastifyInstance } from 'fastify';
import { demoDepartures, demoStops } from '@moveau/provider-adapters';
import { TRANSPORT_MODES, type TransportMode, type VehiclePosition } from '@moveau/shared-types';
import { ApiError, bboxSchema, envelope, latSchema, lngSchema, parseBbox, type AppContext } from '../http';

const NOT_CONNECTED = 'Stops and departures need TfNSW GTFS static and the Trip Planner API, which are planned for Phase 2 and not connected yet.';

/**
 * A position older than this is shown as stale, whatever the worker last
 * stored: up to 2 minutes old when fetched, plus the 3 minutes between fetches
 * of the regional feeds.
 */
export const VEHICLE_READ_FRESHNESS_MS = 5 * 60_000;

/** Re-checks a stored position's age: the worker may have stopped since it was stored. */
export function freshenVehicle(vehicle: VehiclePosition, now: number): VehiclePosition {
  if (vehicle.state !== 'LIVE' && vehicle.state !== 'ESTIMATED') return vehicle;
  // With no report time, it is at least as old as when it was received.
  const age = now - Date.parse(vehicle.source.observedAt ?? vehicle.source.ingestedAt);
  return age <= VEHICLE_READ_FRESHNESS_MS ? vehicle : { ...vehicle, state: 'STALE' };
}

const haversine = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) => {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
};

export function transportRoutes(app: FastifyInstance, context: AppContext): void {
  const demo = () => context.config.DATA_MODE !== 'live';

  app.get<{ Querystring: { lng: number; lat: number; radius: number } }>(
    '/transport/stops',
    {
      schema: {
        tags: ['transport'], summary: 'Stops near a point',
        querystring: { type: 'object', required: ['lng', 'lat'], properties: { lng: lngSchema, lat: latSchema, radius: { type: 'integer', minimum: 50, maximum: 20_000, default: 1500 } } },
      },
    },
    async (request) => {
      if (!demo()) return envelope(context, [], [NOT_CONNECTED]);
      const center = { lng: request.query.lng, lat: request.query.lat };
      const stops = demoStops()
        .map((stop) => ({ stop, distanceMetres: Math.round(haversine(center, stop.location)) }))
        .filter((item) => item.distanceMetres <= request.query.radius)
        .sort((a, b) => a.distanceMetres - b.distanceMetres);
      return envelope(context, stops.map(({ stop, distanceMetres }) => ({ ...stop, distanceMetres, synthetic: true })));
    },
  );

  app.get<{ Params: { id: string } }>(
    '/transport/stops/:id/departures',
    { schema: { tags: ['transport'], summary: 'Next departures from a stop', params: { type: 'object', properties: { id: { type: 'string', maxLength: 80 } } } } },
    async (request) => {
      if (!demo()) return envelope(context, [], [NOT_CONNECTED]);
      const departures = demoDepartures(request.params.id, context.now());
      if (departures.length === 0) throw new ApiError(404, 'NOT_FOUND', 'Stop not found.');
      return envelope(context, departures);
    },
  );

  app.get<{ Querystring: { bbox?: string; modes?: string; limit?: number } }>(
    '/transport/vehicles',
    {
      schema: {
        tags: ['transport'],
        summary: 'Latest vehicle positions: trains, Metro, buses, ferries, light rail and coaches. ESTIMATED positions are labelled, never shown as GPS. With a box, the nearest to its centre come first.',
        querystring: {
          type: 'object',
          properties: {
            bbox: bboxSchema,
            modes: { type: 'string', maxLength: 120, pattern: `^(${TRANSPORT_MODES.join('|')})(,(${TRANSPORT_MODES.join('|')}))*$`, description: 'Comma-separated modes to include; all when absent.' },
            limit: { type: 'integer', minimum: 1, maximum: 3000, default: 1500 },
          },
        },
      },
    },
    async (request) => {
      const modes = request.query.modes ? (request.query.modes.split(',') as TransportMode[]) : undefined;
      const limit = request.query.limit ?? 1500;
      const now = context.now();
      const vehicles = (await context.store.vehicles({ bbox: parseBbox(request.query.bbox), modes, limit })).map((vehicle) => freshenVehicle(vehicle, now));
      // A full answer means more were in the box: the app says to zoom in.
      return envelope(context, vehicles, vehicles.length >= limit ? [`Showing the nearest ${limit} services. Zoom in to see all of them.`] : []);
    },
  );

  app.get('/transport/alerts', { schema: { tags: ['transport'], summary: 'Service alerts, trackwork and disruptions' } }, async () => envelope(context, await context.store.alerts()));
}
