import { loadConfig } from '@moveau/configuration';
import { IngestionWorker } from './worker';
import { openStore } from './store-factory';

const config = loadConfig(process.env);
const { store, notices } = await openStore(config);
for (const notice of notices) console.warn(notice);
const worker = new IngestionWorker({ store, config, log: (event) => console.log(JSON.stringify(event)) });
if (worker.plan.jobs.length === 0) console.warn('No providers are enabled. Set DATA_MODE=demo or enable a provider. See docs/api-integrations.');
worker.start();

const shutdown = async () => {
  worker.stop();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Keep the process alive: worker timers are unref'd so the API can embed the worker.
setInterval(() => {}, 1 << 30);
