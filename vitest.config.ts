import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'services/*/test/**/*.test.ts', 'apps/web/src/**/*.test.ts', 'apps/web/prototype/**/*.test.ts', 'apps/web/scripts/**/*.test.ts'],
    environment: 'node',
    // Database tests run only when TEST_DATABASE_URL points at a PostGIS database.
    // They skip themselves otherwise and say so in the output.
    testTimeout: 20_000,
  },
});
