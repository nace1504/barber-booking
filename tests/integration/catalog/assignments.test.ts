// T021: setBarberServices through the service layer on real Postgres (FR-005 (1)(2)(3) data side,
// FR-006 (3)(4), G-10, FR-016 (1), VC-13 (b), NFR-002, C2, C3; ADR-0002 Q2 lock order).
// VC-3 / VC-4 / VC-13 / FR-016 / RP-2 / VC-14 also run on its row of cases.ts; the concurrency
// cases (assign ↔ deactivate, assign ↔ delete a service) are in concurrency/assignments.test.ts.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { getBarber, setBarberServices, setServiceActive } from '../../../src/server/catalog/index';
import { ASSIGNMENT_MESSAGES } from '../../../src/server/catalog/schemas/assignment';
import { BARBER_MESSAGES } from '../../../src/server/catalog/schemas/barber';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import { LIST_SERVICES_LIMIT } from '../../../src/server/catalog/services';
import type { DbClient } from '../../../src/server/db/client';
import { LOCATION_LOCK_SQL, SERVICES_SHARED_LOCK_SQL } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy } from '../helpers/query-spy';
import {
  barberChildrenOf,
  barberSnapshot,
  insertBarberFixture,
  insertBarberWithChildrenFixture,
  insertServiceFixture,
  MISSING_ROW_ID,
  TEST_OWNER,
} from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
});

afterEach(() => {
  testHooks.reset();
});

const ctx = () => ({ db: runtime });
const owner = TEST_OWNER;
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

/** Assigned service ids of a barber, ascending. */
async function assignedOf(barberId: string): Promise<string[]> {
  const rows = await other.sql<{ service_id: string }[]>`
    SELECT service_id FROM barber_service WHERE barber_id = ${barberId} ORDER BY service_id`;
  return rows.map((r) => r.service_id);
}

/** Stored names of these services, in the given order. */
async function namesOf(ids: readonly string[]): Promise<string[]> {
  const rows = await other.sql<{ id: string; name: string }[]>`
    SELECT id, name FROM service WHERE id IN ${other.sql(ids)}`;
  return ids.map((id) => rows.find((r) => r.id === id)!.name);
}

