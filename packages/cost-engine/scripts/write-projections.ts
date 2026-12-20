import { mkdir, writeFile } from 'node:fs/promises';
import { allProjections, projectionsCsv } from '../src/index';

const dir = new URL('../../../docs/financials/', import.meta.url);
await mkdir(dir, { recursive: true });
const projections = allProjections();
await writeFile(new URL('api-cost-projections.csv', dir), projectionsCsv(projections));
await writeFile(new URL('api-cost-projections.json', dir), JSON.stringify(projections, null, 2) + '\n');
console.log(`Wrote ${projections.length} scenarios to docs/financials/`);
