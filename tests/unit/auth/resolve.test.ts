// T012: resolveAndAuthorize (plan F1 steps 3-4, QĐ-G2-2: 404 before 403). The target lookup
// (resolveTarget) is private to the module (review R2-G2), so step 3 is tested through
// resolveAndAuthorize as the owner, whom authorize always allows.
// The database is a fake tagged-template `sql` returning rows from a map. The order "404 before
// 403" is checked two ways without a test-only parameter in the production API: `authorize` is
// wrapped in a spy with vi.mock (same behaviour, calls recorded), and the observable results
// (missing id → 404 even for a manager of another location, existing id → 403) are asserted.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { authorize } from '../../../src/server/auth/authorize';

vi.mock('../../../src/server/auth/authorize', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/server/auth/authorize')>();
  return { ...real, authorize: vi.fn(real.authorize) };
});

const check = vi.mocked(authorize);
afterEach(() => {
  check.mockClear();
});
import * as resolveModule from '../../../src/server/auth/resolve';
import { resolveAndAuthorize, type TargetKind } from '../../../src/server/auth/resolve';
import { AppError } from '../../../src/server/errors';

const B1 = '11111111-1111-4111-8111-111111111111';
const B2 = '22222222-2222-4222-8222-222222222222';
const BARBER_B2 = '33333333-3333-4333-8333-333333333333';
const SERVICE = '44444444-4444-4444-8444-444444444444';
const CLOSURE_B1 = '55555555-5555-4555-8555-555555555555';
const TIME_OFF_B2 = '66666666-6666-4666-8666-666666666666';
const MISSING = '99999999-9999-4999-8999-999999999999';

const managerB1: Actor = { userId: 'm1', displayName: 'QL 1', role: 'manager', locationId: B1 };
const owner: Actor = { userId: 'o1', displayName: 'Chủ', role: 'owner', locationId: null };

/** Step 3 alone: the owner passes authorize for any target, so only the lookup decides. */
const resolveAsOwner = (q: resolveModule.Queryable, kind: TargetKind, id: string) =>
  resolveAndAuthorize(q, owner, 'getLocation', kind, id);

/** Rows by table (first word after FROM) and id. */
const DB: Record<string, Record<string, string | null>> = {
  location: { [B1]: B1, [B2]: B2 },
  barber: { [BARBER_B2]: B2 },
  service: { [SERVICE]: null },
  location_closure: { [CLOSURE_B1]: B1 },
  barber_time_off: { [TIME_OFF_B2]: B2 },
};

function fakeDb() {
  const queries: { text: string; values: unknown[] }[] = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$').replace(/\s+/g, ' ').trim();
    queries.push({ text, values });
    const table = /FROM (\w+)/.exec(text)![1]!;
    const id = values[0] as string;
    const rows = Object.hasOwn(DB[table]!, id) ? [{ location_id: DB[table]![id]! }] : [];
    return Promise.resolve(rows);
  };
  return { q: { sql }, queries };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => 'ok',
    (e: unknown) => {
      expect(e).toBeInstanceOf(AppError);
      return (e as AppError).code;
    },
  );
}

