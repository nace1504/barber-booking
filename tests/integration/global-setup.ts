// Integration test bootstrap (T004, GT-8, GT-10): creates the application roles, a template
// database migrated with scripts/migrate.mjs, and drops test databases left by interrupted runs.
// Each test file then clones the template (tests/integration/helpers/db.ts).
//
// Two runs on one machine are serialized by a session advisory lock on the admin database
// (RUN_LOCK_KEY), held by a dedicated connection for the whole run. Nothing is created or dropped
// before the lock is held; if the process dies, PostgreSQL releases the lock with the connection.
import { randomBytes } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import type { TestProject } from 'vitest/node';
import { migrateUp } from '../../scripts/migrate.mjs';
import { resolveDatabaseUrl } from '../../src/server/db/config';

declare module 'vitest' {
  export interface ProvidedContext {
    dbRunId: string;
    dbTemplate: string;
  }
}

/** Every database created by the test suite starts with this prefix. */
export const TEST_DB_PREFIX = 'bb_test_';

/**
 * Throwaway password for the test roles on local/CI containers only; not a secret. Same value as
 * docker/initdb/001-local-roles.sql so that both bootstraps agree.
 */
const TEST_ROLE_PASSWORD = 'local-dev-only';

export type AppRole = 'app_migrator' | 'app_runtime';
export const APP_ROLES: readonly AppRole[] = ['app_migrator', 'app_runtime'];

/** Session advisory lock key held by a run for its whole duration (admin database). */
export const RUN_LOCK_KEY = 7_340_003;

/** application_name of the connection holding the run lock (suffixed with the run id). */
export const RUN_LOCK_APP_NAME = 'bb-test-run-lock';

/** Default wait for the run lock; fits the 2-minute budget of scripts/check.sh. */
export const DEFAULT_RUN_LOCK_TIMEOUT_MS = 120_000;

/**
 * Test-only override of the run lock wait (milliseconds), so that tests of the concurrent-run case
 * do not wait two minutes. Not an application setting.
 */
export const RUN_LOCK_TIMEOUT_ENV = 'BB_TEST_RUN_LOCK_TIMEOUT_MS';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const DB_NAME = /^[a-z0-9_]{1,63}$/;

/**
 * Admin connection string for tests. Refuses non-local hosts: setup creates roles with a known
 * password and drops databases, which must never happen on a shared or real server.
 */
export function adminUrl(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const url = resolveDatabaseUrl('DATABASE_ADMIN_URL', env);
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error('DATABASE_ADMIN_URL is not a valid URL.');
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      'DATABASE_ADMIN_URL must point to a local throwaway database (localhost or 127.0.0.1).',
    );
  }
  return url;
}

function describeTarget(url: string): string {
  const parsed = new URL(url);
  return `${parsed.hostname}:${parsed.port || '5432'}`;
}

/**
 * Opens an admin pool and proves it works. Fails loudly (never skips, POLICIES P5) with a hint,
 * without echoing the connection string or its password.
 */
export async function connectAdmin(
  url: string,
  max = 1,
  options: postgres.Options<Record<string, never>> = {},
): Promise<Sql> {
  const sql = postgres(url, {
    connect_timeout: 5,
    onnotice: () => {},
    connection: { application_name: 'bb-test-admin' },
    ...options,
    max,
  });
  try {
    await sql`SELECT 1`;
    return sql;
  } catch (error) {
    await sql.end({ timeout: 1 }).catch(() => {});
    const code = (error as { code?: unknown }).code;
    throw new Error(
      `Integration tests need a running PostgreSQL 17 but could not connect with ` +
        `DATABASE_ADMIN_URL (${describeTarget(url)}, error ${String(code ?? 'unknown')}). ` +
        'Start the local database with `docker compose up -d` (or `npm run db:up`), ' +
        'or check DATABASE_ADMIN_URL.',
      // postgres.js errors carry host/port/user but never the password or the URL.
      { cause: error },
    );
  }
}

export function readRunLockTimeoutMs(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const raw = env[RUN_LOCK_TIMEOUT_ENV]?.trim();
  if (!raw) return DEFAULT_RUN_LOCK_TIMEOUT_MS;
  if (!/^[1-9][0-9]*$/.test(raw)) {
    throw new Error(`${RUN_LOCK_TIMEOUT_ENV} must be a positive integer (milliseconds).`);
  }
  return Number(raw);
}

export class RunLockBusyError extends Error {
  constructor(timeoutMs: number) {
    super(
      `Đang có lượt check khác chạy (bash scripts/check.sh hoặc npm run test:integration) trên ` +
        `cùng DB quản trị; đã chờ ${Math.round(timeoutMs / 1000)} s mà chưa lấy được khóa. ` +
        'Hãy chờ lượt kia xong rồi chạy lại. Lượt này không tạo hay xóa DB test nào.',
    );
    this.name = 'RunLockBusyError';
  }
}

export type RunLock = {
  /** Releases the lock and closes its dedicated connection. Safe to call twice. */
  release(): Promise<void>;
};

