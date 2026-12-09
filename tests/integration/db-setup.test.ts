import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, inject, it } from 'vitest';
import { appliedVersions, listMigrations, migrateDown, migrateUp } from '../../scripts/migrate.mjs';
import vitestConfig from '../../vitest.config';
import {
  acquireRunLock,
  adminUrl,
  DEFAULT_RUN_LOCK_TIMEOUT_MS,
  dropLeftoverTestDatabases,
  readRunLockTimeoutMs,
  RUN_LOCK_APP_NAME,
  RUN_LOCK_KEY,
  RUN_LOCK_TIMEOUT_ENV,
  RunLockBusyError,
  TEST_DB_PREFIX,
} from './global-setup';
import {
  freshDb,
  openConnectionCount,
  PER_WORKER_CONNECTION_LIMIT,
  useFreshDb,
  withAdmin,
} from './helpers/db';
import { schemaSnapshot } from './helpers/schema';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const db = useFreshDb();

async function databaseExists(name: string): Promise<boolean> {
  return withAdmin(async (admin) => {
    const rows = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    return rows.length === 1;
  });
}

/**
 * Runs a nested Vitest integration run (with its own globalSetup) and extra environment
 * variables. VITEST* variables of the current run are not inherited.
 */
function runNestedIntegration(extraEnv: Readonly<Record<string, string>>): {
  status: number | null;
  output: string;
} {
  // Cast: Next.js types declare NODE_ENV as required in ProcessEnv (T014).
  const env = {} as NodeJS.ProcessEnv;
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('VITEST')) env[key] = value;
  }
  Object.assign(env, extraEnv);
  const run = spawnSync(
    process.execPath,
    [
      path.join(root, 'node_modules', 'vitest', 'vitest.mjs'),
      'run',
      '--project',
      'integration',
      'tests/integration/db-setup.test.ts',
    ],
    { cwd: root, env, encoding: 'utf8', timeout: 90_000 },
  );
  return { status: run.status, output: `${run.stdout}\n${run.stderr}` };
}

