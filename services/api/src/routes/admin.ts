import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { credentialPresence } from '@moveau/configuration';
import { budgetStatus, forecastMonthEnd } from '@moveau/cost-engine';
import { planJobs } from '@moveau/ingestion-worker';
import { ApiError, envelope, type AppContext } from '../http';
import { monthStart, monthToDate } from '../spend';
import { effectiveStatus, providerView } from './providers';
import { aggregateDemographics } from './usage';

function authorise(context: AppContext, request: FastifyRequest): void {
  const expected = context.config.ADMIN_API_TOKEN;
  if (!expected) throw new ApiError(503, 'ADMIN_DISABLED', 'Admin endpoints are off. Set ADMIN_API_TOKEN (24+ characters) to enable them.');
  const header = request.headers.authorization ?? '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ApiError(401, 'UNAUTHORISED', 'A valid admin bearer token is required.');
}

/** Register inside its own plugin scope: the auth hook covers every route in that scope. */
export function adminRoutes(app: FastifyInstance, context: AppContext): void {
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const path = request.url.split('?')[0];
    try {
      authorise(context, request);
    } catch (error) {
      // Audit trail of refused admin attempts: path and method only, never the token or the caller.
      request.log.warn({ event: 'admin-access', ok: false, method: request.method, path, code: error instanceof ApiError ? error.code : 'ERROR' });
      throw error;
    }
    request.log.info({ event: 'admin-access', ok: true, method: request.method, path });
  });
  const security = [{ bearerAuth: [] }];

  app.get('/admin/providers', { schema: { tags: ['admin'], security, summary: 'Provider status with last errors and which credentials are set (never their values)' } }, async () => {
    const { entries, health } = await providerView(context);
    return envelope(
      context,
      entries.map((entry) => {
        const h = health.get(entry.descriptor.id);
        return {
          id: entry.descriptor.id, name: entry.descriptor.name, status: effectiveStatus(entry, h), reason: entry.reason, implemented: entry.implemented,
          verification: entry.descriptor.verification, paid: entry.descriptor.paid, enableFlag: entry.descriptor.enableFlag,
          credentials: credentialPresence(context.config, entry.descriptor.credentialEnvVars), health: h ?? null,
        };
      }),
    );
  });

  app.get('/admin/api-usage', { schema: { tags: ['admin'], security, summary: 'Metered requests and month-to-date cost per SKU' } }, async () => {
    const { usage, lines, spentAud, unknownSkus } = await monthToDate(context);
    const notices = unknownSkus.length ? [`Cost unknown or not in AUD for: ${unknownSkus.join(', ')}.`] : [];
    return envelope(context, { monthStart: monthStart(context.now()), daily: usage, lines, spentAud }, notices);
  });

  app.get('/admin/budget', { schema: { tags: ['admin'], security, summary: 'Spend against the approved monthly API budget, with alert thresholds' } }, async () => {
    const now = context.now();
    const { spentAud, unknownSkus } = await monthToDate(context);
    const date = new Date(now);
    const daysInMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    const status = budgetStatus(context.config.MONTHLY_API_BUDGET_AUD, spentAud);
    const notices = [
      ...(status.level === 'NO_BUDGET' ? ['No budget is approved, so every paid API stays blocked.'] : []),
      ...(unknownSkus.length ? [`Spend excludes SKUs with unknown or non-AUD cost: ${unknownSkus.join(', ')}.`] : []),
    ];
    return envelope(context, { ...status, forecastMonthEndAud: forecastMonthEnd(spentAud, date.getUTCDate(), daysInMonth), paidApisEnabled: context.config.ENABLE_PAID_APIS }, notices);
  });

  app.get<{ Querystring: { limit: number } }>(
    '/admin/ingestion-runs',
    { schema: { tags: ['admin'], security, summary: 'Recent ingestion runs', querystring: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 } } } } },
    async (request) => envelope(context, await context.store.recentRuns(request.query.limit)),
  );

  app.get<{ Querystring: { limit: number } }>(
    '/admin/data-quality',
    { schema: { tags: ['admin'], security, summary: 'Records that failed validation', querystring: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 } } } } },
    async (request) => envelope(context, await context.store.qualityIssues(request.query.limit)),
  );

  app.get('/admin/polling-plan', { schema: { tags: ['admin'], security, summary: 'Polling intervals fitted to each provider quota' } }, async () => {
    const plan = planJobs(context.adapters, context.config);
    return envelope(context, { jobs: plan.jobs.map((job) => ({ id: job.id, intervalSeconds: job.intervalSeconds })), quotas: plan.plans, skipped: plan.skipped });
  });

  app.get<{ Querystring: { days: number } }>(
    '/admin/usage-demographics',
    {
      schema: {
        tags: ['admin'],
        security,
        summary: 'Anonymous, aggregate usage by coarse area, platform and version (small areas suppressed)',
        querystring: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 366, default: 30 } } },
      },
    },
    async (request) => {
      const days = request.query.days;
      const since = new Date(context.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
      const rows = await context.store.usagePingsSince(since);
      return envelope(context, { sinceDate: since, days, ...aggregateDemographics(rows) }, [
        'Anonymous and aggregate. No account, device id, IP address or precise location is stored; areas with only a few counts are held back so no one can be singled out.',
      ]);
    },
  );
}
