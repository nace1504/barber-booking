// Integration test bootstrap (T004, GT-8, GT-10): creates the application roles, a template
// database migrated with scripts/migrate.mjs, and drops test databases left by interrupted runs.
// Each test file then clones the template (tests/integration/helpers/db.ts).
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
export async function connectAdmin(url: string, max = 1): Promise<Sql> {
  const sql = postgres(url, {
    max,
    connect_timeout: 5,
    onnotice: () => {},
    connection: { application_name: 'bb-test-admin' },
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

  project.provide('dbRunId', runId);
  project.provide('dbTemplate', template);

  return async () => {
    const teardownAdmin = await connectAdmin(url);
    try {
      await dropRunDatabases(teardownAdmin, runId);
    } finally {
      await teardownAdmin.end({ timeout: 5 });
    }
  };
}
