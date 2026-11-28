// T010: assertSafeRuntimeConfig, table of TH-1 (TM-06, RP-11, NFR-008).
import { describe, expect, it } from 'vitest';
import { UnsafeRuntimeConfigError, assertSafeRuntimeConfig } from '../../src/server/runtime-config';

const SECRET_URL = 'postgres://app_runtime:very-secret-password@db.example:5432/app';

function errorOf(env: Record<string, string | undefined>): unknown {
  try {
    assertSafeRuntimeConfig(env);
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('assertSafeRuntimeConfig (TH-1)', () => {
  it('TH-1 production + TEST_HOOKS=1 throws', () => {
    const error = errorOf({ NODE_ENV: 'production', TEST_HOOKS: '1' });
    expect(error).toBeInstanceOf(UnsafeRuntimeConfigError);
    expect((error as Error).message).toContain('TEST_HOOKS');
  });

  it('TH-1 production + AUTH_DEV_STUB=1 throws', () => {
    const error = errorOf({ NODE_ENV: 'production', AUTH_DEV_STUB: '1' });
    expect(error).toBeInstanceOf(UnsafeRuntimeConfigError);
    expect((error as Error).message).toContain('AUTH_DEV_STUB');
  });

  it('TH-1 production + both declared but empty throws', () => {
    const error = errorOf({ NODE_ENV: 'production', AUTH_DEV_STUB: '', TEST_HOOKS: '' });
    expect(error).toBeInstanceOf(UnsafeRuntimeConfigError);
    expect((error as Error).message).toContain('AUTH_DEV_STUB, TEST_HOOKS');
    // "0" is a declaration too.
    expect(errorOf({ NODE_ENV: 'production', TEST_HOOKS: '0' })).toBeInstanceOf(
      UnsafeRuntimeConfigError,
    );
  });

  it('TH-1 production with no flags passes', () => {
    expect(errorOf({ NODE_ENV: 'production', DATABASE_URL: SECRET_URL })).toBeUndefined();
  });

  it('TH-1 test + TEST_HOOKS=1 passes (and development + AUTH_DEV_STUB=1)', () => {
    expect(errorOf({ NODE_ENV: 'test', TEST_HOOKS: '1' })).toBeUndefined();
    expect(errorOf({ NODE_ENV: 'development', AUTH_DEV_STUB: '1' })).toBeUndefined();
  });

  it('TH-1 error message does not contain the value of other variables', () => {
    const error = errorOf({
      NODE_ENV: 'production',
      TEST_HOOKS: 'hook-value-xyz',
      AUTH_DEV_STUB: 'stub-value-abc',
      DATABASE_URL: SECRET_URL,
    });
    const message = (error as Error).message;
    for (const value of [
      'very-secret-password',
      'db.example',
      'hook-value-xyz',
      'stub-value-abc',
    ]) {
      expect(message, value).not.toContain(value);
    }
  });
});
