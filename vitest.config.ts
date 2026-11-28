import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// NFR-003: every test process runs in UTC regardless of the machine time zone.
const baseEnv = { TZ: 'UTC' };

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    // P5: an empty run must fail; never let a project silently find no tests.
    passWithNoTests: false,
    env: baseEnv,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
          env: { ...baseEnv },
          // The two projects have different maxWorkers, so Vitest needs distinct group orders
          // for `npm test` (both projects in one run): unit first, then integration.
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          env: { ...baseEnv, TEST_HOOKS: '1' },
          // T004/GT-8: creates roles and the migrated template DB; each file clones it.
          globalSetup: ['tests/integration/global-setup.ts'],
          // Bounded so that maxWorkers x PER_WORKER_CONNECTION_LIMIT stays below max_connections.
          maxWorkers: 4,
          // Runs after the unit group (see the unit project).
          sequence: { groupOrder: 1 },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