/** Polls (bounded) until `check` is true: a conditional wait, not a fixed sleep. */
async function waitUntil(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('waitUntil: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

type LockRow = { granted: boolean; app: string };

/** Sessions holding or waiting for the advisory lock `key` on the admin database. */
async function advisoryLockRows(key: number): Promise<LockRow[]> {
  return withAdmin(async (admin) => {
    const rows = await admin`
      SELECT l.granted, a.application_name AS app
      FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory' AND l.classid = 0 AND l.objid = ${key} AND l.objsubid = 1
        AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
      ORDER BY l.granted DESC`;
    return rows.map((r) => ({ granted: Boolean(r.granted), app: String(r.app) }));
  });
}

/** Holders of the real run lock; other runs may be queued behind it (granted = false). */
async function runLockHolders(): Promise<string[]> {
  return (await advisoryLockRows(RUN_LOCK_KEY)).filter((r) => r.granted).map((r) => r.app);
}

async function testDatabaseNames(): Promise<string[]> {
  return withAdmin(async (admin) => {
    const rows = await admin`SELECT datname FROM pg_database WHERE datname LIKE ${'bb\\_test\\_%'}`;
    return rows.map((r) => String(r.datname));
  });
}

function integrationMaxWorkers(): number {
  const projects = (vitestConfig.test?.projects ?? []) as {
    test?: { name?: string; maxWorkers?: unknown };
  }[];
  const value = projects.find((p) => p.test?.name === 'integration')?.test?.maxWorkers;
  if (typeof value !== 'number')
    throw new Error('integration project must set a numeric maxWorkers');
  return value;
}

describe('db setup', () => {
  it('RP-3 database uses UTF-8 and lower() folds Vietnamese', async () => {
    const { sql } = db().client('runtime', { sessionLockTimeout: true });
    const [encoding] = await sql`SHOW server_encoding`;
    expect(encoding?.server_encoding).toBe('UTF8');
    const [info] = await sql`
      SELECT pg_encoding_to_char(encoding) AS enc, datcollate, datctype
      FROM pg_database WHERE datname = current_database()`;
    expect(info).toEqual({ enc: 'UTF8', datcollate: 'C.UTF-8', datctype: 'C.UTF-8' });
    const [folded] = await sql`SELECT lower('ĐÀ') AS v, lower('NGUYỄN ƯỚC') AS w`;
    expect(folded).toEqual({ v: 'đà', w: 'nguyễn ước' });
  });

  it('T004 migrations apply up then down then up cleanly', async () => {
    const scratch = await freshDb();
    try {
      const { sql } = scratch.client('migrator', { sessionLockTimeout: true });
      const all = listMigrations().map((m) => m.version);
      expect(all[0]).toBe('0000');
      // The template was migrated by globalSetup, so the clone starts fully applied.
      expect(await appliedVersions(sql)).toEqual(all);
      expect(await migrateUp(sql)).toEqual([]);
      const full = await schemaSnapshot(sql);

      expect(await migrateDown(sql, { steps: 'all' })).toEqual([...all].reverse());
      expect(await appliedVersions(sql)).toEqual([]);
      // Every down script removes what its up script created: only the runner's table is left.
      const empty = await schemaSnapshot(sql);
      expect(empty.relations).toEqual(['schema_migrations r', 'schema_migrations_pkey i']);
      expect(empty.functions).toEqual([]);
      expect(empty.triggers).toEqual([]);
      expect(empty.grants).toEqual([]);
      expect(empty.extensions).toEqual(['plpgsql']);

      expect(await migrateUp(sql)).toEqual(all);
      expect(await schemaSnapshot(sql)).toEqual(full);
      expect(await migrateDown(sql)).toEqual([all.at(-1)]);
      expect(await migrateUp(sql)).toEqual([all.at(-1)]);
      expect(await appliedVersions(sql)).toEqual(all);
      expect(await schemaSnapshot(sql)).toEqual(full);
    } finally {
      await scratch.drop();
    }
  });

  it('T004 migration runner reverts DDL and rolls back a failing migration', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'bb-migrations-'));
    const scratch = await freshDb();
    try {
      writeFileSync(
        path.join(dir, '0000_probe.up.sql'),
        'CREATE TABLE probe (id int PRIMARY KEY);\nINSERT INTO probe VALUES (1);\n',
      );
      writeFileSync(path.join(dir, '0000_probe.down.sql'), 'DROP TABLE probe;\n');
      const { sql } = scratch.client('migrator', { sessionLockTimeout: true });
      await migrateDown(sql, { steps: 'all' }); // remove the real 0000_init from the clone

      const tableExists = async () =>
        (await sql`SELECT to_regclass('public.probe') AS t`)[0]?.t !== null;
      expect(await migrateUp(sql, { dir })).toEqual(['0000']);
      expect(await tableExists()).toBe(true);
      expect(await migrateDown(sql, { dir })).toEqual(['0000']);
      expect(await tableExists()).toBe(false);
      expect(await migrateUp(sql, { dir })).toEqual(['0000']);
      expect(await tableExists()).toBe(true);

      writeFileSync(
        path.join(dir, '0001_broken.up.sql'),
        'CREATE TABLE half_done (id int);\nSELECT * FROM no_such_table;\n',
      );
      writeFileSync(path.join(dir, '0001_broken.down.sql'), 'DROP TABLE half_done;\n');
      await expect(migrateUp(sql, { dir })).rejects.toThrow(/no_such_table/);
      expect(await appliedVersions(sql)).toEqual(['0000']);
      const [half] = await sql`SELECT to_regclass('public.half_done') AS t`;
      expect(half?.t).toBeNull();
    } finally {
      await scratch.drop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('T004 each test file gets an isolated database', async () => {
    const own = db();
    const other = await freshDb();
    try {
      expect(other.name).not.toBe(own.name);
      const mine = own.client('migrator', { sessionLockTimeout: true }).sql;
      await mine`CREATE TABLE isolation_probe (v text)`;
      await mine`INSERT INTO isolation_probe VALUES ('only here')`;

      const theirs = other.client('runtime', { sessionLockTimeout: true }).sql;
      const [current] = await theirs`SELECT current_database() AS name`;
      expect(current?.name).toBe(other.name);
      const [probe] = await theirs`SELECT to_regclass('public.isolation_probe') AS t`;
      expect(probe?.t).toBeNull();
    } finally {
      await other.drop();
    }
  });

  it('T004 integration tests fail with a clear message when the admin database is unreachable (P5: red, not skipped)', () => {
    // A nested Vitest run with an unreachable DATABASE_ADMIN_URL must exit non-zero from
    // globalSetup, explain how to fix it, and never print the password.
    const password = 'not-the-real-password-7f3a';
    const run = runNestedIntegration({
      DATABASE_ADMIN_URL: `postgres://postgres:${password}@127.0.0.1:1/postgres`,
    });
    const output = run.output;
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('could not connect with DATABASE_ADMIN_URL (127.0.0.1:1');
    expect(output).toContain('docker compose up -d');
    expect(output).not.toContain(password);
    expect(output).not.toMatch(/\d+ passed/);
  }, 120_000);

  it('T004 test database names carry the run id and the run lock is held for the whole run', async () => {
    const runId = inject('dbRunId');
    expect(runId).toMatch(/^[a-z0-9]+$/);
    expect(inject('dbTemplate')).toBe(`${TEST_DB_PREFIX}${runId}_tpl`);
    expect(db().name.startsWith(`${TEST_DB_PREFIX}${runId}_`)).toBe(true);
    expect(await runLockHolders()).toEqual([`${RUN_LOCK_APP_NAME}:${runId}`]);
  });

  it('T004 a second run waits for the run lock, then fails clearly without touching any database', async () => {
    const runId = inject('dbRunId');
    // A leftover of an older run: a run without the lock must not clean it up.
    const decoy = `${TEST_DB_PREFIX}decoy0run_leftover`;
    await withAdmin(async (admin) => {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${decoy}`);
      await admin.unsafe(`CREATE DATABASE ${decoy}`);
    });
    try {
      const run = runNestedIntegration({ [RUN_LOCK_TIMEOUT_ENV]: '1500' });
      expect(run.status, run.output).not.toBe(0);
      expect(run.output).toContain('Đang có lượt check khác chạy');
      expect(run.output).toContain('chờ lượt kia xong');
      expect(run.output).not.toContain(new URL(adminUrl()).password);
      expect(run.output).not.toMatch(/\d+ passed/);

      // Every database of this run is intact and the second run created none of its own.
      expect(await databaseExists(inject('dbTemplate'))).toBe(true);
      expect(await databaseExists(db().name)).toBe(true);
      expect(await databaseExists(decoy)).toBe(true);
      const foreign = (await testDatabaseNames()).filter(
        (name) => name !== decoy && !name.startsWith(`${TEST_DB_PREFIX}${runId}_`),
      );
      expect(foreign).toEqual([]);
      expect(await runLockHolders()).toEqual([`${RUN_LOCK_APP_NAME}:${runId}`]);
    } finally {
      await withAdmin((admin) => admin.unsafe(`DROP DATABASE IF EXISTS ${decoy}`));
    }
  }, 120_000);

  it('T004 a waiting run gets the lock once the holder releases it, and gives up after its timeout', async () => {
    // Same code path as globalSetup, on another key so the real run lock is not involved.
    const key = RUN_LOCK_KEY + 1000;
    const url = adminUrl();
    const holder = await acquireRunLock(url, { timeoutMs: 5_000, key });
    let acquired: Awaited<ReturnType<typeof acquireRunLock>> | undefined;
    try {
      await expect(acquireRunLock(url, { timeoutMs: 200, key })).rejects.toBeInstanceOf(
        RunLockBusyError,
      );

      const waiter = acquireRunLock(url, { timeoutMs: 20_000, key });
      await waitUntil(async () => (await advisoryLockRows(key)).some((row) => !row.granted));
      await holder.release();
      acquired = await waiter;
      expect((await advisoryLockRows(key)).map((r) => r.granted)).toEqual([true]);
    } finally {
      await holder.release();
      await acquired?.release();
    }
    expect(await advisoryLockRows(key)).toEqual([]);
  });

  it('T004 run lock wait defaults to 120 s and can be lowered for tests only', () => {
    expect(DEFAULT_RUN_LOCK_TIMEOUT_MS).toBe(120_000);
    expect(readRunLockTimeoutMs({})).toBe(120_000);
    expect(readRunLockTimeoutMs({ [RUN_LOCK_TIMEOUT_ENV]: '1500' })).toBe(1500);
    expect(() => readRunLockTimeoutMs({ [RUN_LOCK_TIMEOUT_ENV]: '0' })).toThrow('positive integer');
    expect(() => readRunLockTimeoutMs({ [RUN_LOCK_TIMEOUT_ENV]: 'abc' })).toThrow(
      'positive integer',
    );
  });

  it('T004 admin URL must point to a local host', () => {
    expect(() =>
      adminUrl({ NODE_ENV: 'test', DATABASE_ADMIN_URL: 'postgres://u:pw@db.example.com/x' }),
    ).toThrow('must point to a local throwaway database');
    expect(adminUrl({ NODE_ENV: 'test' })).toContain('@localhost:5432/');
  });

  it('GT-8 8 parallel freshDb() calls all succeed', async () => {
    const dbs = await Promise.all(Array.from({ length: 8 }, () => freshDb()));
    try {
      const names = dbs.map((d) => d.name);
      expect(new Set(names).size).toBe(8);
      for (const name of names) {
        expect(name.startsWith(`${TEST_DB_PREFIX}${inject('dbRunId')}_`)).toBe(true);
      }

      const rows = await withAdmin(
        (admin) => admin`SELECT datname FROM pg_database WHERE datname IN ${admin(names)}`,
      );
      expect(rows).toHaveLength(8);

      const [template] = await withAdmin(
        (admin) => admin`
          SELECT datistemplate, datallowconn FROM pg_database
          WHERE datname = ${inject('dbTemplate')}`,
      );
      expect(template).toEqual({ datistemplate: true, datallowconn: false });

      const { sql } = dbs[0]!.client('migrator', { sessionLockTimeout: true });
      expect(await appliedVersions(sql)).toEqual(listMigrations().map((m) => m.version));
    } finally {
      await Promise.all(dbs.map((d) => d.drop()));
    }
  });

  it('GT-8 freshDb databases are dropped at teardown and leftovers of interrupted runs are removed', async () => {
    const temp = await freshDb();
    temp.client('runtime', { sessionLockTimeout: true });
    expect(await databaseExists(temp.name)).toBe(true);
    await temp.drop();
    expect(await databaseExists(temp.name)).toBe(false);

    // A database left by an interrupted run (different run id) is removed by the setup cleanup;
    // databases of the current run are kept.
    const stale = `${TEST_DB_PREFIX}stale0run_leftover`;
    await withAdmin(async (admin) => {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${stale}`);
      await admin.unsafe(`CREATE DATABASE ${stale}`);
      const dropped = await dropLeftoverTestDatabases(admin, inject('dbRunId'));
      expect(dropped).toContain(stale);
      expect(dropped).not.toContain(db().name);
    });
    expect(await databaseExists(stale)).toBe(false);
    expect(await databaseExists(db().name)).toBe(true);
  });

  it('GT-8 two clients from freshDb have distinct backend pids and the suite stays below max_connections', async () => {
    const a = db().client('runtime', { sessionLockTimeout: true }).sql;
    const b = db().client('runtime', { sessionLockTimeout: true }).sql;
    const [[pa], [pb]] = await Promise.all([
      a`SELECT pg_backend_pid() AS pid`,
      b`SELECT pg_backend_pid() AS pid`,
    ]);
    expect(pa?.pid).toBeTypeOf('number');
    expect(pa?.pid).not.toBe(pb?.pid);

    const [setting] = await a`SHOW max_connections`;
    const maxConnections = Number(setting?.max_connections);
    // Every worker holds at most PER_WORKER_CONNECTION_LIMIT; globalSetup keeps 1 (the run lock)
    // and a nested run started by a test opens at most 1 while it waits for that lock.
    const worstCase = integrationMaxWorkers() * PER_WORKER_CONNECTION_LIMIT + 1 + 1;
    expect(worstCase).toBeLessThan(maxConnections);

    // The budget is enforced, not just documented.
    expect(() => db().client('runtime', { max: PER_WORKER_CONNECTION_LIMIT })).toThrow(
      'Test connection budget exceeded',
    );
    expect(openConnectionCount()).toBeLessThanOrEqual(PER_WORKER_CONNECTION_LIMIT);
  });
});
