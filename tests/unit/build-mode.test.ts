// R2-1 (T014, TH-1, TM-06, NFR-008): in a `next build` output the dev/test-only flags are refused
// at startup and never take effect at run time, whatever NODE_ENV is when the build is started
// (`next start` keeps an existing NODE_ENV). Vitest does not replace process.env.NODE_ENV, so the
// build mode is simulated by mocking src/server/build-mode.ts; the real function and its literal
// expression are pinned at the end of the file.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { register } from '../../src/instrumentation';
import { devStubEnabled, getActor } from '../../src/server/auth/actor';
import { UnsafeRuntimeConfigError, assertSafeRuntimeConfig } from '../../src/server/runtime-config';
import { testHooks, testHooksEnabled } from '../../src/server/test-hooks';

const buildMode = vi.hoisted(() => ({ production: false, useReal: false }));

vi.mock('../../src/server/build-mode', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/server/build-mode')>();
  return {
    isProductionBuild: () => (buildMode.useReal ? real.isProductionBuild() : buildMode.production),
  };
});

type Env = Record<string, string | undefined>;

const FLAG_CASES: [string, Env, string][] = [
  ['AUTH_DEV_STUB empty', { AUTH_DEV_STUB: '' }, 'AUTH_DEV_STUB'],
  ['AUTH_DEV_STUB=1', { AUTH_DEV_STUB: '1' }, 'AUTH_DEV_STUB'],
  ['TEST_HOOKS empty', { TEST_HOOKS: '' }, 'TEST_HOOKS'],
  ['TEST_HOOKS=1', { TEST_HOOKS: '1' }, 'TEST_HOOKS'],
];

const RUNTIME_NODE_ENVS = ['development', 'test', 'production', undefined];

function errorOf(env: Env): unknown {
  try {
    assertSafeRuntimeConfig(env);
    return undefined;
  } catch (error) {
    return error;
  }
}

beforeEach(() => {
  buildMode.production = false;
  buildMode.useReal = false;
});

afterEach(() => {
  testHooks.reset();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('production build (R2-1)', () => {
  it('TH-1 production build: any declared flag throws whatever NODE_ENV is at run time', () => {
    buildMode.production = true;
    for (const nodeEnv of RUNTIME_NODE_ENVS) {
      for (const [name, flags, flag] of FLAG_CASES) {
        const env = nodeEnv === undefined ? { ...flags } : { NODE_ENV: nodeEnv, ...flags };
        const error = errorOf(env);
        const where = `NODE_ENV=${String(nodeEnv)}, ${name}`;
        expect(error, where).toBeInstanceOf(UnsafeRuntimeConfigError);
        expect((error as Error).message, where).toContain(flag);
      }
      expect(errorOf(nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv })).toBeUndefined();
    }
  });

  it('TH-1 not a production build: the NODE_ENV allowlist alone decides (development/test pass)', () => {
    for (const nodeEnv of ['development', 'test']) {
      expect(errorOf({ NODE_ENV: nodeEnv, AUTH_DEV_STUB: '1', TEST_HOOKS: '1' })).toBeUndefined();
    }
    expect(errorOf({ NODE_ENV: 'production', TEST_HOOKS: '1' })).toBeInstanceOf(
      UnsafeRuntimeConfigError,
    );
  });

  it('TM-06 production build: the dev stub is never enabled and never reads the cookie', async () => {
    buildMode.production = true;
    const readCookie = vi.fn(() => JSON.stringify({ role: 'owner', displayName: 'Chủ' }));
    for (const nodeEnv of ['development', 'test']) {
      const env = { NODE_ENV: nodeEnv, AUTH_DEV_STUB: '1' };
      expect(devStubEnabled(env), nodeEnv).toBe(false);
      expect(await getActor({ env, readCookie }), nodeEnv).toBeNull();
    }
    expect(readCookie).not.toHaveBeenCalled();
    // Control: the same input outside a production build does enable the stub.
    buildMode.production = false;
    expect(devStubEnabled({ NODE_ENV: 'development', AUTH_DEV_STUB: '1' })).toBe(true);
    expect(await getActor({ env: { NODE_ENV: 'test', AUTH_DEV_STUB: '1' }, readCookie })).not.toBe(
      null,
    );
  });

  it('TH-1 production build: test hooks never run, even with NODE_ENV=test and TEST_HOOKS=1', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('TEST_HOOKS', '1');
    const hook = vi.fn();
    testHooks.register('afterResolveBeforeLock', hook);
    testHooks.enableSkipVersionCheck();

    buildMode.production = true;
    expect(testHooksEnabled({ NODE_ENV: 'test', TEST_HOOKS: '1' })).toBe(false);
    await testHooks.run('afterResolveBeforeLock', { op: 'x' });
    await testHooks.run('onTxAttempt', { op: 'x' });
    expect(hook).not.toHaveBeenCalled();
    expect(testHooks.attemptCount({ op: 'x' })).toBe(0);
    expect(testHooks.skipVersionCheck({ op: 'x' })).toBe(false);

    // Control: the same setup outside a production build runs the hook.
    buildMode.production = false;
    await testHooks.run('afterResolveBeforeLock', { op: 'x' });
    expect(hook).toHaveBeenCalledTimes(1);
  });

  it('TH-1 production build: register() exits non-zero with NODE_ENV=development × AUTH_DEV_STUB=1 and NODE_ENV=test × TEST_HOOKS=1', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    buildMode.production = true;
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    for (const [nodeEnv, flag] of [
      ['development', 'AUTH_DEV_STUB'],
      ['test', 'TEST_HOOKS'],
    ] as const) {
      exitSpy.mockClear();
      vi.stubEnv('AUTH_DEV_STUB', undefined);
      vi.stubEnv('TEST_HOOKS', undefined);
      vi.stubEnv('NODE_ENV', nodeEnv);
      vi.stubEnv(flag, '1');
      await register();
      expect(exitSpy, `${nodeEnv} × ${flag}`).toHaveBeenCalledWith(1);
    }
  });
});

describe('isProductionBuild (real)', () => {
  it('outside a Next bundle (Vitest) it reads NODE_ENV at run time', async () => {
    buildMode.useReal = true;
    const { isProductionBuild } = await import('../../src/server/build-mode');
    vi.stubEnv('NODE_ENV', 'test');
    expect(isProductionBuild()).toBe(false);
    vi.stubEnv('NODE_ENV', 'development');
    expect(isProductionBuild()).toBe(false);
    vi.stubEnv('NODE_ENV', 'production');
    expect(isProductionBuild()).toBe(true);
  });

  it('R2-1 keeps the literal expression that next build replaces with "production"', () => {
    const source = readFileSync(new URL('../../src/server/build-mode.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/return process\.env\.NODE_ENV === 'production';/);
  });
});
