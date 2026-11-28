// T010 + owner review of T010: assertSafeRuntimeConfig with an allowlist of NODE_ENV values
// (TH-1, TM-06, RP-11, NFR-008). Flags may only be declared when NODE_ENV is exactly
// "development" or "test".
import { describe, expect, it } from 'vitest';
import { UnsafeRuntimeConfigError, assertSafeRuntimeConfig } from '../../src/server/runtime-config';

/** Common prefix of every sentinel value below; it must never appear in a message (R2-G5). */
const SENTINEL = 'sentinel-5c1e8b7a';
const SECRET_URL = `postgres://app_runtime:${SENTINEL}-db-password-0f42@db.example:5432/app`;

type Env = Record<string, string | undefined>;

function errorOf(env: Env): unknown {
  try {
    assertSafeRuntimeConfig(env);
    return undefined;
  } catch (error) {
    return error;
  }
}

/** NODE_ENV values outside the allowlist; `undefined` = not set. */
const UNSAFE_NODE_ENVS: (string | undefined)[] = [
  'prod',
  'Production',
  'staging',
  '',
  undefined,
  'production',
];

const label = (nodeEnv: string | undefined) =>
  nodeEnv === undefined ? '(unset)' : JSON.stringify(nodeEnv);

/** Env with NODE_ENV only when defined, so that "unset" really has no NODE_ENV key. */
const withNodeEnv = (nodeEnv: string | undefined, rest: Env): Env =>
  nodeEnv === undefined ? { ...rest } : { NODE_ENV: nodeEnv, ...rest };

describe('assertSafeRuntimeConfig (TH-1, allowlist)', () => {
  it('TH-1 allowlist: NODE_ENV outside {development, test} × {no flag passes; AUTH_DEV_STUB "" or "1" throws; TEST_HOOKS "" or "1" throws}', () => {
    const flagCases: [string, Env, string | null][] = [
      ['no flag declared', {}, null],
      ['AUTH_DEV_STUB empty', { AUTH_DEV_STUB: '' }, 'AUTH_DEV_STUB'],
      ['AUTH_DEV_STUB=1', { AUTH_DEV_STUB: '1' }, 'AUTH_DEV_STUB'],
      ['TEST_HOOKS empty', { TEST_HOOKS: '' }, 'TEST_HOOKS'],
      ['TEST_HOOKS=1', { TEST_HOOKS: '1' }, 'TEST_HOOKS'],
    ];
    for (const nodeEnv of UNSAFE_NODE_ENVS) {
      for (const [name, flags, flag] of flagCases) {
        const env = withNodeEnv(nodeEnv, { DATABASE_URL: SECRET_URL, ...flags });
        const error = errorOf(env);
        const where = `NODE_ENV=${label(nodeEnv)}, ${name}`;
        if (flag === null) {
          expect(error, where).toBeUndefined();
        } else {
          expect(error, where).toBeInstanceOf(UnsafeRuntimeConfigError);
          expect((error as Error).message, where).toContain(flag);
        }
      }
    }
  });

  it('TH-1 allowlist: NODE_ENV exactly "development" or "test" with AUTH_DEV_STUB=1 and TEST_HOOKS=1 passes', () => {
    for (const nodeEnv of ['development', 'test']) {
      expect(errorOf({ NODE_ENV: nodeEnv, AUTH_DEV_STUB: '1' }), nodeEnv).toBeUndefined();
      expect(errorOf({ NODE_ENV: nodeEnv, TEST_HOOKS: '1' }), nodeEnv).toBeUndefined();
      expect(
        errorOf({ NODE_ENV: nodeEnv, AUTH_DEV_STUB: '1', TEST_HOOKS: '1' }),
        nodeEnv,
      ).toBeUndefined();
    }
  });

  it('TH-1 production + both declared but empty throws, naming both flags ("0" is a declaration too)', () => {
    const error = errorOf({ NODE_ENV: 'production', AUTH_DEV_STUB: '', TEST_HOOKS: '' });
    expect(error).toBeInstanceOf(UnsafeRuntimeConfigError);
    expect((error as Error).message).toContain('AUTH_DEV_STUB, TEST_HOOKS');
    expect(errorOf({ NODE_ENV: 'production', TEST_HOOKS: '0' })).toBeInstanceOf(
      UnsafeRuntimeConfigError,
    );
  });

  it('TH-1 error message names the flags and the allowed NODE_ENV values only, never a value', () => {
    for (const nodeEnv of ['production', `${SENTINEL}-node-env-staging-77d3`, 'Production']) {
      const error = errorOf({
        NODE_ENV: nodeEnv,
        TEST_HOOKS: `${SENTINEL}-test-hooks-value-a9e1`,
        AUTH_DEV_STUB: `${SENTINEL}-auth-dev-stub-value-3b6c`,
        DATABASE_URL: SECRET_URL,
      });
      const message = (error as Error).message;
      expect(message).toContain('AUTH_DEV_STUB, TEST_HOOKS');
      expect(message).toContain('"development" or "test"');
      for (const value of [SENTINEL, 'db.example', 'Production', 'production']) {
        expect(message, `${nodeEnv}: ${value}`).not.toContain(value);
      }
    }
  });
});
