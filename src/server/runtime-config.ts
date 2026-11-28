// Refuses to start with dev/test-only flags outside development/test (plan F1, TH-1, TM-06, RP-11,
// NFR-008; owner review of T010: allowlist, not "!== production"). Called first at startup
// (Next.js instrumentation, T014).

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
 * Throws when NODE_ENV is not exactly "development" or "test" (e.g. "production", "prod",
 * "Production", "staging", empty or unset) and AUTH_DEV_STUB or TEST_HOOKS is declared with any
 * value, including "0" or empty. The message names the flags and the allowed NODE_ENV values
 * only, never the value of any variable (NODE_ENV included).
 */
export function assertSafeRuntimeConfig(env: Env = process.env): void {
  if (isDevOrTestNodeEnv(env)) return;
  const present = DEV_ONLY_FLAGS.filter((flag) => env[flag] !== undefined);
  if (present.length === 0) return;
  throw new UnsafeRuntimeConfigError(
    `Refusing to start: ${present.join(', ')} may only be set when NODE_ENV is ` +
      `${DEV_FLAG_NODE_ENVS.map((v) => `"${v}"`).join(' or ')} ` +
      '(dev/test-only flags, TH-1). Remove the variable from the environment.',
  );
}
