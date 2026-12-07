import type { FastifyInstance } from 'fastify';
import { allProjections, PRICING_REGISTER, projectionsCsv } from '@moveau/cost-engine';
import { envelope, type AppContext } from '../http';

const FX_NOTICE = 'USD and EUR amounts are not converted to AUD until a dated exchange rate is configured. The AUD total is then shown as unknown.';

export function costRoutes(app: FastifyInstance, context: AppContext): void {
  app.get('/costs/register', { schema: { tags: ['costs'], summary: 'Pricing register: every API cost with its source and verification date' } }, async () =>
    envelope(context, PRICING_REGISTER, ['Prices are as published by each vendor on the verification date shown. GST treatment varies by vendor.']),
  );

  app.get('/costs/projections', { schema: { tags: ['costs'], summary: 'Monthly API cost projections for 100 to 1,000,000 monthly active users' } }, async () =>
    envelope(context, allProjections(), [FX_NOTICE, 'Projections are estimates from stated usage assumptions, not quotes. SKUs with unpublished pricing are listed as unknown.']),
  );

  app.get('/costs/projections.csv', { schema: { tags: ['costs'], summary: 'The same projections as CSV' } }, async (_request, reply) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="moveau-cost-projections.csv"');
    return projectionsCsv(allProjections());
  });
}
