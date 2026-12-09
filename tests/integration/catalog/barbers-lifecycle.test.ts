// T020: setBarberActive and deleteBarber through the service layer on real Postgres
// (FR-006 (5)(6) data side, FR-007 (4), D8, VC-6, VC-8 (4), VC-13 (b), NFR-002, C2, C3, C4).
// VC-3 / VC-4 / VC-13 / FR-016 / RP-2 / VC-14 also run on the rows of cases.ts; VC-5 (d) is in
// concurrency/barbers.test.ts.
//
// C4, the two 23503 branches of deleteBarber (runWriteTx(..., { operation: 'delete' })):
//   - delete branch: a row of a test-only table referencing the barber with RESTRICT makes the
//     DELETE fail with 23503 → "chỉ có thể ngừng hoạt động" (D8). Every table of the schema that
//     references barber is CASCADE and no barber row references another barber, so "phải xóa thợ
//     trước" (table barber) cannot come from deleting a barber (the mapping by table name is
//     covered in error-mapping.test.ts);
//   - non-delete branch: deleteBarber runs no other statement that can raise 23503 (R6-G4: the
//     others are SELECT ... FOR UPDATE, checked below with a query spy), so the branch is covered
//     by running the very same DELETE through runWriteTx without the option (→ NOT_FOUND), next to
//     deleteBarber on the same data (→ RULE_VIOLATION): the option alone makes the difference.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createBarber,
  deleteBarber,
  getBarber,
  listBarbers,
  renameBarber,
  setBarberActive,
} from '../../../src/server/catalog/index';
import { BARBER_MESSAGES } from '../../../src/server/catalog/schemas/barber';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { runWriteTx } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy } from '../helpers/query-spy';
import {
  barberSnapshot,
  insertBarberFixture,
  insertServiceFixture,
  locationSnapshot,
  MISSING_ROW_ID,
  TEST_OWNER,
  type BarberFixture,
} from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;
/** Second runtime client: the deleteBarber that commits while renameBarber waits (VC-8 (4)). */
let runtime2: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
  runtime2 = db().client('runtime');
});

afterEach(() => {
  testHooks.reset();
});

const ctx = () => ({ db: runtime });
const owner = TEST_OWNER;

/** Plan "Bảng mã lỗi" and D8, word for word (C3). */
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';
const DEACTIVATE_ONLY_MESSAGE =
  'Dữ liệu đang được sử dụng nên không thể xóa, chỉ có thể ngừng hoạt động';

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

/** Gives the barber an assignment, a weekly shift, an exception and a time off (SQL, T020). */
async function addChildren(barberId: string): Promise<void> {
  const { serviceId } = await insertServiceFixture(other);
  await other.sql`INSERT INTO barber_service (barber_id, service_id) VALUES (${barberId}, ${serviceId})`;
  await other.sql`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${barberId}, 1, 540, 720)`;
  await other.sql`
    INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
    VALUES (${barberId}, '2030-01-07', 600, 660)`;
  await other.sql`
    INSERT INTO barber_time_off (barber_id, days) VALUES (${barberId}, '[2030-02-01,2030-02-03)')`;
}

/** Child rows of a barber, in a stable order. */
async function childrenOf(barberId: string) {
  const assignments = await other.sql<{ service_id: string }[]>`
    SELECT service_id FROM barber_service WHERE barber_id = ${barberId} ORDER BY service_id`;
  const template = await other.sql<{ weekday: number; start_min: number; end_min: number }[]>`
    SELECT weekday, start_min, end_min FROM shift_template
    WHERE barber_id = ${barberId} ORDER BY weekday, start_min`;
  const exceptions = await other.sql<{ work_date: string; start_min: number; end_min: number }[]>`
    SELECT work_date::text AS work_date, start_min, end_min FROM shift_exception
    WHERE barber_id = ${barberId} ORDER BY work_date, start_min`;
  const timeOff = await other.sql<{ days: string }[]>`
    SELECT days::text AS days FROM barber_time_off WHERE barber_id = ${barberId} ORDER BY days`;
  return {
    assignments: assignments.map((r) => r.service_id),
    template: template.map((r) => [r.weekday, r.start_min, r.end_min]),
    exceptions: exceptions.map((r) => [r.work_date, r.start_min, r.end_min]),
    timeOff: timeOff.map((r) => r.days),
  };
}

const NO_CHILDREN = { assignments: [], template: [], exceptions: [], timeOff: [] };

async function barberExists(barberId: string): Promise<boolean> {
  const [row] = await other.sql`SELECT 1 FROM barber WHERE id = ${barberId}`;
  return row !== undefined;
}

