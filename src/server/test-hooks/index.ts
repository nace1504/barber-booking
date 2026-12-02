// Test-only hooks (plan F1 "Cờ chỉ dành cho dev/test", TM-06, RP-11). Every call site goes through
// this module; everything is a no-op unless NODE_ENV === 'test' AND TEST_HOOKS === '1', checked
// on every call, and always a no-op in a `next build` output whatever NODE_ENV is at run time
// (R2-1, build-mode.ts). Production startup additionally refuses these flags (runtime-config.ts).
import { isProductionBuild } from '../build-mode';

/**
 * - afterResolveBeforeLock: entity found, lock not taken yet (VC-8 (4), barrier of race tests).
 * - betweenCheckAndWrite / betweenDeleteAndInsert: delay inside the locked section (NFR-007).
 * - onTxAttempt: called once per transaction attempt; attempts are counted (VC-11).
 */
export type HookName =
  'afterResolveBeforeLock' | 'betweenCheckAndWrite' | 'betweenDeleteAndInsert' | 'onTxAttempt';

/** Identifies the call: `op` is the write function name, `callTag` the tag passed by a test. */
export type HookCall = { op: string; callTag?: string | undefined };
export type HookContext = HookCall & { name: HookName };
export type HookFn = (context: HookContext) => void | Promise<void>;
/** Restricts a hook to one function and/or one call tag; omitted fields match anything. */
export type HookFilter = { op?: string; callTag?: string };

type Env = Readonly<Record<string, string | undefined>>;

/** Never true in a `next build` output; otherwise NODE_ENV exactly "test" and TEST_HOOKS "1". */
export function testHooksEnabled(env: Env = process.env): boolean {
  if (isProductionBuild()) return false;
  return env.NODE_ENV === 'test' && env.TEST_HOOKS === '1';
}

type Registration = { name: HookName; filter: HookFilter; fn: HookFn };

let registrations: Registration[] = [];
let skipVersionFilters: HookFilter[] = [];
let attempts = new Map<string, number>();

function matches(filter: HookFilter, call: HookCall): boolean {
  return (
    (filter.op === undefined || filter.op === call.op) &&
    (filter.callTag === undefined || filter.callTag === call.callTag)
  );
}

const attemptKey = (call: HookCall) => JSON.stringify([call.op, call.callTag ?? null]);

export const testHooks = {
  /** Registers a hook. Registering is harmless when hooks are disabled: run() never calls it. */
  register(name: HookName, fn: HookFn, filter: HookFilter = {}): void {
    registrations.push({ name, filter, fn });
  },

  /** Runs the matching hooks in registration order, awaiting each one. No-op when disabled. */
  async run(name: HookName, call: HookCall): Promise<void> {
    if (!testHooksEnabled()) return;
    if (name === 'onTxAttempt') {
      const key = attemptKey(call);
      attempts.set(key, (attempts.get(key) ?? 0) + 1);
    }
    for (const r of registrations.filter((x) => x.name === name && matches(x.filter, call))) {
      await r.fn({ ...call, name });
    }
  },

  /** Number of onTxAttempt calls seen for this function and call tag. */
  attemptCount(call: HookCall): number {
    return attempts.get(attemptKey(call)) ?? 0;
  },

  /**
   * Makes skipVersionCheck() return true for matching calls (NFR-007 (c2)). Only declared here;
   * the version helper that consults it belongs to T011.
   */
  enableSkipVersionCheck(filter: HookFilter = {}): void {
    skipVersionFilters.push(filter);
  },

  /** False unless hooks are enabled and enableSkipVersionCheck matched this call. */
  skipVersionCheck(call: HookCall): boolean {
    if (!testHooksEnabled()) return false;
    return skipVersionFilters.some((filter) => matches(filter, call));
  },

  /** Removes every hook, skip flag and counter (call from afterEach). */
  reset(): void {
    registrations = [];
    skipVersionFilters = [];
    attempts = new Map();
  },
};
