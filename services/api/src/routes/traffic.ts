import type { FastifyInstance } from 'fastify';
import { activeIncidents, CONGESTION_STYLE, dedupeIncidents } from '@moveau/traffic';
import { bboxSchema, envelope, parseBbox, type AppContext } from '../http';
import { TOMTOM_ATTRIBUTION, type TomTom } from '../tomtom';

export interface TrafficDeps {
  /** TomTom incidents for every state, merged with the stored feeds; null when TomTom is off. */
  tomtom?: TomTom | null;
}

const TOMTOM_INCIDENTS_NOTICE = `Incidents: Transport for NSW (Live Traffic NSW) and ${TOMTOM_ATTRIBUTION}.`;

export function trafficRoutes(app: FastifyInstance, context: AppContext, deps: TrafficDeps = {}): void {
  const query = { type: 'object', properties: { bbox: bboxSchema } } as const;

  // TomTom is asked only for a map box (never the whole country), small enough for its 10,000 km² limit; it adds nothing otherwise.
  const incidents = async (bbox: string | undefined) => {
    const box = parseBbox(bbox);
    const [stored, tomtom] = await Promise.all([context.store.incidents({ bbox: box }), deps.tomtom && box ? deps.tomtom.incidents([box.west, box.south, box.east, box.north]) : Promise.resolve([])]);
    return { list: dedupeIncidents(activeIncidents([...stored, ...tomtom], context.now())), tomtom: tomtom.length > 0 };
  };

  app.get<{ Querystring: { bbox?: string } }>(
    '/traffic/incidents',
    { schema: { tags: ['traffic'], summary: 'Active incidents, merged across providers. Clearance times only when the provider gives one.', querystring: query } },
    async (request) => {
      const found = await incidents(request.query.bbox);
      return envelope(context, found.list, found.tomtom ? [TOMTOM_INCIDENTS_NOTICE] : []);
    },
  );

  app.get<{ Querystring: { bbox?: string } }>(
    '/traffic/closures',
    { schema: { tags: ['traffic'], summary: 'Active road closures', querystring: query } },
    async (request) => {
      const found = await incidents(request.query.bbox);
      return envelope(context, found.list.filter((incident) => incident.isClosure), found.tomtom ? [TOMTOM_INCIDENTS_NOTICE] : []);
    },
  );

  app.get<{ Querystring: { bbox?: string } }>(
    '/traffic/flow',
    { schema: { tags: ['traffic'], summary: 'Road segments with congestion level and a colour-blind-safe style', querystring: query } },
    async (request) => {
      const segments = await context.store.segments({ bbox: parseBbox(request.query.bbox) });
      const notices = segments.length === 0 ? ['No traffic flow provider is connected. Live Traffic NSW hazards do not include speeds; flow speeds come from TomTom on driving routes (the slow stretches of each route), not as a map layer.'] : [];
      return envelope(context, { segments, legend: CONGESTION_STYLE }, notices);
    },
  );
}
