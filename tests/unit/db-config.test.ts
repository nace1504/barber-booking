import { describe, expect, it } from 'vitest';
import { LOCAL_MIGRATOR_URL, listMigrations, resolveMigratorUrl } from '../../scripts/migrate.mjs';
import {
  DEFAULT_LOCK_TIMEOUT_MS,
  DbConfigError,
  LOCAL_DEFAULT_URLS,
  readDbConfig,
  readLockTimeoutMs,
  resolveDatabaseUrl,
  type DatabaseUrlName,
} from '../../src/server/db/config';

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

  it('TM-15 DB_LOCK_TIMEOUT_MS defaults to 3000 and rejects non-positive integers', () => {
    expect(readLockTimeoutMs({})).toBe(3000);
    expect(readLockTimeoutMs({ DB_LOCK_TIMEOUT_MS: '200' })).toBe(200);
    for (const bad of ['0', '-5', '1.5', 'abc', '1e3']) {
      expect(() => readLockTimeoutMs({ DB_LOCK_TIMEOUT_MS: bad })).toThrow(DbConfigError);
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