async function namedService(name: string, active = true): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO service (name, duration_min, price_vnd, active)
    VALUES (${`${name} ${Math.random().toString(36).slice(2, 8)}`}, 60, 200000, ${active})
    RETURNING id`;
  return row!.id;
}

describe('FR-005 assign and unassign services', () => {
  it('FR-005 (1) assign "Uốn" creates the assignment; services_version +1, barber.version unchanged', async () => {
    const t = await insertBarberFixture(other);
    const uon = await namedService('Uốn');
    expect(
      await setBarberServices(
        owner,
        { barberId: t.barberId, serviceIds: [uon], expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await assignedOf(t.barberId)).toEqual([uon]);
    expect(await getBarber(owner, { barberId: t.barberId }, ctx())).toMatchObject({
      version: 1,
      servicesVersion: 2,
      scheduleVersion: 1,
    });
  });

  it('FR-005 (2) unassign removes it; the other assignment is kept as it is (not rewritten)', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    const before = await barberChildrenOf(other, f.barberId);
    expect(
      await setBarberServices(
        owner,
        { barberId: f.barberId, serviceIds: [f.assigned[1]], expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    const after = await barberChildrenOf(other, f.barberId);
    // Same row (created_at and updated_at included) for the kept service.
    expect(after.assignments).toEqual([before.assignments[1]]);
    expect({ ...after, assignments: [] }).toEqual({ ...before, assignments: [] });
  });

  it('FR-005 (3) assigning inactive "Nhuộm" → RULE_VIOLATION naming it, set and version unchanged', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    const nhuom = await namedService('Nhuộm', false);
    const [row] = await other.sql<{ name: string }[]>`
      SELECT name FROM service WHERE id = ${nhuom}`;
    const name = row!.name;
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      setBarberServices(
        owner,
        { barberId: f.barberId, serviceIds: [...f.assigned, f.free, nhuom], expectedVersion: 1 },
        ctx(),
      ),
    );
    expect([error.code, error.status]).toEqual(['RULE_VIOLATION', 409]);
    expect(error.message).toBe(
      `Dịch vụ đang ngừng hoạt động: "${name}". Hãy kích hoạt lại dịch vụ trước khi gán cho thợ`,
    );
    expect(error.message).toBe(ASSIGNMENT_MESSAGES.serviceInactive([name]));
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('FR-005 (3) two inactive services → both named, in name_key order (not input order)', async () => {
    const t = await insertBarberFixture(other);
    // Created and sent in reverse order of their names.
    const uon = await namedService('Uốn', false);
    const goi = await namedService('Gội', false);
    const names = await namesOf([goi, uon]);
    const error = await rejected(
      setBarberServices(
        owner,
        { barberId: t.barberId, serviceIds: [uon, goi], expectedVersion: 1 },
        ctx(),
      ),
    );
    expect([error.code, error.message]).toEqual([
      'RULE_VIOLATION',
      `Dịch vụ đang ngừng hoạt động: "${names[0]}", "${names[1]}". ` +
        'Hãy kích hoạt lại dịch vụ trước khi gán cho thợ',
    ]);
    expect(await assignedOf(t.barberId)).toEqual([]);
  });

  it('FR-005 (3) seven inactive services → the first 5 by name_key are named, then "và 2 dịch vụ khác"', async () => {
    const t = await insertBarberFixture(other);
    const ids: string[] = [];
    for (const letter of ['G', 'F', 'E', 'D', 'C', 'B', 'A']) {
      ids.push(await namedService(`Dịch vụ ${letter}`, false));
    }
    const names = await namesOf([...ids].reverse()); // A .. G
    const error = await rejected(
      setBarberServices(
        owner,
        { barberId: t.barberId, serviceIds: ids, expectedVersion: 1 },
        ctx(),
      ),
    );
    expect([error.code, error.message]).toEqual([
      'RULE_VIOLATION',
      `Dịch vụ đang ngừng hoạt động: ${names
        .slice(0, 5)
        .map((n) => `"${n}"`)
        .join(', ')} và 2 dịch vụ khác. Hãy kích hoạt lại dịch vụ trước khi gán cho thợ`,
    ]);
    expect(error.message).toBe(ASSIGNMENT_MESSAGES.serviceInactive(names));
    expect(await assignedOf(t.barberId)).toEqual([]);
  });

  it('FR-006 (3)(4) keeping an already-assigned service that was later deactivated is allowed (only newly added services are checked); reactivation keeps the assignment', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    const [kept] = f.assigned;
    const keptRow = async () =>
      (await barberChildrenOf(other, f.barberId)).assignments.find((r) => r[0] === kept);
    const keptRowBefore = await keptRow();
    expect(keptRowBefore).toBeDefined();
    expect(
      await setServiceActive(owner, { serviceId: kept, active: false, expectedVersion: 1 }, ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    // FR-006 (3) data side: deactivating the service keeps the assignment.
    expect(await assignedOf(f.barberId)).toEqual([...f.assigned].sort());
    expect(
      await setBarberServices(
        owner,
        { barberId: f.barberId, serviceIds: [kept, f.free], expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await assignedOf(f.barberId)).toEqual([kept, f.free].sort());
    // Same row (created_at, updated_at): the kept assignment was not rewritten.
    expect(await keptRow()).toEqual(keptRowBefore);
    // FR-006 (4): reactivation needs no new assignment.
    expect(
      await setServiceActive(owner, { serviceId: kept, active: true, expectedVersion: 2 }, ctx()),
    ).toEqual({ ok: true, newVersion: 3 });
    expect(await assignedOf(f.barberId)).toEqual([kept, f.free].sort());
  });

  it('G-10 a barber of an inactive location (and an inactive barber) can be assigned', async () => {
    const t = await insertBarberFixture(other);
    await other.sql`UPDATE location SET active = false WHERE id = ${t.locationId}`;
    await other.sql`UPDATE barber SET active = false WHERE id = ${t.barberId}`;
    const s = await namedService('Gội');
    expect(
      await setBarberServices(
        owner,
        { barberId: t.barberId, serviceIds: [s], expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await assignedOf(t.barberId)).toEqual([s]);
  });

  it('VC-13 same set in a different order (upper-case id, duplicate) → no-op: version, rows, updated_at unchanged', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    const before = await barberSnapshot(other, f.barberId);
    expect(
      await setBarberServices(
        owner,
        {
          barberId: f.barberId,
          serviceIds: [f.assigned[1], f.assigned[0].toUpperCase(), f.assigned[1]],
          expectedVersion: 1,
        },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 1 });
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('empty set clears all assignments (other child rows kept)', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    const before = await barberChildrenOf(other, f.barberId);
    expect(
      await setBarberServices(
        owner,
        { barberId: f.barberId, serviceIds: [], expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await barberChildrenOf(other, f.barberId)).toEqual({ ...before, assignments: [] });
  });

  it('duplicate ids in input are de-duplicated (T021 choice): one row per service', async () => {
    const t = await insertBarberFixture(other);
    const s = await namedService('Cạo');
    expect(
      await setBarberServices(
        owner,
        { barberId: t.barberId, serviceIds: [s, s.toUpperCase(), s], expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await assignedOf(t.barberId)).toEqual([s]);
  });
});

describe('C2 unknown or deleted service → 404', () => {
  it('unknown service id (random UUID, or not a UUID) → 404, set unchanged', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    const before = await barberSnapshot(other, f.barberId);
    for (const bad of [MISSING_ROW_ID, 'abc', '']) {
      const error = await rejected(
        setBarberServices(
          owner,
          { barberId: f.barberId, serviceIds: [...f.assigned, bad], expectedVersion: 1 },
          ctx(),
        ),
      );
      expect([error.code, error.status, error.message], bad).toEqual([
        'NOT_FOUND',
        404,
        NOT_FOUND_MESSAGE,
      ]);
    }
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('service deleted between the lookup and the lock (hook afterResolveBeforeLock) → 404, nothing written', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    testHooks.register(
      'afterResolveBeforeLock',
      async () => {
        await other.sql`DELETE FROM service WHERE id = ${f.free}`;
      },
      { op: 'setBarberServices', callTag: 'deleted-midway' },
    );
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      setBarberServices(
        owner,
        { barberId: f.barberId, serviceIds: [...f.assigned, f.free], expectedVersion: 1 },
        { db: runtime, callTag: 'deleted-midway' },
      ),
    );
    expect([error.code, error.message]).toEqual(['NOT_FOUND', NOT_FOUND_MESSAGE]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('missing barber → 404', async () => {
    const s = await insertServiceFixture(other);
    const error = await rejected(
      setBarberServices(
        owner,
        { barberId: MISSING_ROW_ID, serviceIds: [s.serviceId], expectedVersion: 1 },
        ctx(),
      ),
    );
    expect(error.code).toBe('NOT_FOUND');
  });
});

describe('NFR-002 / R7-3 validation', () => {
  it('missing, null or non-array serviceIds, a non-string or too long id, too many ids, unknown key → VALIDATION_ERROR naming the field, DB unchanged', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    const before = await barberSnapshot(other, f.barberId);
    const base = { barberId: f.barberId, expectedVersion: 1 };
    const tooMany = Array.from({ length: LIST_SERVICES_LIMIT + 1 }, () => f.free);
    for (const [input, message] of [
      [base, ASSIGNMENT_MESSAGES.servicesRequired],
      [{ ...base, serviceIds: null }, ASSIGNMENT_MESSAGES.servicesInvalid],
      [{ ...base, serviceIds: f.free }, ASSIGNMENT_MESSAGES.servicesInvalid],
      [{ ...base, serviceIds: [42] }, ASSIGNMENT_MESSAGES.servicesInvalid],
      [{ ...base, serviceIds: ['x'.repeat(65)] }, ASSIGNMENT_MESSAGES.servicesInvalid],
      [{ ...base, serviceIds: tooMany }, ASSIGNMENT_MESSAGES.servicesTooMany],
      // The length is checked before the elements: 501 non-strings are "too many", not "invalid".
      [
        { ...base, serviceIds: Array.from({ length: LIST_SERVICES_LIMIT + 1 }, () => 42) },
        ASSIGNMENT_MESSAGES.servicesTooMany,
      ],
      [{ ...base, serviceIds: [], locationId: f.locationId }, INPUT_MESSAGES.unknownField],
      [{ serviceIds: [], expectedVersion: 1 }, BARBER_MESSAGES.idRequired],
    ] as const) {
      const error = await rejected(setBarberServices(owner, input as never, ctx()));
      expect([error.code, error.message], JSON.stringify(input).slice(0, 80)).toEqual([
        'VALIDATION_ERROR',
        message,
      ]);
    }
    expect(ASSIGNMENT_MESSAGES.servicesTooMany).toBe('Chỉ gán được tối đa 500 dịch vụ cho một thợ');
    // Exactly the limit is accepted (all duplicates of one service → one row).
    expect(
      await setBarberServices(
        owner,
        { ...base, serviceIds: Array.from({ length: LIST_SERVICES_LIMIT }, () => f.assigned[0]) },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect((await barberSnapshot(other, f.barberId)).versions['barber.services_version']).toBe(2);
    expect(before.versions['barber.services_version']).toBe(1);
  });
});

describe('FR-016 (1) permissions', () => {
  it('FR-016 (1) manager of the barber location OK; manager of another location → 403, nothing written', async () => {
    const t = await insertBarberFixture(other);
    const elsewhere = await insertBarberFixture(other);
    const s = await namedService('Uốn');
    const managerOf = (locationId: string): Actor => ({
      userId: '00000000-0000-4000-8000-00000000a021',
      displayName: 'Quản lý (test)',
      role: 'manager',
      locationId,
    });
    const before = await barberSnapshot(other, t.barberId);
    const error = await rejected(
      setBarberServices(
        managerOf(elsewhere.locationId),
        { barberId: t.barberId, serviceIds: [s], expectedVersion: 1 },
        ctx(),
      ),
    );
    expect([error.code, error.status]).toEqual(['FORBIDDEN', 403]);
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    expect(
      await setBarberServices(
        managerOf(t.locationId),
        { barberId: t.barberId, serviceIds: [s], expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
  });
});

describe('ADR-0002 Q2 lock order', () => {
  it('location lock, then FOR SHARE on the newly added services only, then the barber row (services_version)', async () => {
    const f = await insertBarberWithChildrenFixture(other);
    const extra = await namedService('Massage');
    const spy = querySpy(db());
    await spy.client.sql`SELECT 1`;
    spy.clear();
    expect(
      await setBarberServices(
        owner,
        { barberId: f.barberId, serviceIds: [f.assigned[0], f.free, extra], expectedVersion: 1 },
        { db: spy.client },
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    const s = spy.statements;
    const location = s.indexOf(LOCATION_LOCK_SQL);
    const shared = s.flatMap((x, i) => (x === SERVICES_SHARED_LOCK_SQL ? [i] : []));
    const barberRow = s.findIndex((x) => /FROM "barber" WHERE id = \$1 FOR UPDATE/.test(x));
    // Two newly added services (free, extra); the kept one and the removed one are not locked.
    expect(shared).toHaveLength(2);
    expect(location).toBeGreaterThanOrEqual(0);
    expect(location).toBeLessThan(shared[0]!);
    expect(shared[1]!).toBeLessThan(barberRow);
    expect(await assignedOf(f.barberId)).toEqual([f.assigned[0], f.free, extra].sort());
  });
});
