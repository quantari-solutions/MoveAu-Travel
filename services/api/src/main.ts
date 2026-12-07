import { fileURLToPath } from 'node:url';
import { loadConfig } from '@moveau/configuration';
import { IngestionWorker, openStore } from '@moveau/ingestion-worker';
import { buildServer } from './server';

const config = loadConfig(process.env);
const { store, notices } = await openStore(config);
const webRoot = fileURLToPath(new URL('../../../apps/web/dist', import.meta.url));
const app = await buildServer({ config, store, storeNotices: notices, logger: true, webRoot });

let worker: IngestionWorker | null = null;
if (config.RUN_WORKER_IN_API) {
  worker = new IngestionWorker({ store, config, log: (event) => app.log.info(event) });
  await worker.runAllOnce();
  worker.start();
}

const close = async () => {
  worker?.stop();
  await app.close();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info(`MoveAU API ${config.DATA_MODE} mode on http://${config.HOST}:${config.PORT}/api/v1 (store: ${store.kind})`);
