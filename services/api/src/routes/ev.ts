import type { FastifyInstance } from 'fastify';
import { EvChargersError, type EvChargers } from '../ev-chargers';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';

export const EV_NOTICE =
  'EV chargers: © Open Charge Map contributors (openchargemap.org). Prices are what operators list there and can be out of date; check the charger or its app before you plug in. No live availability.';

/** EV charging sites near a point, cheapest first. The traveller's own needs (plug, power, price) are applied on the phone. */
export function evRoutes(app: FastifyInstance, context: AppContext, deps: { chargers: EvChargers | null }): void {
  app.get<{ Querystring: { lng: number; lat: number; radius?: number } }>(
    '/ev/chargers',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['fuel'],
        summary: 'EV charging sites near a point: plugs, kW and the listed price, cheapest first',
        querystring: {
          type: 'object',
          required: ['lng', 'lat'],
          properties: { lng: lngSchema, lat: latSchema, radius: { type: 'integer', minimum: 500, maximum: 50_000, default: 10_000 } },
        },
      },
    },
    async (request) => {
      if (!context.config.ENABLE_EV_CHARGERS) throw new ApiError(503, 'NOT_AVAILABLE', 'EV chargers are switched off on this server.');
      if (!deps.chargers) throw new ApiError(503, 'NOT_CONFIGURED', 'EV chargers need an Open Charge Map key on the server (OPEN_CHARGE_MAP_API_KEY).');
      const { lng, lat } = request.query;
      try {
        const chargers = await deps.chargers.near({ lng, lat }, request.query.radius ?? 10_000);
        return envelope(context, { chargers }, [EV_NOTICE]);
      } catch (error) {
        // Why only, never where: the area asked about is not logged.
        request.log.warn({ event: 'ev-chargers-failed', status: error instanceof EvChargersError ? error.status : null });
        throw new ApiError(error instanceof EvChargersError && error.status === 503 ? 503 : 502, 'UPSTREAM_ERROR', 'Open Charge Map could not answer just now. Try again in a minute.');
      }
    },
  );
}
