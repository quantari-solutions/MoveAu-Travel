import { mkdir, writeFile } from 'node:fs/promises';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/server';

const app = await buildServer({ config: loadConfig({}), store: new MemoryStore() });
await app.ready();
const target = new URL('../../../docs/api-integrations/openapi.json', import.meta.url);
await mkdir(new URL('.', target), { recursive: true });
await writeFile(target, JSON.stringify(app.swagger(), null, 2) + '\n');
await app.close();
console.log(`Wrote ${target.pathname}`);
