import type { FastifyInstance } from 'fastify';
import type { FeedRefresh } from '@moveau/ingestion-worker';
import { envelope, type AppContext } from '../http';

/** Fetches every live feed from its provider now; null when this server runs no worker. */
export type RefreshFeeds = () => Promise<FeedRefresh[] | null>;

/** The longest a Refresh tap waits for the providers before answering with what it has. */
export const REFRESH_WAIT_MS = 12_000;

export function refreshRoutes(app: FastifyInstance, context: AppContext, refreshFeeds: RefreshFeeds | null): void {
  app.post(
    '/refresh',
    {
      config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
      schema: {
        tags: ['refresh'],
        summary: 'Refresh: fetch car park counts, fuel prices, incidents and vehicles from their providers now',
        description:
          "Each feed is fetched at once unless it was fetched within its provider's shortest allowed gap (then what is stored is already that fresh) or its request allowance is nearly used. Feeds still being fetched after 12 seconds finish in the background.",
      },
    },
    async (_request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!refreshFeeds) return envelope(context, { feeds: [] }, ['This server fetches live data on a schedule only.']);
      let timer: ReturnType<typeof setTimeout> | null = null;
      const waited = new Promise<'slow'>((resolve) => {
        timer = setTimeout(() => resolve('slow'), REFRESH_WAIT_MS);
      });
      const feeds = await Promise.race([refreshFeeds().catch(() => null), waited]);
      if (timer) clearTimeout(timer);
      if (feeds === 'slow') return envelope(context, { feeds: [] }, ['Some providers are slow to answer; their new figures appear when they do.']);
      return envelope(context, { feeds: feeds ?? [] });
    },
  );
}