async function barberWithChildren(): Promise<BarberFixture> {
  const f = await insertBarberFixture(other);
  await addChildren(f.barberId);
  return f;
}

describe('FR-006 deactivate and reactivate a barber', () => {
  it('FR-006 (6) reactivation keeps assignments, template, exceptions, time off (deactivation, FR-006 (5), keeps them too); only barber.version moves', async () => {
    const f = await barberWithChildren();
    const children = await childrenOf(f.barberId);
    expect(children.assignments).toHaveLength(1);

    expect(
      await setBarberActive(
        owner,
        { barberId: f.barberId, active: false, expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await getBarber(owner, { barberId: f.barberId }, ctx())).toMatchObject({
      active: false,
      version: 2,
      servicesVersion: 1,
      scheduleVersion: 1,
    });
    // Still listed for the admin screens, with its inactive flag.
    expect(
      (await listBarbers(owner, { locationId: f.locationId }, ctx())).map((b) => [b.id, b.active]),
    ).toEqual([[f.barberId, false]]);
    expect(await childrenOf(f.barberId)).toEqual(children);

    expect(
      await setBarberActive(
        owner,
        { barberId: f.barberId, active: true, expectedVersion: 2 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 3 });
    expect(await getBarber(owner, { barberId: f.barberId }, ctx())).toMatchObject({
      displayName: f.name,
      active: true,
      version: 3,
      servicesVersion: 1,
      scheduleVersion: 1,
    });
    expect(await childrenOf(f.barberId)).toEqual(children);
  });

  it('VC-13 setBarberActive to the current state → no-op: version and updated_at unchanged', async () => {
    const f = await insertBarberFixture(other);
    const before = await barberSnapshot(other, f.barberId);
    expect(
      await setBarberActive(
        owner,
        { barberId: f.barberId, active: true, expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 1 });
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('VC-6 reactivate with a stale barber.version → 409, still inactive, data unchanged', async () => {
    const f = await barberWithChildren();
    await setBarberActive(
      owner,
      { barberId: f.barberId, active: false, expectedVersion: 1 },
      ctx(),
    );
    const before = await barberSnapshot(other, f.barberId);
    const children = await childrenOf(f.barberId);
    const error = await rejected(
      setBarberActive(owner, { barberId: f.barberId, active: true, expectedVersion: 1 }, ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'VERSION_CONFLICT',
      409,
      VERSION_CONFLICT_MESSAGE,
    ]);
    const after = await barberSnapshot(other, f.barberId);
    expect(after).toEqual(before);
    expect(after.children).toMatchObject({ barber: { active: false } });
    expect(await childrenOf(f.barberId)).toEqual(children);
  });

  it('NFR-002 setBarberActive (invalid or missing "active", unknown key locationId/displayName) and deleteBarber (missing or invalid id, unknown key) → VALIDATION_ERROR naming the field, DB unchanged', async () => {
    const f = await insertBarberFixture(other);
    const before = await barberSnapshot(other, f.barberId);
    const other2 = await insertBarberFixture(other);
    for (const [input, message] of [
      [
        { barberId: f.barberId, active: 'false', expectedVersion: 1 },
        BARBER_MESSAGES.activeRequired,
      ],
      [{ barberId: f.barberId, active: null, expectedVersion: 1 }, BARBER_MESSAGES.activeRequired],
      [{ barberId: f.barberId, expectedVersion: 1 }, BARBER_MESSAGES.activeRequired],
      [
        { barberId: f.barberId, active: false, expectedVersion: 1, locationId: other2.locationId },
        INPUT_MESSAGES.unknownField,
      ],
      [
        { barberId: f.barberId, active: false, expectedVersion: 1, displayName: 'X' },
        INPUT_MESSAGES.unknownField,
      ],
    ] as const) {
      const error = await rejected(setBarberActive(owner, input as never, ctx()));
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.message).toBe(message);
    }
    for (const [input, message] of [
      [{ expectedVersion: 1 }, BARBER_MESSAGES.idRequired],
      [{ barberId: 42, expectedVersion: 1 }, BARBER_MESSAGES.idInvalid],
      [{ barberId: f.barberId, expectedVersion: 1, active: false }, INPUT_MESSAGES.unknownField],
    ] as const) {
      const error = await rejected(deleteBarber(owner, input as never, ctx()));
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.message).toBe(message);
    }
    expect(BARBER_MESSAGES.activeRequired).toBe('Trạng thái hoạt động không hợp lệ');
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });
});

describe('FR-007 delete a barber', () => {
  it('FR-007 (4) delete removes the barber, assignments, template, exceptions, time off; the name is reusable in the location', async () => {
    const f = await barberWithChildren();
    const locationBefore = await locationSnapshot(other, f.locationId);
    expect(await deleteBarber(owner, { barberId: f.barberId, expectedVersion: 1 }, ctx())).toEqual({
      ok: true,
    });
    expect(await barberExists(f.barberId)).toBe(false);
    expect(await childrenOf(f.barberId)).toEqual(NO_CHILDREN);
    expect(await listBarbers(owner, { locationId: f.locationId }, ctx())).toEqual([]);
    // The location itself is untouched (no version moves: only the barber unit changed).
    const locationAfter = await locationSnapshot(other, f.locationId);
    expect(locationAfter.versions).toEqual(locationBefore.versions);
    // Same name (case-insensitive key) can be used again.
    const created = await createBarber(
      owner,
      { locationId: f.locationId, displayName: f.name.toLowerCase() },
      ctx(),
    );
    expect(created).toEqual({ ok: true, id: expect.any(String), newVersion: 1 });
    expect(
      (await listBarbers(owner, { locationId: f.locationId }, ctx())).map((b) => b.displayName),
    ).toEqual([f.name.toLowerCase()]);
  });

  it('FR-007 (4) an inactive barber can be deleted too', async () => {
    const f = await insertBarberFixture(other);
    await setBarberActive(
      owner,
      { barberId: f.barberId, active: false, expectedVersion: 1 },
      ctx(),
    );
    expect(await deleteBarber(owner, { barberId: f.barberId, expectedVersion: 2 }, ctx())).toEqual({
      ok: true,
    });
    expect(await barberExists(f.barberId)).toBe(false);
  });

  it('VC-6 delete with a stale barber.version → 409, the barber and its data still exist', async () => {
    const f = await barberWithChildren();
    await renameBarber(
      owner,
      { barberId: f.barberId, displayName: `${f.name} mới`, expectedVersion: 1 },
      ctx(),
    );
    const before = await barberSnapshot(other, f.barberId);
    const children = await childrenOf(f.barberId);
    const error = await rejected(
      deleteBarber(owner, { barberId: f.barberId, expectedVersion: 1 }, ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'VERSION_CONFLICT',
      409,
      VERSION_CONFLICT_MESSAGE,
    ]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
    expect(await childrenOf(f.barberId)).toEqual(children);
  });

  it('plan "Kiểm phiên bản": delete checks barber.version only, not services_version / schedule_version', async () => {
    const f = await barberWithChildren();
    await other.sql`
      UPDATE barber SET services_version = 4, schedule_version = 7 WHERE id = ${f.barberId}`;
    expect(await deleteBarber(owner, { barberId: f.barberId, expectedVersion: 1 }, ctx())).toEqual({
      ok: true,
    });
    expect(await barberExists(f.barberId)).toBe(false);
  });

  it('C2 missing id → 404; barber deleted between lookup and lock → 404 for both functions', async () => {
    for (const error of [
      await rejected(
        setBarberActive(
          owner,
          { barberId: MISSING_ROW_ID, active: false, expectedVersion: 1 },
          ctx(),
        ),
      ),
      await rejected(deleteBarber(owner, { barberId: MISSING_ROW_ID, expectedVersion: 1 }, ctx())),
    ]) {
      expect([error.code, error.message]).toEqual(['NOT_FOUND', NOT_FOUND_MESSAGE]);
    }
    for (const op of ['setBarberActive', 'deleteBarber'] as const) {
      const f = await insertBarberFixture(other);
      const callTag = `deleted-midway-${op}`;
      testHooks.register(
        'afterResolveBeforeLock',
        async () => {
          await other.sql`DELETE FROM barber WHERE id = ${f.barberId}`;
        },
        { op, callTag },
      );
      const input = { barberId: f.barberId, expectedVersion: 1 };
      const call =
        op === 'setBarberActive'
          ? setBarberActive(owner, { ...input, active: false }, { db: runtime, callTag })
          : deleteBarber(owner, input, { db: runtime, callTag });
      const error = await rejected(call);
      expect([error.code, error.message], op).toEqual(['NOT_FOUND', NOT_FOUND_MESSAGE]);
    }
  });
});

describe('VC-8 (4) deleted midway', () => {
  it('VC-8 (4) hook afterResolveBeforeLock: renameBarber waits, another connection deleteBarber commits → rename gets 404, nothing written', async () => {
    const f = await barberWithChildren();
    const locationBefore = await locationSnapshot(other, f.locationId);
    let deletedMidway: unknown;
    testHooks.register(
      'afterResolveBeforeLock',
      async () => {
        // Commits on its own connection before the rename takes any lock.
        deletedMidway = await deleteBarber(
          owner,
          { barberId: f.barberId, expectedVersion: 1 },
          { db: runtime2, callTag: 'deleter' },
        );
      },
      { op: 'renameBarber', callTag: 'renamer' },
    );
    const error = await rejected(
      renameBarber(
        owner,
        { barberId: f.barberId, displayName: `${f.name} mới`, expectedVersion: 1 },
        { db: runtime, callTag: 'renamer' },
      ),
    );
    expect(deletedMidway).toEqual({ ok: true });
    // 404 (the barber row lock found no row, plan step 6), not 409.
    expect([error.code, error.status, error.message]).toEqual([
      'NOT_FOUND',
      404,
      NOT_FOUND_MESSAGE,
    ]);
    // Nothing written by the rename: no barber came back, the location did not move.
    const [row] = await other.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM barber WHERE location_id = ${f.locationId}`;
    expect(row!.n).toBe(0);
    expect(await childrenOf(f.barberId)).toEqual(NO_CHILDREN);
    expect((await locationSnapshot(other, f.locationId)).versions).toEqual(locationBefore.versions);
  });
});

describe('D8 / C4 the two 23503 branches of deleteBarber', () => {
  // A table referencing barber with RESTRICT, created only in this test database (like
  // appointment in F3).
  async function withReference<T>(fn: (f: BarberFixture) => Promise<T>): Promise<T> {
    await other.sql`
      CREATE TABLE test_ref_barber (
        id serial PRIMARY KEY,
        barber_id uuid NOT NULL REFERENCES barber (id) ON DELETE RESTRICT)`;
    try {
      const f = await barberWithChildren();
      await other.sql`INSERT INTO test_ref_barber (barber_id) VALUES (${f.barberId})`;
      return await fn(f);
    } finally {
      await other.sql`DROP TABLE test_ref_barber`;
    }
  }

  it('D8 delete branch: blocked by a test-only reference table → RULE_VIOLATION "chỉ có thể ngừng hoạt động", barber and data unchanged; deactivation still works', async () => {
    await withReference(async (f) => {
      const before = await barberSnapshot(other, f.barberId);
      const children = await childrenOf(f.barberId);
      const error = await rejected(
        deleteBarber(owner, { barberId: f.barberId, expectedVersion: 1 }, ctx()),
      );
      expect([error.code, error.status]).toEqual(['RULE_VIOLATION', 409]);
      expect(error.message).toBe(DB_MESSAGES.deactivateOnly);
      expect(error.message).toBe(DEACTIVATE_ONLY_MESSAGE);
      expect(await barberSnapshot(other, f.barberId)).toEqual(before);
      expect(await childrenOf(f.barberId)).toEqual(children);
      expect(
        await setBarberActive(
          owner,
          { barberId: f.barberId, active: false, expectedVersion: 1 },
          ctx(),
        ),
      ).toEqual({ ok: true, newVersion: 2 });
    });
  });

  it('C4 non-delete branch: the same 23503 outside { operation: "delete" } → NOT_FOUND', async () => {
    await withReference(async (f) => {
      // Same DELETE statement as deleteBarber step 9, run through runWriteTx without the option.
      const error = await rejected(
        runWriteTx(ctx(), 'probeDeleteWithoutOption', async (tx) => {
          await tx.sql`DELETE FROM barber WHERE id = ${f.barberId}`;
        }),
      );
      expect([error.code, error.message]).toEqual(['NOT_FOUND', NOT_FOUND_MESSAGE]);
      const viaOp = await rejected(
        deleteBarber(owner, { barberId: f.barberId, expectedVersion: 1 }, ctx()),
      );
      expect(viaOp.code).toBe('RULE_VIOLATION');
      expect(await barberExists(f.barberId)).toBe(true);
    });
  });

  it('R6-G4 deleteBarber sends exactly one statement that can raise 23503: the DELETE (the others are SELECTs)', async () => {
    // Closed with the file's database (useFreshDb drops every client it opened).
    // Deliberately red if deleteBarber gains any other write statement (SET LOCAL, UPDATE, ...):
    // the delete option of runWriteTx covers the whole transaction, so such a statement would
    // need its own review against the 23503 mapping first.
    const spy = querySpy(db());
    const f = await barberWithChildren();
    spy.clear();
    expect(
      await deleteBarber(owner, { barberId: f.barberId, expectedVersion: 1 }, { db: spy.client }),
    ).toEqual({ ok: true });
    const writes = spy.statements.filter((s) => !/^(begin|commit|select)\b/i.test(s));
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^DELETE FROM barber WHERE id = \$1 AND version = \$2$/);
  });
});
