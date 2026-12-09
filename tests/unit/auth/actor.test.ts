// T012: development stub of getActor() (GT-6, TM-06, NFR-008; owner review of T010: NODE_ENV
// allowlist {development, test}, exact match). No real request: the cookie reader is injected.
import { describe, expect, it, vi } from 'vitest';
import {
  DEV_ACTOR_COOKIE,
  DEV_OWNER_USER_ID,
  getActor,
  parseDevActor,
  uuidV5,
} from '../../../src/server/auth/actor';

const B1 = '11111111-1111-4111-8111-111111111111';
const B2 = '22222222-2222-4222-8222-222222222222';
// T035a: pinned values, so that a change of the derivation shows up here.
const OWNER_USER_ID = '00000000-0000-4000-8000-00000000d001';
const MANAGER_B1_USER_ID = 'f3e347cd-7bab-525b-aece-c22d92986467';
const MANAGER_B2_USER_ID = '66657414-0ae2-5c2d-8676-883b5c3e14dd';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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
        userId: MANAGER_B1_USER_ID,
        displayName: 'Quản lý 1',
        role: 'manager',
        locationId: B1,
      });
      expect(read).toHaveBeenCalledWith('dev_actor');
      expect(await getActor({ env, readCookie: reader(ownerCookie) })).toEqual({
        userId: OWNER_USER_ID,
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

describe('T035a dev stub userId is a UUID (service_audit.actor_user_id uuid)', () => {
  it('T035a cookie without userId → fixed UUID per role/location', () => {
    expect(DEV_OWNER_USER_ID).toBe(OWNER_USER_ID);
    const owner = parseDevActor(ownerCookie);
    expect(owner?.userId).toBe(OWNER_USER_ID);
    // The owner ignores a locationId, so it keeps the same id.
    expect(
      parseDevActor(JSON.stringify({ role: 'owner', displayName: 'Chủ', locationId: B1 }))?.userId,
    ).toBe(OWNER_USER_ID);
    const m1 = parseDevActor(managerCookie);
    const m2 = parseDevActor(
      JSON.stringify({ role: 'manager', displayName: 'Quản lý 2', locationId: B2 }),
    );
    expect(m1?.userId).toBe(MANAGER_B1_USER_ID);
    expect(m2?.userId).toBe(MANAGER_B2_USER_ID);
    // Same location (any case, any display name) → same id; other location → other id.
    expect(
      parseDevActor(
        JSON.stringify({ role: 'manager', displayName: 'Khác', locationId: B1.toUpperCase() }),
      )?.userId,
    ).toBe(MANAGER_B1_USER_ID);
    for (const id of [OWNER_USER_ID, MANAGER_B1_USER_ID, MANAGER_B2_USER_ID]) {
      expect(id).toMatch(UUID_RE);
    }
    expect(new Set([OWNER_USER_ID, MANAGER_B1_USER_ID, MANAGER_B2_USER_ID]).size).toBe(3);
    // Manager ids are UUID version 5 (variant 10xx).
    expect(MANAGER_B1_USER_ID[14]).toBe('5');
    expect('89ab').toContain(MANAGER_B1_USER_ID[19]);
  });

  it('T035a uuidV5 matches the RFC 9562 example (DNS namespace, www.example.com)', () => {
    expect(uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.example.com')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('T035a a UUID userId in the cookie is kept (lower case)', () => {
    const id = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
    expect(
      parseDevActor(JSON.stringify({ role: 'owner', displayName: 'Chủ', userId: id })),
    ).toEqual({ userId: id.toLowerCase(), displayName: 'Chủ', role: 'owner', locationId: null });
    expect(
      parseDevActor(
        JSON.stringify({ role: 'manager', displayName: 'QL', locationId: B1, userId: id }),
      )?.userId,
    ).toBe(id.toLowerCase());
  });

  it('T035a non-UUID userId → null', async () => {
    for (const bad of [
      'dev:owner:all',
      `dev:manager:${B1}`,
      '',
      ' ',
      'not-a-uuid',
      `${B1} `,
      ` ${B1}`,
      `${B1}x`,
      B1.replace(/-/g, ''),
      '{11111111-1111-4111-8111-111111111111}',
    ]) {
      expect(
        parseDevActor(JSON.stringify({ role: 'owner', displayName: 'Chủ', userId: bad })),
        bad,
      ).toBeNull();
      expect(
        parseDevActor(
          JSON.stringify({ role: 'manager', displayName: 'QL', locationId: B1, userId: bad }),
        ),
        bad,
      ).toBeNull();
    }
    const env = { NODE_ENV: 'test', AUTH_DEV_STUB: '1' };
    const cookie = JSON.stringify({ role: 'owner', displayName: 'Chủ', userId: 'dev:owner:all' });
    expect(await getActor({ env, readCookie: reader(cookie) })).toBeNull();
  });
});

describe('N5 dev_actor cookie with hostile payloads', () => {
  const ACTOR_KEYS = ['displayName', 'locationId', 'role', 'userId'];

  /** A result is either null or a plain, clean Actor object. */
  function expectClean(result: unknown) {
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.keys(result as object).sort()).toEqual(ACTOR_KEYS);
    expect(Object.getOwnPropertyNames(result).sort()).toEqual(ACTOR_KEYS);
  }

  /** Raw JSON (not JSON.stringify of an object literal: `__proto__` must be an own key). */
  const hostile: [label: string, raw: string, expected: 'null' | Record<string, unknown>][] = [
    ['__proto__ carrying the role', '{"__proto__":{"role":"owner"}}', 'null'],
    [
      '__proto__ carrying role and displayName next to a top-level displayName',
      '{"displayName":"X","__proto__":{"role":"owner","displayName":"Y"}}',
      'null',
    ],
    [
      '__proto__ next to a valid manager',
      `{"role":"manager","displayName":"QL","locationId":"${B1}","__proto__":{"role":"owner"}}`,
      { role: 'manager', locationId: B1, displayName: 'QL', userId: MANAGER_B1_USER_ID },
    ],
    [
      'constructor.prototype without displayName',
      '{"role":"owner","constructor":{"prototype":{"x":1}}}',
      'null',
    ],
    [
      'constructor.prototype next to a valid owner',
      '{"role":"owner","displayName":"Chủ","constructor":{"prototype":{"x":1}}}',
      { role: 'owner', locationId: null, displayName: 'Chủ', userId: OWNER_USER_ID },
    ],
    [
      'owner with a locationId (dropped)',
      `{"role":"owner","displayName":"Chủ","locationId":"${B1}"}`,
      { role: 'owner', locationId: null, displayName: 'Chủ', userId: OWNER_USER_ID },
    ],
    [
      'owner with extra keys (dropped)',
      '{"role":"owner","displayName":"Chủ","isAdmin":true,"permissions":["*"]}',
      { role: 'owner', locationId: null, displayName: 'Chủ', userId: OWNER_USER_ID },
    ],
    ['role "Owner"', '{"role":"Owner","displayName":"Chủ"}', 'null'],
    ['role "OWNER"', '{"role":"OWNER","displayName":"Chủ"}', 'null'],
    ['role " owner"', '{"role":" owner","displayName":"Chủ"}', 'null'],
    ['role "Manager"', `{"role":"Manager","displayName":"QL","locationId":"${B1}"}`, 'null'],
    ['role as a number', '{"role":1,"displayName":"Chủ"}', 'null'],
    ['role as an array', '{"role":["owner"],"displayName":"Chủ"}', 'null'],
    ['displayName as a number', '{"role":"owner","displayName":42}', 'null'],
    ['displayName as an object', '{"role":"owner","displayName":{"toString":"x"}}', 'null'],
    ['userId as a number', '{"role":"owner","displayName":"Chủ","userId":7}', 'null'],
    ['locationId as a number', '{"role":"manager","displayName":"QL","locationId":1}', 'null'],
    [
      'locationId null for a manager',
      '{"role":"manager","displayName":"QL","locationId":null}',
      'null',
    ],
    ['JSON string', '"owner"', 'null'],
    ['JSON number', '1', 'null'],
    ['JSON true', 'true', 'null'],
    ['broken JSON', '{"role":"owner","displayName":"Chủ"', 'null'],
    ['trailing garbage', '{"role":"owner","displayName":"Chủ"}x', 'null'],
    ['broken URI escape', '%7B%22role%22%3A%22owner%E0%A4%A', 'null'],
    ['lone percent', '%', 'null'],
    [
      'URI-encoded __proto__',
      encodeURIComponent('{"__proto__":{"role":"owner","displayName":"X"}}'),
      'null',
    ],
  ];

  for (const [label, raw, expected] of hostile) {
    it(`N5 ${label}`, () => {
      const result = parseDevActor(raw);
      if (expected === 'null') {
        expect(result).toBeNull();
      } else {
        expect(result).toEqual(expected);
        expectClean(result);
      }
      // Parsing never pollutes Object.prototype.
      expect(({} as Record<string, unknown>).role).toBeUndefined();
      expect(({} as Record<string, unknown>).displayName).toBeUndefined();
      expect(({} as Record<string, unknown>).x).toBeUndefined();
      expect(Object.prototype).not.toHaveProperty('role');
    });
  }

  it('N5 getActor with a hostile cookie in the enabled stub returns null or a clean actor', async () => {
    const env = { NODE_ENV: 'test', AUTH_DEV_STUB: '1' };
    expect(
      await getActor({ env, readCookie: reader('{"__proto__":{"role":"owner"}}') }),
    ).toBeNull();
    const actor = await getActor({
      env,
      readCookie: reader(
        '{"role":"owner","displayName":"Chủ","constructor":{"prototype":{"x":1}}}',
      ),
    });
    expectClean(actor);
    expect(actor?.role).toBe('owner');
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});
