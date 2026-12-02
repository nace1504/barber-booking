// Database configuration read from environment variables (TM-15, TM-24).
// Values are never logged or included in error messages.

import { isProductionBuild } from '../build-mode';

/**
 * Fixed connection strings for the throwaway local Docker Compose container (`docker-compose.yml`).
 * The password `local-dev-only` is NOT a secret: it only protects a container bound to 127.0.0.1
 * on a developer machine. These defaults apply only outside a production build (`next build`
 * output, see build-mode.ts) and only when NODE_ENV is `test` or `development`; a production build
 * (whatever NODE_ENV is at run time) and any other NODE_ENV (including unset) require the variable
 * to be set (R3-1).
 */
export const LOCAL_DEFAULT_URLS = {
  DATABASE_URL: 'postgres://app_runtime:local-dev-only@localhost:5432/barber_dev',
  DATABASE_MIGRATOR_URL: 'postgres://app_migrator:local-dev-only@localhost:5432/barber_dev',
  DATABASE_ADMIN_URL: 'postgres://postgres:local-dev-only@localhost:5432/postgres',
} as const;

export type DatabaseUrlName = keyof typeof LOCAL_DEFAULT_URLS;

/** Default `lock_timeout` for write transactions (plan F1: 3 s). */
export const DEFAULT_LOCK_TIMEOUT_MS = 3000;
/**
 * `statement_timeout` of every write transaction (ADR-0002 Q2) and of the public read
 * (publicCatalog, B-50); `lock_timeout` must stay below it.
 */
export const STATEMENT_TIMEOUT_MS = 5000;
/** Largest accepted `lock_timeout`: strictly below `statement_timeout`. */
export const MAX_LOCK_TIMEOUT_MS = STATEMENT_TIMEOUT_MS - 1;

/** True when `value` is an integer in 1..MAX_LOCK_TIMEOUT_MS. */
export function isValidLockTimeoutMs(value: unknown): value is number {
  return (
    Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_LOCK_TIMEOUT_MS
  );
}

/** Error text for an invalid lock timeout; names the setting and the range, never the value. */
export function lockTimeoutRangeMessage(name: string): string {
  return (
    `${name} must be an integer from 1 to ${MAX_LOCK_TIMEOUT_MS} (milliseconds), ` +
    `below statement_timeout (${STATEMENT_TIMEOUT_MS} ms).`
  );
}

export class DbConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DbConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

function allowsLocalDefaults(env: Env): boolean {
  // R3-1: `next start` keeps an existing NODE_ENV, so NODE_ENV alone cannot rule out a production
  // build; a production build never uses the local defaults.
  return !isProductionBuild() && (env.NODE_ENV === 'test' || env.NODE_ENV === 'development');
}

/**
 * Resolves a connection string; throws without echoing any value when it is missing or malformed.
 * `env` is not the only input: the local-default fallback also depends on isProductionBuild(),
 * which reads the global `process.env.NODE_ENV` (a build-time constant in `next build` output).
 */
export function resolveDatabaseUrl(name: DatabaseUrlName, env: Env = process.env): string {
  const value = env[name]?.trim();
  if (value) {
    if (!/^postgres(ql)?:\/\//.test(value)) {
      throw new DbConfigError(`${name} must be a postgres:// or postgresql:// connection string.`);
    }
    return value;
  }
  if (allowsLocalDefaults(env)) return LOCAL_DEFAULT_URLS[name];
  // The message names the variable and the fix only; it never echoes NODE_ENV or any value (R3-1).
  throw new DbConfigError(
    `${name} is not set. Set it to a postgres:// connection string; local defaults apply only ` +
      'outside a production build, when NODE_ENV is "test" or "development".',
  );
}

/**
 * `DB_LOCK_TIMEOUT_MS`: unset → 3000; otherwise an integer in 1..4999 (below statement_timeout).
 * Any other value (including an empty string) throws; there is no silent fallback to the default.
 */
export function readLockTimeoutMs(env: Env = process.env): number {
  const raw = env.DB_LOCK_TIMEOUT_MS;
  if (raw === undefined) return DEFAULT_LOCK_TIMEOUT_MS;
  const value = /^[1-9][0-9]*$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!isValidLockTimeoutMs(value)) {
    throw new DbConfigError(lockTimeoutRangeMessage('DB_LOCK_TIMEOUT_MS'));
  }
  return value;
}

export type DbConfig = {
  /** Runtime connection (role `app_runtime`); never the migrator or admin connection (TM-24). */
  url: string;
  lockTimeoutMs: number;
};

export function readDbConfig(env: Env = process.env): DbConfig {
  return { url: resolveDatabaseUrl('DATABASE_URL', env), lockTimeoutMs: readLockTimeoutMs(env) };
}
