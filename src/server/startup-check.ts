// Startup check of the nodejs server process (T014, TH-1). Imported only from the nodejs branch
// of src/instrumentation.ts, so the Node.js APIs used here never reach the edge bundle.
import { log } from './log';
import { assertSafeRuntimeConfig } from './runtime-config';

/**
 * Refuses to run with dev/test-only flags in a `next build` output (any NODE_ENV, R2-1) or outside
 * development/test: logs the reason (flag names and allowed NODE_ENV values only, never a value)
 * and exits the process with code 1.
 */
export function checkRuntimeConfigOrExit(env: NodeJS.ProcessEnv = process.env): void {
  try {
    assertSafeRuntimeConfig(env);
  } catch (error) {
    log.error('startup.unsafe_runtime_config', { error });
    process.exit(1);
  }
}
