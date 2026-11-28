import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, inject, it } from 'vitest';
import { appliedVersions, migrateDown, migrateUp } from '../../scripts/migrate.mjs';
import vitestConfig from '../../vitest.config';
import { adminUrl, dropLeftoverTestDatabases, TEST_DB_PREFIX } from './global-setup';
import {
  freshDb,
  openConnectionCount,
  PER_WORKER_CONNECTION_LIMIT,
  useFreshDb,
  withAdmin,
} from './helpers/db';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const db = useFreshDb();

async function databaseExists(name: string): Promise<boolean> {
  return withAdmin(async (admin) => {
    const rows = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    return rows.length === 1;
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
    const { sql } = db().client('runtime');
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
    const { sql } = db().client('migrator');
    // The template was migrated by globalSetup, so the clone starts fully applied.
    expect(await appliedVersions(sql)).toEqual(['0000']);
    expect(await migrateUp(sql)).toEqual([]);

    expect(await migrateDown(sql, { steps: 'all' })).toEqual(['0000']);
    expect(await appliedVersions(sql)).toEqual([]);
    expect(await migrateUp(sql)).toEqual(['0000']);
    expect(await migrateDown(sql)).toEqual(['0000']);
    expect(await migrateUp(sql)).toEqual(['0000']);
    expect(await appliedVersions(sql)).toEqual(['0000']);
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
      const { sql } = scratch.client('migrator');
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
      const mine = own.client('migrator').sql;
      await mine`CREATE TABLE isolation_probe (v text)`;
      await mine`INSERT INTO isolation_probe VALUES ('only here')`;

      const theirs = other.client('runtime').sql;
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
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (!key.startsWith('VITEST')) env[key] = value;
    }
    env.DATABASE_ADMIN_URL = `postgres://postgres:${password}@127.0.0.1:1/postgres`;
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
    const output = `${run.stdout}\n${run.stderr}`;
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('could not connect with DATABASE_ADMIN_URL (127.0.0.1:1');
    expect(output).toContain('docker compose up -d');
    expect(output).not.toContain(password);
    expect(output).not.toMatch(/\d+ passed/);
  }, 120_000);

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

      const { sql } = dbs[0]!.client('migrator');
      expect(await appliedVersions(sql)).toEqual(['0000']);
    } finally {
      await Promise.all(dbs.map((d) => d.drop()));
    }
  });

  it('GT-8 freshDb databases are dropped at teardown and leftovers of interrupted runs are removed', async () => {
    const temp = await freshDb();
    temp.client('runtime');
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
    const a = db().client('runtime').sql;
    const b = db().client('runtime').sql;
    const [[pa], [pb]] = await Promise.all([
      a`SELECT pg_backend_pid() AS pid`,
      b`SELECT pg_backend_pid() AS pid`,
    ]);
    expect(pa?.pid).toBeTypeOf('number');
    expect(pa?.pid).not.toBe(pb?.pid);

    const [setting] = await a`SHOW max_connections`;
    const maxConnections = Number(setting?.max_connections);
    // Every worker holds at most PER_WORKER_CONNECTION_LIMIT; globalSetup holds 1 and has
    // released it before tests start, but count it anyway.
    const worstCase = integrationMaxWorkers() * PER_WORKER_CONNECTION_LIMIT + 1;
    expect(worstCase).toBeLessThan(maxConnections);

    // The budget is enforced, not just documented.
    expect(() => db().client('runtime', { max: PER_WORKER_CONNECTION_LIMIT })).toThrow(
      'Test connection budget exceeded',
    );
    expect(openConnectionCount()).toBeLessThanOrEqual(PER_WORKER_CONNECTION_LIMIT);
  });
});
