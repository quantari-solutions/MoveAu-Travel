import pg from 'pg';
import { loadMigrations, migrate } from '../src/migrate';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Nothing to migrate.');
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const report = await migrate(client, await loadMigrations());
  console.log(`Applied: ${report.applied.join(', ') || 'none'}. Already applied: ${report.alreadyApplied.length}. Newly protected: ${report.protected.length}.`);
} finally {
  await client.end();
}
