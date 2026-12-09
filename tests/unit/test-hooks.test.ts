// T010: testHooks (TH-1 unit part, TM-06, RP-11); base for the race test conventions.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testHooks, testHooksEnabled, type HookContext } from '../../src/server/test-hooks';

const call = { op: 'renameBarber', callTag: 'A' };

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('TEST_HOOKS', '1');
});

afterEach(() => {
  testHooks.reset();
  vi.unstubAllEnvs();
});

describe('testHooks', () => {
  it('TH-1 run is no-op in production even with TEST_HOOKS=1', async () => {
    const fn = vi.fn();
    testHooks.register('afterResolveBeforeLock', fn);
    testHooks.enableSkipVersionCheck();
    vi.stubEnv('NODE_ENV', 'production');
    expect(testHooksEnabled()).toBe(false);
    await testHooks.run('afterResolveBeforeLock', call);
    await testHooks.run('onTxAttempt', call);
    expect(fn).not.toHaveBeenCalled();
    expect(testHooks.attemptCount(call)).toBe(0);
    expect(testHooks.skipVersionCheck(call)).toBe(false);
  });

  it('TH-1 no-op in test without TEST_HOOKS (or with a value other than "1")', async () => {
    const fn = vi.fn();
    testHooks.register('betweenCheckAndWrite', fn);
    for (const value of [undefined, '', '0', 'true']) {
      vi.stubEnv('TEST_HOOKS', value);
      await testHooks.run('betweenCheckAndWrite', call);
    }
    // NODE_ENV other than "test" also disables hooks.
    vi.stubEnv('TEST_HOOKS', '1');
    vi.stubEnv('NODE_ENV', 'development');
    await testHooks.run('betweenCheckAndWrite', call);
    expect(fn).not.toHaveBeenCalled();
  });

  it('TH-1 allowlist: enabled only for NODE_ENV exactly "test" and TEST_HOOKS exactly "1"', () => {
    expect(testHooksEnabled({ NODE_ENV: 'test', TEST_HOOKS: '1' })).toBe(true);
    for (const nodeEnv of ['Test', 'TEST', 'test ', 'development', 'prod', 'Production', '']) {
      expect(testHooksEnabled({ NODE_ENV: nodeEnv, TEST_HOOKS: '1' }), nodeEnv).toBe(false);
    }
    expect(testHooksEnabled({ TEST_HOOKS: '1' })).toBe(false);
    for (const flag of ['1 ', ' 1', '01', 'true', '']) {
      expect(testHooksEnabled({ NODE_ENV: 'test', TEST_HOOKS: flag }), flag).toBe(false);
    }
  });

  it('runs registered hook in test with TEST_HOOKS=1', async () => {
    const fn = vi.fn();
    testHooks.register('betweenDeleteAndInsert', fn);
    await testHooks.run('betweenDeleteAndInsert', call);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith({ name: 'betweenDeleteAndInsert', ...call });
    // A hook of another name is not called.
    await testHooks.run('betweenCheckAndWrite', call);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('async hook is awaited (caller waits until hook resolves)', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    testHooks.register('afterResolveBeforeLock', async () => {
      order.push('hook start');
      await gate;
      order.push('hook end');
    });
    const running = testHooks.run('afterResolveBeforeLock', call).then(() => order.push('caller'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual(['hook start']);
    release();
    await running;
    expect(order).toEqual(['hook start', 'hook end', 'caller']);
  });

  it('hook receives op name and callTag, and a hook registered for one callTag does not fire for another', async () => {
    const seen: HookContext[] = [];
    testHooks.register('afterResolveBeforeLock', (ctx) => void seen.push(ctx), { callTag: 'A' });
    const opOnly = vi.fn();
    testHooks.register('afterResolveBeforeLock', opOnly, { op: 'deleteBarber' });
    await testHooks.run('afterResolveBeforeLock', { op: 'renameBarber', callTag: 'A' });
    await testHooks.run('afterResolveBeforeLock', { op: 'renameBarber', callTag: 'B' });
    await testHooks.run('afterResolveBeforeLock', { op: 'renameBarber' });
    expect(seen).toEqual([{ name: 'afterResolveBeforeLock', op: 'renameBarber', callTag: 'A' }]);
    expect(opOnly).not.toHaveBeenCalled();
    await testHooks.run('afterResolveBeforeLock', { op: 'deleteBarber', callTag: 'B' });
    expect(opOnly).toHaveBeenCalledWith({
      name: 'afterResolveBeforeLock',
      op: 'deleteBarber',
      callTag: 'B',
    });
  });

  it('VC-11 onTxAttempt counts attempts per op and callTag', async () => {
    for (let i = 0; i < 3; i += 1) await testHooks.run('onTxAttempt', call);
    await testHooks.run('onTxAttempt', { op: 'renameBarber', callTag: 'B' });
    expect(testHooks.attemptCount(call)).toBe(3);
    expect(testHooks.attemptCount({ op: 'renameBarber', callTag: 'B' })).toBe(1);
    expect(testHooks.attemptCount({ op: 'deleteBarber' })).toBe(0);
  });

  it('reset() removes all hooks and counters', async () => {
    const fn = vi.fn();
    testHooks.register('onTxAttempt', fn);
    testHooks.enableSkipVersionCheck();
    await testHooks.run('onTxAttempt', call);
    expect(testHooks.attemptCount(call)).toBe(1);
    testHooks.reset();
    expect(testHooks.attemptCount(call)).toBe(0);
    expect(testHooks.skipVersionCheck(call)).toBe(false);
    await testHooks.run('onTxAttempt', call);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('skipVersionCheck is false unless registered', () => {
    expect(testHooks.skipVersionCheck(call)).toBe(false);
    testHooks.enableSkipVersionCheck({ callTag: 'A' });
    expect(testHooks.skipVersionCheck(call)).toBe(true);
    expect(testHooks.skipVersionCheck({ op: 'renameBarber', callTag: 'B' })).toBe(false);
    vi.stubEnv('TEST_HOOKS', undefined);
    expect(testHooks.skipVersionCheck(call)).toBe(false);
  });
});
