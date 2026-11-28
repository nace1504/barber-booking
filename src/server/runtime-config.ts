// Refuses to start with dev/test-only flags in production (plan F1, TH-1, TM-06, RP-11, NFR-008).
// Called first at startup (Next.js instrumentation, T014).

/** Flags that must not even be declared when NODE_ENV is production. */
export const DEV_ONLY_FLAGS = ['AUTH_DEV_STUB', 'TEST_HOOKS'] as const;

export class UnsafeRuntimeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRuntimeConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Throws when NODE_ENV is "production" and AUTH_DEV_STUB or TEST_HOOKS is declared with any
 * value, including "0" or empty. The message names the flags only, never any value.
 */
export function assertSafeRuntimeConfig(env: Env = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  const present = DEV_ONLY_FLAGS.filter((flag) => env[flag] !== undefined);
  if (present.length === 0) return;
  throw new UnsafeRuntimeConfigError(
    `Refusing to start: ${present.join(', ')} must not be set when NODE_ENV is production ` +
      '(dev/test-only flags, TH-1). Remove the variable from the environment.',
  );
}
