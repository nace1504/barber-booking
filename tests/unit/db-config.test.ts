import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOCAL_MIGRATOR_URL,
  LOCAL_NODE_ENVS,
  listMigrations,
  resolveMigratorUrl,
} from '../../scripts/migrate.mjs';
import {
  DEFAULT_LOCK_TIMEOUT_MS,
  DbConfigError,
  LOCAL_DEFAULT_URLS,
  STATEMENT_TIMEOUT_MS,
  readDbConfig,
  readLockTimeoutMs,
  resolveDatabaseUrl,
  type DatabaseUrlName,
} from '../../src/server/db/config';

// R3-1: a production build is simulated by mocking build-mode.ts; by default the real function runs
// (Vitest does not replace process.env.NODE_ENV, so it reads "test" and the old behaviour applies).
const buildMode = vi.hoisted(() => ({ production: false, useReal: true }));

vi.mock('../../src/server/build-mode', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/server/build-mode')>();
  return {
    isProductionBuild: () => (buildMode.useReal ? real.isProductionBuild() : buildMode.production),
  };
});

afterEach(() => {
  buildMode.production = false;
  buildMode.useReal = true;
});

const NAMES = Object.keys(LOCAL_DEFAULT_URLS) as DatabaseUrlName[];
const SECRET = 's3cr3t-value-never-printed';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIGRATE_CLI = path.join(ROOT, 'scripts', 'migrate.mjs');
const NODE_DEV = '--node-env=development';

