// Startup check of the nodejs server process (T014, TH-1). Imported only from the nodejs branch
// of src/instrumentation.ts, so the Node.js APIs used here never reach the edge bundle.
import { readDbConfig } from './db/config';
import { log } from './log';
import { assertSafeRuntimeConfig } from './runtime-config';

/**
 * Runs before the server handles any request; on the first failure it logs one structured error
 * line (names and allowed values only, never a value, C1) and exits the process with code 1:
 * 1. `startup.unsafe_runtime_config`: dev/test-only flags in a `next build` output (any NODE_ENV,
 *    R2-1) or outside development/test.
 * 2. `startup.invalid_db_config` (R4-G3): readDbConfig() fails, e.g. DATABASE_URL missing in a
 *    production build. It only reads the environment, it never connects. Outside a production
 *    build a missing variable still falls back to the local default (db/config.ts).
 */
export function checkRuntimeConfigOrExit(env: NodeJS.ProcessEnv = process.env): void {
  try {
    assertSafeRuntimeConfig(env);
  } catch (error) {
    log.error('startup.unsafe_runtime_config', { error });
    process.exit(1);
    return; // only reached when process.exit is stubbed (unit tests)
  }
  try {
    readDbConfig(env);
  } catch (error) {
    // DbConfigError messages name the variable only, never its value (db/config.ts).
    log.error('startup.invalid_db_config', { error });
    process.exit(1);
  }
}
