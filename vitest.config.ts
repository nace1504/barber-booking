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
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          env: { ...baseEnv, TEST_HOOKS: '1' },
        },
      },
    ],
  },
});
