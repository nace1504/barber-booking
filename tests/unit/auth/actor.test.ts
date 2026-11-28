// T012: development stub of getActor() (GT-6, TM-06, NFR-008; owner review of T010: NODE_ENV
// allowlist {development, test}, exact match). No real request: the cookie reader is injected.
import { describe, expect, it, vi } from 'vitest';
import { DEV_ACTOR_COOKIE, getActor, parseDevActor } from '../../../src/server/auth/actor';

const B1 = '11111111-1111-4111-8111-111111111111';
const managerCookie = JSON.stringify({ role: 'manager', displayName: 'Quản lý 1', locationId: B1 });
const ownerCookie = JSON.stringify({ role: 'owner', displayName: 'Chủ thương hiệu' });

/** Cookie reader that records every read. */
function reader(value: string | undefined) {
  return vi.fn((name: string) => (name === DEV_ACTOR_COOKIE ? value : undefined));
}

type Env = Record<string, string | undefined>;
const envWith = (nodeEnv: string | undefined, rest: Env): Env =>
  nodeEnv === undefined ? { ...rest } : { NODE_ENV: nodeEnv, ...rest };

describe('getActor development stub', () => {
  it('TM-06 stub disabled when NODE_ENV=production even with AUTH_DEV_STUB=1', async () => {
    const read = reader(ownerCookie);
    const env = { NODE_ENV: 'production', AUTH_DEV_STUB: '1' };
    expect(await getActor({ env, readCookie: read })).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('stub disabled without flag (or with a value other than exactly "1")', async () => {
    for (const nodeEnv of ['development', 'test']) {
      for (const flag of [undefined, '', '0', 'true', ' 1', '1 ', '01']) {
        const read = reader(ownerCookie);
        const env = envWith(nodeEnv, flag === undefined ? {} : { AUTH_DEV_STUB: flag });
        expect(await getActor({ env, readCookie: read }), `${nodeEnv} ${flag}`).toBeNull();
        expect(read, `${nodeEnv} ${flag}`).not.toHaveBeenCalled();
      }
    }
  });

  it('stub returns actor from dev_actor cookie', async () => {
    for (const nodeEnv of ['development', 'test']) {
      const env = { NODE_ENV: nodeEnv, AUTH_DEV_STUB: '1' };
      const read = reader(managerCookie);
      expect(await getActor({ env, readCookie: read })).toEqual({
        userId: `dev:manager:${B1}`,
        displayName: 'Quản lý 1',
        role: 'manager',
        locationId: B1,
      });
      expect(read).toHaveBeenCalledWith('dev_actor');
      expect(await getActor({ env, readCookie: reader(ownerCookie) })).toEqual({
        userId: 'dev:owner:all',
        displayName: 'Chủ thương hiệu',
        role: 'owner',
        locationId: null,
      });
      // URI-encoded cookie value (as browsers store JSON) works too; async readers are awaited.
      const encoded = encodeURIComponent(managerCookie);
      expect(
        await getActor({ env, readCookie: async () => encoded }).then((a) => a?.locationId),
      ).toBe(B1);
      // No cookie → not signed in.
      expect(await getActor({ env, readCookie: reader(undefined) })).toBeNull();
    }
  });

  it('TM-06 allowlist: stub enabled only when NODE_ENV is exactly "development" or "test"; disabled for "prod", "Production", "staging", "" and unset even with AUTH_DEV_STUB=1', async () => {
    const unsafe: (string | undefined)[] = [
      'prod',
      'Production',
      'staging',
      '',
      undefined,
      'production',
      'Development',
      'TEST',
      'test ',
      ' development',
    ];
    for (const nodeEnv of unsafe) {
      const read = reader(ownerCookie);
      const env = envWith(nodeEnv, { AUTH_DEV_STUB: '1' });
      const label = nodeEnv === undefined ? '(unset)' : JSON.stringify(nodeEnv);
      expect(await getActor({ env, readCookie: read }), label).toBeNull();
      // Disabled before the cookie is even read.
      expect(read, label).not.toHaveBeenCalled();
    }
    for (const nodeEnv of ['development', 'test']) {
      const env = { NODE_ENV: nodeEnv, AUTH_DEV_STUB: '1' };
      expect(await getActor({ env, readCookie: reader(ownerCookie) }), nodeEnv).not.toBeNull();
    }
  });

  it('getActor without an explicit env reads process.env (unit tests run with NODE_ENV=test)', async () => {
    vi.stubEnv('AUTH_DEV_STUB', '1');
    vi.stubEnv('NODE_ENV', 'Production');
    try {
      const read = reader(ownerCookie);
      expect(await getActor({ readCookie: read })).toBeNull();
      expect(read).not.toHaveBeenCalled();
      vi.stubEnv('NODE_ENV', 'test');
      expect((await getActor({ readCookie: read }))?.role).toBe('owner');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('GT-6 malformed dev_actor cookie → null', () => {
    for (const raw of [
      '',
      'not json',
      '%E0%A4%A',
      '[]',
      'null',
      JSON.stringify({ role: 'admin', displayName: 'X' }),
      JSON.stringify({ role: 'manager', displayName: 'X' }),
      JSON.stringify({ role: 'manager', displayName: 'X', locationId: 'B1' }),
      JSON.stringify({ role: 'owner', displayName: '   ' }),
      JSON.stringify({ role: 'owner' }),
    ]) {
      expect(parseDevActor(raw), raw).toBeNull();
    }
    expect(parseDevActor(undefined)).toBeNull();
    // An owner cookie carrying a locationId still yields a chain-wide owner.
    expect(
      parseDevActor(JSON.stringify({ role: 'owner', displayName: 'Chủ', locationId: B1 }))
        ?.locationId,
    ).toBeNull();
  });
});