describe('target lookup (step 3, through resolveAndAuthorize)', () => {
  it('R2-G2 the lookup without an actor is not exported', () => {
    expect(Object.keys(resolveModule)).toEqual(['resolveAndAuthorize']);
  });

  it('reads the location of each kind of target from the database', async () => {
    const { q, queries } = fakeDb();
    const cases: [TargetKind, string, string | null][] = [
      ['location', B2, B2],
      ['barber', BARBER_B2, B2],
      ['service', SERVICE, null],
      ['locationClosure', CLOSURE_B1, B1],
      ['barberTimeOff', TIME_OFF_B2, B2],
    ];
    for (const [kind, id, locationId] of cases) {
      expect(await resolveAsOwner(q, kind, id), kind).toEqual({ kind, id, locationId });
    }
    // One parameterised query per call; the id is a bound value, never spliced into the text.
    expect(queries).toHaveLength(cases.length);
    for (const query of queries) expect(query.text).not.toMatch(/[0-9a-f]{8}-/);
  });

  it('missing or non-UUID id → NOT_FOUND; a non-UUID never reaches the database', async () => {
    const { q, queries } = fakeDb();
    for (const kind of [
      'location',
      'barber',
      'service',
      'locationClosure',
      'barberTimeOff',
    ] as const) {
      expect(await codeOf(resolveAsOwner(q, kind, MISSING)), kind).toBe('NOT_FOUND');
    }
    const before = queries.length;
    for (const bad of ['', 'abc', `${B1} `, "1' OR '1'='1", 42 as unknown as string]) {
      expect(await codeOf(resolveAsOwner(q, 'location', bad)), String(bad)).toBe('NOT_FOUND');
    }
    expect(queries.length).toBe(before);
    // Upper-case UUIDs are normalised to the database form.
    expect((await resolveAsOwner(q, 'location', B1.toUpperCase())).id).toBe(B1);
  });
});

describe('resolveAndAuthorize (QĐ-G2-2)', () => {
  it('QĐ-G2-2 missing id → NOT_FOUND without calling authorize', async () => {
    const { q } = fakeDb();
    // Even a manager of another location gets 404 for an id that does not exist.
    expect(await codeOf(resolveAndAuthorize(q, managerB1, 'renameBarber', 'barber', MISSING))).toBe(
      'NOT_FOUND',
    );
    expect(
      await codeOf(resolveAndAuthorize(q, managerB1, 'createLocation', 'location', MISSING)),
    ).toBe('NOT_FOUND');
    expect(check).not.toHaveBeenCalled();
  });

  it('existing id of other location → FORBIDDEN', async () => {
    const { q } = fakeDb();
    expect(
      await codeOf(resolveAndAuthorize(q, managerB1, 'renameBarber', 'barber', BARBER_B2)),
    ).toBe('FORBIDDEN');
    // authorize got the location read from the database, not anything from the caller.
    expect(check).toHaveBeenCalledWith(managerB1, 'renameBarber', B2);
    expect(
      await codeOf(
        resolveAndAuthorize(q, managerB1, 'deleteBarberTimeOff', 'barberTimeOff', TIME_OFF_B2),
      ),
    ).toBe('FORBIDDEN');
  });

  it('existing id of own location → allowed, returns the resolved target', async () => {
    const { q } = fakeDb();
    expect(
      await resolveAndAuthorize(
        q,
        managerB1,
        'deleteLocationClosure',
        'locationClosure',
        CLOSURE_B1,
      ),
    ).toEqual({ kind: 'locationClosure', id: CLOSURE_B1, locationId: B1 });
    expect(check).toHaveBeenCalledWith(managerB1, 'deleteLocationClosure', B1);
  });

  it('N1 null actor → UNAUTHENTICATED (401) before any database query, for existing, missing and non-UUID ids', async () => {
    const { q, queries } = fakeDb();
    const cases: [TargetKind, string][] = [
      ['barber', BARBER_B2], // exists
      ['barber', MISSING], // does not exist
      ['location', 'not-a-uuid'], // could never exist
    ];
    for (const [kind, id] of cases) {
      for (const actor of [null, undefined as unknown as null]) {
        const error = await resolveAndAuthorize(q, actor, 'renameBarber', kind, id).then(
          () => null,
          (e: unknown) => e,
        );
        expect(error, id).toBeInstanceOf(AppError);
        expect((error as AppError).code, id).toBe('UNAUTHENTICATED');
        expect((error as AppError).status, id).toBe(401);
      }
    }
    // Same answer whether the id exists or not, and the database was never touched.
    expect(queries).toEqual([]);
    expect(check).not.toHaveBeenCalled();
  });
});
