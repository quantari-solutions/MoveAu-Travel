import { PostgresStore } from '../src/postgres-store';
import { seedStore } from '../src/seed';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Nothing to seed.');
  process.exit(1);
}
const store = new PostgresStore({ connectionString: url });
try {
  const summary = await seedStore(store, Date.now());
  console.log(`Seeded synthetic demo data (labelled synthetic=true): ${JSON.stringify(summary)}`);
} finally {
  await store.close();
}
