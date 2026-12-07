import type { FastifyInstance } from 'fastify';
import { activeIncidents, CONGESTION_STYLE, dedupeIncidents } from '@moveau/traffic';
import { bboxSchema, envelope, parseBbox, type AppContext } from '../http';

export function trafficRoutes(app: FastifyInstance, context: AppContext): void {
  const query = { type: 'object', properties: { bbox: bboxSchema } } as const;

  const incidents = async (bbox: string | undefined) => {
    const stored = await context.store.incidents({ bbox: parseBbox(bbox) });
    return dedupeIncidents(activeIncidents(stored, context.now()));
  };

  app.get<{ Querystring: { bbox?: string } }>(
    '/traffic/incidents',
    { schema: { tags: ['traffic'], summary: 'Active incidents, merged across providers. Clearance times only when the provider gives one.', querystring: query } },
    async (request) => envelope(context, await incidents(request.query.bbox)),
  );

  app.get<{ Querystring: { bbox?: string } }>(
    '/traffic/closures',
    { schema: { tags: ['traffic'], summary: 'Active road closures', querystring: query } },
    async (request) => envelope(context, (await incidents(request.query.bbox)).filter((incident) => incident.isClosure)),
  );

  app.get<{ Querystring: { bbox?: string } }>(
    '/traffic/flow',
    { schema: { tags: ['traffic'], summary: 'Road segments with congestion level and a colour-blind-safe style', querystring: query } },
    async (request) => {
      const segments = await context.store.segments({ bbox: parseBbox(request.query.bbox) });
      const notices = segments.length === 0 ? ['No traffic flow provider is connected. Live Traffic NSW hazards do not include speeds; flow needs a commercial provider (TomTom, paid, off by default).'] : [];
      return envelope(context, { segments, legend: CONGESTION_STYLE }, notices);
    },
  );
}
