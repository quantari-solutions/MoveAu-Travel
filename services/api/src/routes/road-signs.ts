import type { FastifyInstance } from 'fastify';
import { ApiError, envelope, type AppContext } from '../http';
import { ROAD_SIGNS_ATTRIBUTION, type RoadSigns } from '../road-signs';
import { TRAFFIC_LIGHTS_ATTRIBUTION } from '../traffic-lights';

/** Road signs (lights, stop, give way, crossings, level crossings, roundabouts, humps) in one 0.02° square, from OpenStreetMap. */
export function roadSignRoutes(app: FastifyInstance, context: AppContext, deps: { signs: RoadSigns | null }): void {
  app.get<{ Querystring: { x: number; y: number } }>(
    '/road-signs',
    {
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        tags: ['traffic'],
        summary: 'Road signs mapped in OpenStreetMap in one square of 0.02° (x = floor(lng / 0.02), y = floor(lat / 0.02))',
        querystring: {
          type: 'object',
          required: ['x', 'y'],
          // Australia and its waters only.
          properties: { x: { type: 'integer', minimum: 5000, maximum: 8500 }, y: { type: 'integer', minimum: -2750, maximum: 0 } },
        },
      },
    },
    async (request, reply) => {
      if (!deps.signs) throw new ApiError(503, 'NOT_AVAILABLE', 'Road signs from OpenStreetMap are switched off on this server.');
      const signs = await deps.signs.cell(request.query.x, request.query.y);
      if (!signs) throw new ApiError(503, 'UPSTREAM_ERROR', "OpenStreetMap didn't answer just now, so road signs can't be shown. Try again in a moment.");
      // Signs change slowly: the phone may keep a square for an hour.
      void reply.header('Cache-Control', 'public, max-age=3600');
      return envelope(context, { signs }, [...(signs.some((sign) => sign.source === 'tfnsw') ? [TRAFFIC_LIGHTS_ATTRIBUTION] : []), ROAD_SIGNS_ATTRIBUTION]);
    },
  );
}
