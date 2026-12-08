import type { AppConfig } from '@moveau/configuration';
import { MemoryStore, PostgresStore, seedStore, syncAllProviders, type DataStore } from '@moveau/database';

export interface OpenedStore {
  store: DataStore;
  notices: string[];
}

/**
 * Postgres when DATABASE_URL is set (run `npm run db:migrate` first), otherwise
 * an in-memory store. Demo mode seeds synthetic history so predictions work.
 */
export async function openStore(config: AppConfig, now: () => number = Date.now): Promise<OpenedStore> {
  const notices: string[] = [];
  let store: DataStore;
  if (config.DATABASE_URL) {
    const postgres = new PostgresStore({ connectionString: config.DATABASE_URL, now });
    const { rows } = await postgres.pool.query("select to_regclass('schema_migrations') is not null as migrated");
    if (!rows[0]?.migrated) {
      await postgres.close();
      throw new Error('The database has no MoveAU schema. Run `npm run db:migrate` first.');
    }
    store = postgres;
  } else {
    store = new MemoryStore({ now });
    notices.push('No DATABASE_URL: data is held in memory and lost on restart.');
  }
  await syncAllProviders(store);
  if (config.DATA_MODE === 'live') {
    // Live-only: demonstration records left from an earlier mode must never be served.
    const removed = await store.removeSynthetic();
    if (removed) console.info(JSON.stringify({ event: 'store', message: `Live mode: removed ${removed} demonstration records left from an earlier mode.` }));
  } else {
    const recent = await store.occupancyHistory('demo-carpark:27', now() - 7 * 86_400_000);
    if (recent.length === 0) await seedStore(store, now(), { historyDays: 28 });
  }
  return { store, notices };
}
