import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_MIGRATOR_URL, listMigrations, resolveMigratorUrl } from '../../scripts/migrate.mjs';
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
    for (const nodeEnv of ['test', 'development']) {
      for (const name of NAMES) {
        expect(resolveDatabaseUrl(name, { NODE_ENV: nodeEnv })).toBe(LOCAL_DEFAULT_URLS[name]);
      }
    }
    const SENTINEL = 'nodeenv-sentinel-r3-1';
    for (const env of [{ NODE_ENV: 'production' }, { NODE_ENV: SENTINEL }, { NODE_ENV: '' }, {}]) {
      for (const name of NAMES) {
        expect(() => resolveDatabaseUrl(name, env)).toThrow(DbConfigError);
        try {
          resolveDatabaseUrl(name, env);
        } catch (error) {
          expect((error as Error).message).not.toContain(SENTINEL);
        }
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

  it('TM-24 migrate.mjs uses DATABASE_MIGRATOR_URL and its local default only with --local outside production', () => {
    expect(LOCAL_MIGRATOR_URL).toBe(LOCAL_DEFAULT_URLS.DATABASE_MIGRATOR_URL);
    const url = 'postgres://app_migrator:x@db.internal/barber';
    expect(resolveMigratorUrl({ DATABASE_MIGRATOR_URL: url }, { local: false })).toBe(url);
    expect(resolveMigratorUrl({}, { local: true })).toBe(LOCAL_MIGRATOR_URL);
    expect(() => resolveMigratorUrl({}, { local: false })).toThrow(
      'DATABASE_MIGRATOR_URL is not set',
    );
    expect(() => resolveMigratorUrl({ NODE_ENV: 'production' }, { local: true })).toThrow(
      'DATABASE_MIGRATOR_URL is not set',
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
