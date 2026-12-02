// T014, TH-1 (unit part): src/instrumentation.ts register() runs assertSafeRuntimeConfig in the
// nodejs runtime before the server handles requests and exits with a non-zero code when a
// dev/test-only flag is declared outside development/test. process.exit is replaced by a spy.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { register } from '../../src/instrumentation';
import { assertSafeRuntimeConfig } from '../../src/server/runtime-config';

vi.mock('../../src/server/runtime-config', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/server/runtime-config')>();
  return { ...real, assertSafeRuntimeConfig: vi.fn(real.assertSafeRuntimeConfig) };
});

const assertSpy = vi.mocked(assertSafeRuntimeConfig);
let exitSpy: ReturnType<typeof vi.spyOn>;
let stderr: string[];

beforeEach(() => {
  exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  stderr = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    stderr.push(String(chunk));
    return true;
  });
  // Start from a known environment whatever the shell running the tests has set.
  vi.stubEnv('AUTH_DEV_STUB', undefined);
  vi.stubEnv('TEST_HOOKS', undefined);
  vi.stubEnv('DATABASE_URL', undefined);
  vi.stubEnv('DB_LOCK_TIMEOUT_MS', undefined);
});

// Syntactically valid, never connected to (startup only reads it); not a secret.
const FAKE_DATABASE_URL = 'postgres://app_runtime:not-a-secret@127.0.0.1:1/unit';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  assertSpy.mockClear();
});

describe('instrumentation register()', () => {
  it('TH-1 register() exits non-zero when NODE_ENV=production and TEST_HOOKS declared', async () => {
    for (const value of ['', '1', '0']) {
      exitSpy.mockClear();
      stderr = [];
      vi.stubEnv('NEXT_RUNTIME', 'nodejs');
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('TEST_HOOKS', value);
      await register();
      expect(exitSpy, `TEST_HOOKS=${JSON.stringify(value)}`).toHaveBeenCalledTimes(1);
      expect(exitSpy).toHaveBeenCalledWith(1);
      // One structured error line naming the flag, never a value of the environment.
      const line = stderr.join('');
      expect(line).toContain('"event":"startup.unsafe_runtime_config"');
      expect(line).toContain('TEST_HOOKS');
    }
  });

  it('TH-1 the refusal log never contains a value of the environment (long sentinel values, R2-G5)', async () => {
    const sentinels = {
      TEST_HOOKS: 'sentinel-7f3a9c2e-test-hooks-value-41d8',
      AUTH_DEV_STUB: 'sentinel-7f3a9c2e-auth-dev-stub-value-b6e0',
      DATABASE_URL: 'postgres://app:sentinel-7f3a9c2e-db-password-93c1@db.example:5432/app',
    };
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    for (const [name, value] of Object.entries(sentinels)) vi.stubEnv(name, value);
    await register();
    expect(exitSpy).toHaveBeenCalledWith(1);
    const output = stderr.join('');
    expect(output).toContain('"event":"startup.unsafe_runtime_config"');
    expect(output).toContain('AUTH_DEV_STUB, TEST_HOOKS');
    expect(output).not.toContain('sentinel-7f3a9c2e');
    for (const value of Object.values(sentinels)) expect(output).not.toContain(value);
  });

  it('TH-1 register() exits non-zero when NODE_ENV=production and AUTH_DEV_STUB=1', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_DEV_STUB', '1');
    await register();
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(stderr.join('')).toContain('AUTH_DEV_STUB');
  });

  it('register() passes with NODE_ENV=production, no flags and DATABASE_URL set', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DATABASE_URL', FAKE_DATABASE_URL);
    await register();
    expect(assertSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();
    expect(stderr).toEqual([]);
  });

  // Vitest does not replace process.env.NODE_ENV, so NODE_ENV=production here makes
  // isProductionBuild() true, as in a `next build` output.
  it('R4-G3 a production build without DATABASE_URL exits non-zero at startup', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    for (const value of [undefined, '', '   ']) {
      exitSpy.mockClear();
      stderr = [];
      vi.stubEnv('DATABASE_URL', value);
      await register();
      const where = `DATABASE_URL=${JSON.stringify(value)}`;
      expect(exitSpy, where).toHaveBeenCalledTimes(1);
      expect(exitSpy, where).toHaveBeenCalledWith(1);
      const line = stderr.join('');
      expect(line, where).toContain('"event":"startup.invalid_db_config"');
      expect(line, where).toContain('DATABASE_URL is not set');
      expect(line, where).not.toContain('local-dev-only');
    }
  });

  it('R4-G3 the DB config refusal never contains a value of the environment (sentinels)', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    const sentinel = 'sentinel-r4-g3-db-password-5e21';
    vi.stubEnv('DATABASE_URL', `mysql://app:${sentinel}@db.example:3306/app`);
    await register();
    expect(exitSpy).toHaveBeenCalledWith(1);
    const output = stderr.join('');
    expect(output).toContain('"event":"startup.invalid_db_config"');
    expect(output).toContain('DATABASE_URL');
    expect(output).not.toContain(sentinel);
    expect(output).not.toContain('mysql://');
  });

  it('R5-G7 a production build with DB_LOCK_TIMEOUT_MS=abc exits 1 at startup, logging only the variable name', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DATABASE_URL', FAKE_DATABASE_URL);
    // Sentinel-like values: neither the bad timeout nor the URL may appear in the log.
    for (const value of ['abc', 'sentinel-r5-g7-lock-timeout-9d41']) {
      exitSpy.mockClear();
      stderr = [];
      vi.stubEnv('DB_LOCK_TIMEOUT_MS', value);
      await register();
      expect(exitSpy, value).toHaveBeenCalledTimes(1);
      expect(exitSpy, value).toHaveBeenCalledWith(1);
      const output = stderr.join('');
      expect(output, value).toContain('"event":"startup.invalid_db_config"');
      expect(output, value).toContain('DB_LOCK_TIMEOUT_MS');
      expect(output, value).not.toContain(value);
      expect(output, value).not.toContain('not-a-secret');
    }
  });

  it('R4-G3 outside a production build a missing DATABASE_URL keeps the local default', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    for (const nodeEnv of ['development', 'test']) {
      vi.stubEnv('NODE_ENV', nodeEnv);
      await register();
      expect(exitSpy, nodeEnv).not.toHaveBeenCalled();
      expect(stderr, nodeEnv).toEqual([]);
    }
  });

  it('R2-5 register() skips the check only when NEXT_RUNTIME is exactly "edge" (fail closed)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TEST_HOOKS', '1');
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    await register();
    expect(assertSpy).not.toHaveBeenCalled();
    expect(exitSpy).not.toHaveBeenCalled();

    for (const runtime of [undefined, '', 'Nodejs', 'nodejs', 'Edge']) {
      assertSpy.mockClear();
      exitSpy.mockClear();
      vi.stubEnv('NEXT_RUNTIME', runtime);
      await register();
      const where = `NEXT_RUNTIME=${JSON.stringify(runtime)}`;
      expect(assertSpy, where).toHaveBeenCalledTimes(1);
      expect(exitSpy, where).toHaveBeenCalledWith(1);
    }
  });
});
