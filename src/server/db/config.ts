// Database configuration read from environment variables (TM-15, TM-24).
// Values are never logged or included in error messages.

/**
 * Fixed connection strings for the throwaway local Docker Compose container (`docker-compose.yml`).
 * The password `local-dev-only` is NOT a secret: it only protects a container bound to 127.0.0.1
 * on a developer machine. These defaults apply only when NODE_ENV is `test` or `development`;
 * any other NODE_ENV (including production and unset) requires the variable to be set.
 */
export const LOCAL_DEFAULT_URLS = {
  DATABASE_URL: 'postgres://app_runtime:local-dev-only@localhost:5432/barber_dev',
  DATABASE_MIGRATOR_URL: 'postgres://app_migrator:local-dev-only@localhost:5432/barber_dev',
  DATABASE_ADMIN_URL: 'postgres://postgres:local-dev-only@localhost:5432/postgres',
} as const;

export type DatabaseUrlName = keyof typeof LOCAL_DEFAULT_URLS;

/** Default `lock_timeout` for write transactions (plan F1: 3 s). */
export const DEFAULT_LOCK_TIMEOUT_MS = 3000;

export class DbConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DbConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

function allowsLocalDefaults(env: Env): boolean {
  return env.NODE_ENV === 'test' || env.NODE_ENV === 'development';
}

/** Resolves a connection string; throws without echoing any value when it is missing or malformed. */
export function resolveDatabaseUrl(name: DatabaseUrlName, env: Env = process.env): string {
  const value = env[name]?.trim();
  if (value) {
    if (!/^postgres(ql)?:\/\//.test(value)) {
      throw new DbConfigError(`${name} must be a postgres:// or postgresql:// connection string.`);
    }
    return value;
  }
  if (allowsLocalDefaults(env)) return LOCAL_DEFAULT_URLS[name];
  throw new DbConfigError(
    `${name} is not set. It is required when NODE_ENV is "${env.NODE_ENV ?? '(unset)'}"; ` +
      'local defaults apply only when NODE_ENV is "test" or "development".',
  );
}

export function readLockTimeoutMs(env: Env = process.env): number {
  const raw = env.DB_LOCK_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_LOCK_TIMEOUT_MS;
  if (!/^[1-9][0-9]*$/.test(raw)) {
    throw new DbConfigError('DB_LOCK_TIMEOUT_MS must be a positive integer (milliseconds).');
  }
  return Number(raw);
}

export type DbConfig = {
  /** Runtime connection (role `app_runtime`); never the migrator or admin connection (TM-24). */
  url: string;
  lockTimeoutMs: number;
};

export function readDbConfig(env: Env = process.env): DbConfig {
  return { url: resolveDatabaseUrl('DATABASE_URL', env), lockTimeoutMs: readLockTimeoutMs(env) };
}
