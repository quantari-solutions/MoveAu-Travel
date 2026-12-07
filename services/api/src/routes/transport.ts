import type { FastifyInstance } from 'fastify';
import { demoDepartures, demoStops } from '@moveau/provider-adapters';
import { ApiError, bboxSchema, envelope, latSchema, lngSchema, parseBbox, type AppContext } from '../http';

const NOT_CONNECTED = 'Stops and departures need TfNSW GTFS static and the Trip Planner API, which are planned for Phase 2 and not connected yet.';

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

  app.get<{ Querystring: { bbox?: string } }>(
    '/transport/vehicles',
    { schema: { tags: ['transport'], summary: 'Latest vehicle positions. ESTIMATED positions are labelled, never shown as GPS.', querystring: { type: 'object', properties: { bbox: bboxSchema } } } },
    async (request) => envelope(context, await context.store.vehicles({ bbox: parseBbox(request.query.bbox) })),
  );

  app.get('/transport/alerts', { schema: { tags: ['transport'], summary: 'Service alerts, trackwork and disruptions' } }, async () => envelope(context, await context.store.alerts()));
}
