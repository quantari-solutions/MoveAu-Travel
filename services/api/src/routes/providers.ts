import type { FastifyInstance } from 'fastify';
import type { StoredHealth } from '@moveau/database';
import { coverageMatrix, registryEntries, type RegistryEntry } from '@moveau/provider-adapters';
import { envelope, type AppContext } from '../http';

/** A provider counts as LIVE for coverage only after a successful fetch this recently. */
export const LIVE_WINDOW_MS = 30 * 60_000;

export async function providerView(context: AppContext) {
  const entries = registryEntries(context.adapters, context.config);
  const health = new Map((await context.store.health()).map((item) => [item.providerId, item]));
  const now = context.now();
  const live = new Set(
    [...health.values()].filter((item) => item.status === 'CONNECTED' && item.lastSuccessAt !== null && now - Date.parse(item.lastSuccessAt) <= LIVE_WINDOW_MS).map((item) => item.providerId),
  );
  return { entries, health, live };
}

/** Configured status, corrected by what actually happened on the last fetch. */
export function effectiveStatus(entry: RegistryEntry, health: StoredHealth | undefined): RegistryEntry['status'] {
  if (entry.status !== 'CONNECTED' || !health) return entry.status;
  return health.status === 'ERROR' ? 'ERROR' : entry.status;
}

export function providerRoutes(app: FastifyInstance, context: AppContext): void {
  app.get('/providers', { schema: { tags: ['providers'], summary: 'Every built and planned provider, its status and what it covers' } }, async () => {
    const { entries, health } = await providerView(context);
    return envelope(
      context,
      entries.map((entry) => {
        const h = health.get(entry.descriptor.id);
        const { credentialEnvVars: _hidden, ...descriptor } = entry.descriptor;
        return { ...descriptor, status: effectiveStatus(entry, h), reason: entry.reason, implemented: entry.implemented, lastSuccessAt: h?.lastSuccessAt ?? null };
      }),
    );
  });

  app.get('/providers/coverage', { schema: { tags: ['providers'], summary: 'Jurisdiction by feature coverage. LIVE needs a successful fetch in the last 30 minutes.' } }, async () => {
    const { entries, live } = await providerView(context);
    return envelope(context, coverageMatrix(entries, live));
  });
}
