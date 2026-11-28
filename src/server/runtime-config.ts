// Refuses to start with dev/test-only flags outside development/test (plan F1, TH-1, TM-06, RP-11,
// NFR-008; owner review of T010: allowlist, not "!== production"). Called first at startup
// (Next.js instrumentation, T014). In a `next build` output the flags are refused whatever
// NODE_ENV is at run time, because `next start` keeps an existing NODE_ENV (R2-1, build-mode.ts).
import { isProductionBuild } from './build-mode';

/** Flags that may only be declared when NODE_ENV is one of DEV_FLAG_NODE_ENVS. */
export const DEV_ONLY_FLAGS = ['AUTH_DEV_STUB', 'TEST_HOOKS'] as const;

/** The only NODE_ENV values (exact, case-sensitive) under which the dev-only flags may exist. */
export const DEV_FLAG_NODE_ENVS: readonly string[] = ['development', 'test'];

export class UnsafeRuntimeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRuntimeConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** True when NODE_ENV is exactly "development" or "test". Anything else (unset too) is unsafe. */
export function isDevOrTestNodeEnv(env: Env = process.env): boolean {
  return env.NODE_ENV !== undefined && DEV_FLAG_NODE_ENVS.includes(env.NODE_ENV);
}

/**
 * True when dev/test-only flags may take effect: not a `next build` output (isProductionBuild)
 * AND NODE_ENV is exactly "development" or "test".
 */
export function devFlagsAllowed(env: Env = process.env): boolean {
  return !isProductionBuild() && isDevOrTestNodeEnv(env);
}

/**
 * Throws when AUTH_DEV_STUB or TEST_HOOKS is declared with any value, including "0" or empty, and
 * either the code is a `next build` output (whatever NODE_ENV is at run time) or NODE_ENV is not
 * exactly "development" or "test" (e.g. "production", "prod", "Production", "staging", empty or
 * unset). The message names the flags and the allowed NODE_ENV values only, never the value of
 * any variable (NODE_ENV included).
 */
export function assertSafeRuntimeConfig(env: Env = process.env): void {
  if (devFlagsAllowed(env)) return;
  const present = DEV_ONLY_FLAGS.filter((flag) => env[flag] !== undefined);
  if (present.length === 0) return;
  throw new UnsafeRuntimeConfigError(
    `Refusing to start: ${present.join(', ')} may only be set when NODE_ENV is ` +
      `${DEV_FLAG_NODE_ENVS.map((v) => `"${v}"`).join(' or ')} and never in a next build output ` +
      '(dev/test-only flags, TH-1). Remove the variable from the environment.',
  );
}