describe('db config', () => {
  it('TM-15 production with a missing variable throws and never falls back to local defaults', () => {
    for (const name of NAMES) {
      expect(() => resolveDatabaseUrl(name, { NODE_ENV: 'production' })).toThrow(DbConfigError);
      expect(() => resolveDatabaseUrl(name, { NODE_ENV: 'production', [name]: '  ' })).toThrow(
        `${name} is not set`,
      );
    }
    // Unset NODE_ENV is treated like production: no implicit defaults.
    expect(() => resolveDatabaseUrl('DATABASE_URL', {})).toThrow(DbConfigError);
    expect(() => readDbConfig({ NODE_ENV: 'production' })).toThrow('DATABASE_URL is not set');
  });

  it('TM-15 test and development fall back to the local compose container defaults', () => {
    for (const nodeEnv of ['test', 'development']) {
      for (const name of NAMES) {
        const url = resolveDatabaseUrl(name, { NODE_ENV: nodeEnv });
        expect(url).toBe(LOCAL_DEFAULT_URLS[name]);
        expect(new URL(url).hostname).toBe('localhost');
      }
    }
    expect(new URL(LOCAL_DEFAULT_URLS.DATABASE_URL).username).toBe('app_runtime');
    expect(new URL(LOCAL_DEFAULT_URLS.DATABASE_MIGRATOR_URL).username).toBe('app_migrator');
  });

  it('R3-1 production build: a missing variable always throws, whatever NODE_ENV is at run time', () => {
    buildMode.useReal = false;
    buildMode.production = true;
    const SENTINEL = 'nodeenv-sentinel-r3-1';
    const nodeEnvs = ['development', 'test', 'production', '', undefined, SENTINEL];
    for (const nodeEnv of nodeEnvs) {
      const env = nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv };
      for (const name of NAMES) {
        const where = `NODE_ENV=${String(nodeEnv)}, ${name}`;
        let result: unknown;
        try {
          result = resolveDatabaseUrl(name, env);
        } catch (error) {
          result = error;
        }
        expect(result, where).toBeInstanceOf(DbConfigError);
        expect(Object.values(LOCAL_DEFAULT_URLS), where).not.toContain(result);
        const message = (result as Error).message;
        expect(message, where).toContain(`${name} is not set`);
        expect(message, where).not.toContain(SENTINEL);
        expect(message, where).not.toContain('local-dev-only');
      }
      expect(() => readDbConfig(env)).toThrow(DbConfigError);
    }
  });

  it('R3-1 outside a production build the NODE_ENV allowlist decides, as before', () => {
    buildMode.useReal = false;
    buildMode.production = false;
    const SENTINEL = 'nodeenv-sentinel-r3-1';
    for (const nodeEnv of ['test', 'development', 'production', SENTINEL, '', undefined]) {
      const allowed = nodeEnv === 'test' || nodeEnv === 'development';
      const env = nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv };
      for (const name of NAMES) {
        const where = `NODE_ENV=${String(nodeEnv)}, ${name}`;
        if (allowed) {
          expect(resolveDatabaseUrl(name, env), where).toBe(LOCAL_DEFAULT_URLS[name]);
          continue;
        }
        expect(() => resolveDatabaseUrl(name, env), where).toThrow(DbConfigError);
        expect(() => resolveDatabaseUrl(name, env), where).not.toThrow(SENTINEL);
      }
    }
  });

  it('TM-15 a set variable always wins over the defaults', () => {
    const url = 'postgres://app_runtime:x@db.internal:6543/barber';
    for (const nodeEnv of ['production', 'test', 'development']) {
      expect(resolveDatabaseUrl('DATABASE_URL', { NODE_ENV: nodeEnv, DATABASE_URL: url })).toBe(
        url,
      );
    }
    expect(readDbConfig({ NODE_ENV: 'production', DATABASE_URL: url })).toEqual({
      url,
      lockTimeoutMs: DEFAULT_LOCK_TIMEOUT_MS,
    });
  });

  it('TM-15 error messages never contain the connection string', () => {
    const bad = `mysql://user:${SECRET}@host/db`;
    const errors: unknown[] = [];
    for (const nodeEnv of ['production', 'test']) {
      try {
        resolveDatabaseUrl('DATABASE_URL', { NODE_ENV: nodeEnv, DATABASE_URL: bad });
      } catch (error) {
        errors.push(error);
      }
    }
    try {
      resolveDatabaseUrl('DATABASE_ADMIN_URL', { NODE_ENV: 'production' });
    } catch (error) {
      errors.push(error);
    }
    expect(errors).toHaveLength(3);
    for (const error of errors) {
      expect(error).toBeInstanceOf(DbConfigError);
      expect(String((error as Error).message)).not.toContain(SECRET);
      expect(String((error as Error).message)).not.toContain('mysql://');
    }
  });

  it('TM-15 DB_LOCK_TIMEOUT_MS defaults to 3000 and accepts only integers below statement_timeout', () => {
    expect(STATEMENT_TIMEOUT_MS).toBe(5000);
    expect(readLockTimeoutMs({})).toBe(3000);
    expect(readLockTimeoutMs({ DB_LOCK_TIMEOUT_MS: '200' })).toBe(200);
    expect(readLockTimeoutMs({ DB_LOCK_TIMEOUT_MS: '1' })).toBe(1);
    expect(readLockTimeoutMs({ DB_LOCK_TIMEOUT_MS: '4999' })).toBe(4999);
    const message =
      'DB_LOCK_TIMEOUT_MS must be an integer from 1 to 4999 (milliseconds), ' +
      'below statement_timeout (5000 ms).';
    for (const bad of ['5000', '6000', '0', '-1', '-5', '1.5', 'abc', '1e3', '', '  ']) {
      expect(() => readLockTimeoutMs({ DB_LOCK_TIMEOUT_MS: bad })).toThrow(DbConfigError);
      expect(() => readLockTimeoutMs({ DB_LOCK_TIMEOUT_MS: bad })).toThrow(message);
    }
    // The message never echoes another variable's value.
    try {
      readDbConfig({
        NODE_ENV: 'test',
        DATABASE_URL: `postgres://u:${SECRET}@h/db`,
        DB_LOCK_TIMEOUT_MS: 'x',
      });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toBe(message);
    }
  });

  it('TM-24 migrate.mjs uses DATABASE_MIGRATOR_URL and its local default only with --local', () => {
    expect(LOCAL_MIGRATOR_URL).toBe(LOCAL_DEFAULT_URLS.DATABASE_MIGRATOR_URL);
    const url = 'postgres://app_migrator:x@db.internal/barber';
    // Without --local the variable is required whatever NODE_ENV is, as before.
    for (const nodeEnv of ['development', 'test', 'production', '', undefined]) {
      const env = nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv };
      expect(resolveMigratorUrl({ ...env, DATABASE_MIGRATOR_URL: url }, { local: false })).toBe(
        url,
      );
      expect(() => resolveMigratorUrl(env, { local: false })).toThrow(
        'DATABASE_MIGRATOR_URL is not set',
      );
    }
    expect(resolveMigratorUrl({ NODE_ENV: 'development' }, { local: true })).toBe(
      LOCAL_MIGRATOR_URL,
    );
  });

  it('R4-G1 migrate.mjs --local follows the NODE_ENV allowlist {development, test}', () => {
    expect(LOCAL_NODE_ENVS).toEqual(['development', 'test']);
    const SENTINEL = 'nodeenv-sentinel-r4-g1';
    const url = 'postgres://app_migrator:x@db.internal/barber';
    const refusal = '--local is allowed only when NODE_ENV is exactly "development" or "test"';
    // [NODE_ENV (undefined = unset), --node-env value, accepted]
    const table: [string | undefined, string | undefined, boolean][] = [
      ['development', undefined, true],
      ['test', undefined, true],
      [undefined, 'development', true],
      [undefined, 'test', true],
      [undefined, undefined, false],
      ['', undefined, false],
      ['', 'development', false],
      ['production', undefined, false],
      ['production', 'development', false],
      ['production', 'test', false],
      ['Development', undefined, false],
      [' development', undefined, false],
      [SENTINEL, undefined, false],
      [SENTINEL, 'development', false],
    ];
    for (const [nodeEnv, assumedNodeEnv, accepted] of table) {
      const where = `NODE_ENV=${JSON.stringify(nodeEnv)}, --node-env=${String(assumedNodeEnv)}`;
      const env = nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv };
      for (const withUrl of [false, true]) {
        const fullEnv = withUrl ? { ...env, DATABASE_MIGRATOR_URL: url } : env;
        const resolve = () => resolveMigratorUrl(fullEnv, { local: true, assumedNodeEnv });
        if (accepted && !withUrl) {
          expect(resolve(), where).toBe(LOCAL_MIGRATOR_URL);
          continue;
        }
        if (accepted) {
          // R5-G1: allowed NODE_ENV but DATABASE_MIGRATOR_URL set → refused (next test).
          expect(resolve, where).toThrow(
            '--local cannot be used while DATABASE_MIGRATOR_URL is set',
          );
          continue;
        }
        // Refused even when DATABASE_MIGRATOR_URL is set; the message never echoes NODE_ENV.
        let error: unknown;
        try {
          resolve();
        } catch (caught) {
          error = caught;
        }
        expect(error, where).toBeInstanceOf(Error);
        expect((error as Error).message, where).toContain(refusal);
        expect((error as Error).message, where).not.toContain(SENTINEL);
      }
    }
  });

  it('R5-G1 --local with DATABASE_MIGRATOR_URL set is refused, naming the variable only', () => {
    const SENTINEL = 'sentinel-r5-g1-migrator-password';
    const url = `postgres://app_migrator:${SENTINEL}@db.internal/barber`;
    for (const nodeEnv of ['development', 'test']) {
      let error: unknown;
      try {
        resolveMigratorUrl({ NODE_ENV: nodeEnv, DATABASE_MIGRATOR_URL: url }, { local: true });
      } catch (caught) {
        error = caught;
      }
      expect(error, nodeEnv).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        '--local cannot be used while DATABASE_MIGRATOR_URL is set: unset DATABASE_MIGRATOR_URL ' +
          'to use the local database, or run without --local to use DATABASE_MIGRATOR_URL.',
      );
      expect((error as Error).message).not.toContain(SENTINEL);
    }
    // Empty or blank counts as unset (same rule as without --local): the local default.
    for (const blank of ['', '  ']) {
      expect(
        resolveMigratorUrl({ NODE_ENV: 'test', DATABASE_MIGRATOR_URL: blank }, { local: true }),
      ).toBe(LOCAL_MIGRATOR_URL);
    }
    // Without --local the variable is used as before.
    expect(resolveMigratorUrl({ DATABASE_MIGRATOR_URL: url }, { local: false })).toBe(url);
  });

  it('R5-G1 the migrate CLI exits 1 on --local with DATABASE_MIGRATOR_URL set, before connecting', () => {
    const SENTINEL = 'sentinel-r5-g1-cli-password';
    type Env = Record<string, string | undefined>;
    const base: Env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) => k !== 'NODE_ENV' && k !== 'DATABASE_MIGRATOR_URL',
      ),
    );
    // Port 1 is closed: a connection attempt would end with another error than the refusal.
    const url = `postgres://app_migrator:${SENTINEL}@127.0.0.1:1/barber`;
    for (const [where, env, flags] of [
      ['NODE_ENV=development', { ...base, NODE_ENV: 'development' }, ['--local']],
      ['--node-env=development', base, ['--local', NODE_DEV]],
    ] as [string, Env, string[]][]) {
      const run = spawnSync(process.execPath, [MIGRATE_CLI, 'up', ...flags], {
        env: { ...env, DATABASE_MIGRATOR_URL: url } as unknown as NodeJS.ProcessEnv,
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(run.status, where).toBe(1);
      expect(run.stderr, where).toContain(
        'migrate: --local cannot be used while DATABASE_MIGRATOR_URL is set',
      );
      expect(run.stderr + run.stdout, where).not.toContain(SENTINEL);
      expect(run.stdout, where).toBe('');
    }
  });

  it('R4-G1 the migrate CLI refuses --local with NODE_ENV=production or unset before connecting', () => {
    const SENTINEL = 'sentinel-r4-g1-migrator-password';
    // Cast: Next.js types declare NODE_ENV as required in ProcessEnv; these cases need it unset.
    type Env = Record<string, string | undefined>;
    const asProcessEnv = (env: Env) => env as NodeJS.ProcessEnv;
    const base: Env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) => k !== 'NODE_ENV' && k !== 'DATABASE_MIGRATOR_URL',
      ),
    );
    // Port 1 is closed: had the CLI tried to connect, the error would not be the refusal below.
    const url = `postgres://app_migrator:${SENTINEL}@127.0.0.1:1/barber`;
    const runs: [string, Env, string[]][] = [
      ['production', { ...base, NODE_ENV: 'production' }, ['--local']],
      ['production + --node-env', { ...base, NODE_ENV: 'production' }, ['--local', NODE_DEV]],
      [
        'production + URL',
        { ...base, NODE_ENV: 'production', DATABASE_MIGRATOR_URL: url },
        ['--local', NODE_DEV],
      ],
      ['unset', base, ['--local']],
    ];
    for (const [where, env, flags] of runs) {
      const run = spawnSync(process.execPath, [MIGRATE_CLI, 'status', ...flags], {
        env: asProcessEnv(env),
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(run.status, where).toBe(1);
      expect(run.stderr, where).toContain('--local is allowed only when NODE_ENV is exactly');
      expect(run.stderr, where).not.toContain(SENTINEL);
      expect(run.stdout, where).toBe('');
    }
    // An unknown --node-env value is a usage error.
    const bad = spawnSync(process.execPath, [MIGRATE_CLI, 'status', '--local', '--node-env=prod'], {
      env: asProcessEnv(base),
      encoding: 'utf8',
      timeout: 20_000,
    });
    expect(bad.status).toBe(2);
  });

  it('R5-G5 the migrate CLI rejects --node-env without --local as a usage error (exit 2)', () => {
    type Env = Record<string, string | undefined>;
    const base: Env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) => k !== 'NODE_ENV' && k !== 'DATABASE_MIGRATOR_URL',
      ),
    );
    for (const flags of [[NODE_DEV], ['--node-env=test'], ['--all', NODE_DEV]]) {
      const run = spawnSync(process.execPath, [MIGRATE_CLI, 'status', ...flags], {
        env: base as unknown as NodeJS.ProcessEnv,
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(run.status, flags.join(' ')).toBe(2);
      expect(run.stderr).toContain('Usage: node scripts/migrate.mjs');
      expect(run.stdout).toBe('');
    }
  });

  it('R4-G1 npm db:migrate scripts pass --local with --node-env=development', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['db:migrate']).toBe(`node scripts/migrate.mjs up --local ${NODE_DEV}`);
    expect(pkg.scripts['db:migrate:down']).toBe(
      `node scripts/migrate.mjs down --local ${NODE_DEV}`,
    );
  });

  it('T004 migrations directory holds paired up/down files starting with 0000_init', () => {
    const migrations = listMigrations();
    expect(migrations[0]).toMatchObject({ version: '0000', name: 'init' });
    for (const m of migrations) {
      expect(m.upPath).toMatch(/\.up\.sql$/);
      expect(m.downPath).toMatch(/\.down\.sql$/);
    }
  });
});