/**
 * Takes the session advisory lock `key` on a dedicated admin connection, waiting at most
 * `timeoutMs` (server-side `lock_timeout`, no polling). Throws RunLockBusyError on timeout.
 * The connection never expires on its own (`max_lifetime`/`idle_timeout` off), so the lock is
 * held until release() or until the process dies.
 */
export async function acquireRunLock(
  url: string,
  { timeoutMs, key = RUN_LOCK_KEY, runId }: { timeoutMs: number; key?: number; runId?: string },
): Promise<RunLock> {
  const holder = await connectAdmin(url, 1, {
    max_lifetime: null,
    idle_timeout: null,
    // The run id in application_name lets tests tell which run holds the lock.
    connection: { application_name: runId ? `${RUN_LOCK_APP_NAME}:${runId}` : RUN_LOCK_APP_NAME },
  });
  try {
    await holder.unsafe(`SET lock_timeout = ${Math.trunc(timeoutMs)}`);
    await holder`SELECT pg_advisory_lock(${key})`;
    await holder`SET lock_timeout = 0`;
  } catch (error) {
    await holder.end({ timeout: 1 }).catch(() => {});
    if ((error as { code?: unknown }).code === '55P03') throw new RunLockBusyError(timeoutMs);
    throw error;
  }
  let released = false;
  return {
    async release() {
      if (released) return;
      released = true;
      try {
        await holder`SELECT pg_advisory_unlock(${key})`;
      } finally {
        await holder.end({ timeout: 5 });
      }
    },
  };
}

/** Connection string for an application role on a given database, on the admin's server. */
export function roleUrl(baseUrl: string, role: AppRole, database: string): string {
  const url = new URL(baseUrl);
  url.username = role;
  url.password = TEST_ROLE_PASSWORD;
  url.pathname = `/${database}`;
  return url.toString();
}

function assertDbName(name: string): string {
  if (!DB_NAME.test(name)) throw new Error(`Unsafe test database name: ${name}`);
  return name;
}

export async function dropDatabase(admin: Sql, name: string): Promise<void> {
  assertDbName(name);
  const [row] = await admin`SELECT datistemplate FROM pg_database WHERE datname = ${name}`;
  if (row?.datistemplate) await admin.unsafe(`ALTER DATABASE ${name} WITH IS_TEMPLATE false`);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
}

/** Drops every test database that does not belong to the given run (left by interrupted runs). */
export async function dropLeftoverTestDatabases(
  admin: Sql,
  currentRunId: string,
): Promise<string[]> {
  const rows = await admin`
    SELECT datname FROM pg_database
    WHERE datname LIKE ${'bb\\_test\\_%'} AND datname NOT LIKE ${`bb\\_test\\_${currentRunId}\\_%`}
    ORDER BY datname`;
  const names = rows.map((r) => String(r.datname));
  for (const name of names) await dropDatabase(admin, name);
  return names;
}

async function dropRunDatabases(admin: Sql, runId: string): Promise<void> {
  const rows = await admin`
    SELECT datname FROM pg_database WHERE datname LIKE ${`bb\\_test\\_${runId}\\_%`}`;
  for (const r of rows) await dropDatabase(admin, String(r.datname));
}

async function ensureRoles(admin: Sql): Promise<void> {
  for (const role of APP_ROLES) {
    const [exists] = await admin`SELECT 1 FROM pg_roles WHERE rolname = ${role}`;
    const verb = exists ? 'ALTER' : 'CREATE';
    await admin.unsafe(
      `${verb} ROLE ${role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${TEST_ROLE_PASSWORD}'`,
    );
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const url = adminUrl();
  const runId = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
  const template = assertDbName(`${TEST_DB_PREFIX}${runId}_tpl`);

  // Wait for any other run first: nothing below may run before the lock is held.
  const runLock = await acquireRunLock(url, { timeoutMs: readRunLockTimeoutMs(), runId });
  try {
    await prepareTemplate(url, runId, template);
  } catch (error) {
    await runLock.release().catch(() => {});
    throw error;
  }

  project.provide('dbRunId', runId);
  project.provide('dbTemplate', template);

  return async () => {
    try {
      const teardownAdmin = await connectAdmin(url);
      try {
        await dropRunDatabases(teardownAdmin, runId);
      } finally {
        await teardownAdmin.end({ timeout: 5 });
      }
    } finally {
      await runLock.release();
    }
  };
}

/** Runs only while holding the run lock: no other run can be using test databases. */
async function prepareTemplate(url: string, runId: string, template: string): Promise<void> {
  const admin = await connectAdmin(url);
  try {
    await dropLeftoverTestDatabases(admin, runId);
    await ensureRoles(admin);
    await admin.unsafe(`CREATE DATABASE ${template} OWNER app_migrator`);
    const migrator = postgres(roleUrl(url, 'app_migrator', template), {
      max: 1,
      onnotice: () => {},
    });
    try {
      await migrateUp(migrator);
    } finally {
      await migrator.end({ timeout: 5 });
    }
    // GT-8: nobody may connect to the template, so concurrent clones never see "being accessed".
    await admin.unsafe(`ALTER DATABASE ${template} WITH ALLOW_CONNECTIONS false IS_TEMPLATE true`);
  } finally {
    await admin.end({ timeout: 5 });
  }
}
