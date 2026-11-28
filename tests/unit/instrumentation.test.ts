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
});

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
      expect(line).not.toContain(process.env.DATABASE_URL ?? '\u0000');
    }
  });

  it('TH-1 register() exits non-zero when NODE_ENV=production and AUTH_DEV_STUB=1', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_DEV_STUB', '1');
    await register();
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(stderr.join('')).toContain('AUTH_DEV_STUB');
  });

  it('register() passes with NODE_ENV=production and no flags', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NODE_ENV', 'production');
    await register();
    expect(assertSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).not.toHaveBeenCalled();
    expect(stderr).toEqual([]);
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
