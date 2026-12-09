// T016: setLocationActive and deleteLocation through the service layer on real Postgres
// (FR-006 (1)(2) admin side, FR-007 (1)(2), D8, D20, FR-016 (2), VC-6, VC-13 (b), NFR-002, C2, C4).
// VC-3 / VC-4 / VC-13 / FR-016 / RP-2 also run on the rows of cases.ts.
//
// C4, the two 23503 branches of deleteLocation (runWriteTx(..., { operation: 'delete' })):
//   - delete branch: a row of a test-only table referencing the location makes the DELETE fail
//     with 23503 → "chỉ có thể ngừng hoạt động" (D8); the barber case ("phải xóa thợ trước") is
//     decided before the DELETE, under the location lock (D20), so its 23503 cannot be reached
//     through deleteLocation (the mapping by table name is covered in error-mapping.test.ts);
//   - non-delete branch: deleteLocation never runs a non-delete statement that can raise 23503,
//     so the branch is covered by running the very same DELETE through runWriteTx without the
//     option (→ NOT_FOUND), next to deleteLocation on the same data (→ RULE_VIOLATION): the option
//     alone makes the difference.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import {
  deleteLocation,
  getLocation,
  listLocations,
  setLocationActive,
  updateLocation,
} from '../../../src/server/catalog/index';
import { LOCATION_MESSAGES } from '../../../src/server/catalog/schemas/location';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { runWriteTx } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import {
  insertLocationFixture,
  LOCATION_FIXTURE,
  locationSnapshot,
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

function manager(locationId: string): Actor {
  return { userId: 'manager-1', displayName: 'Quản lý', role: 'manager', locationId };
}

/** Plan "Bảng mã lỗi" and FR-007 (2) / D8, word for word (C3). */
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

async function addBarber(locationId: string, name: string, active = true): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name, active)
    VALUES (${locationId}, ${name}, ${active}) RETURNING id`;
  return row!.id;
}

async function exists(locationId: string): Promise<boolean> {
  const [row] = await other.sql`SELECT 1 FROM location WHERE id = ${locationId}`;
  return row !== undefined;
}

/** Schedule rows of the location's barbers (FR-006 (2): kept across deactivation). */
async function shiftsOf(locationId: string) {
  const rows = await other.sql<{ weekday: number; start_min: number; end_min: number }[]>`
    SELECT s.weekday, s.start_min, s.end_min FROM shift_template s
    JOIN barber b ON b.id = s.barber_id WHERE b.location_id = ${locationId}
    ORDER BY s.weekday, s.start_min`;
  return rows.map((r) => ({ weekday: r.weekday, start: r.start_min, end: r.end_min }));
}

describe('FR-006 deactivate and reactivate', () => {
  it('FR-006 (1) deactivated location is still listed for the admin with the inactive flag', async () => {
    const f = await insertLocationFixture(other);
    const result = await setLocationActive(
      owner,
      { locationId: f.locationId, active: false, expectedVersion: 1 },
      ctx(),
    );
    expect(result).toEqual({ ok: true, newVersion: 2 });
    const listed = (await listLocations(owner, ctx())).find((l) => l.id === f.locationId);
    expect(listed).toMatchObject({ id: f.locationId, active: false, version: 2 });
    expect(await getLocation(owner, { locationId: f.locationId }, ctx())).toMatchObject({
      active: false,
    });
  });

  it('FR-006 (2) reactivation keeps barbers, opening hours, shifts and closures unchanged', async () => {
    const f = await insertLocationFixture(other);
    // Child data inserted with SQL directly (tasks.md T016).
    const minh = await addBarber(f.locationId, 'Minh');
    await addBarber(f.locationId, 'Lan', false);
    await other.sql`
      INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
      VALUES (${f.locationId}, 1, 480, 1200), (${f.locationId}, 6, 540, 1080)`;
    await other.sql`
      INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
      VALUES (${minh}, 1, 480, 720), (${minh}, 1, 780, 1200)`;
    await other.sql`
      INSERT INTO location_closure (location_id, days, reason)
      VALUES (${f.locationId}, daterange('2099-01-01', '2099-01-03', '[]'), 'Sửa điện')`;
    const before = await locationSnapshot(other, f.locationId);
    const shiftsBefore = await shiftsOf(f.locationId);
    expect(shiftsBefore).toHaveLength(2);

    await setLocationActive(
      owner,
      { locationId: f.locationId, active: false, expectedVersion: 1 },
      ctx(),
    );
    const reactivated = await setLocationActive(
      owner,
      { locationId: f.locationId, active: true, expectedVersion: 2 },
      ctx(),
    );
    expect(reactivated).toEqual({ ok: true, newVersion: 3 });

    const after = await locationSnapshot(other, f.locationId);
    expect(after.children).toEqual(before.children);
    expect(after.versions).toEqual({
      'location.version': 3,
      'location.schedule_version': before.versions['location.schedule_version'],
    });
    expect(await shiftsOf(f.locationId)).toEqual(shiftsBefore);
  });

  it('VC-13 setLocationActive to the current state is a no-op (version and updated_at unchanged)', async () => {
    const f = await insertLocationFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    expect(
      await setLocationActive(
        owner,
        { locationId: f.locationId, active: true, expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 1 });
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });

  it('NFR-002 invalid "active" or an unknown key → VALIDATION_ERROR, DB unchanged', async () => {
    const f = await insertLocationFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    for (const [input, message] of [
      [
        { locationId: f.locationId, active: 'false', expectedVersion: 1 },
        LOCATION_MESSAGES.activeRequired,
      ],
      [{ locationId: f.locationId, expectedVersion: 1 }, LOCATION_MESSAGES.activeRequired],
      [
        { locationId: f.locationId, active: false, expectedVersion: 1, name: 'X' },
        INPUT_MESSAGES.unknownField,
      ],
    ] as const) {
      const error = await rejected(setLocationActive(owner, input as never, ctx()));
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.message).toBe(message);
    }
    expect(LOCATION_MESSAGES.activeRequired).toBe('Trạng thái hoạt động không hợp lệ');
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });
});

describe('FR-007 delete', () => {
  it('FR-007 (1) delete removes the location, its opening hours and closures; absent from listLocations', async () => {
    const f = await insertLocationFixture(other);
    await other.sql`
      INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
      VALUES (${f.locationId}, 2, 480, 1200)`;
    await other.sql`
      INSERT INTO location_closure (location_id, days)
      VALUES (${f.locationId}, daterange('2099-02-01', '2099-02-02', '[]'))`;
    expect(
      await deleteLocation(owner, { locationId: f.locationId, expectedVersion: 1 }, ctx()),
    ).toEqual({ ok: true });

    expect(await exists(f.locationId)).toBe(false);
    const [children] = await other.sql<{ hours: number; closures: number }[]>`
      SELECT (SELECT count(*)::int FROM opening_hours WHERE location_id = ${f.locationId}) AS hours,
             (SELECT count(*)::int FROM location_closure WHERE location_id = ${f.locationId})
               AS closures`;
    expect(children).toEqual({ hours: 0, closures: 0 });
    expect((await listLocations(owner, ctx())).map((l) => l.id)).not.toContain(f.locationId);
    const read = await rejected(getLocation(owner, { locationId: f.locationId }, ctx()));
    expect(read.code).toBe('NOT_FOUND');
  });

  it('FR-007 (1) the name of a deleted location can be used again', async () => {
    const f = await insertLocationFixture(other);
    await deleteLocation(owner, { locationId: f.locationId, expectedVersion: 1 }, ctx());
    const g = await insertLocationFixture(other);
    const renamed = await updateLocation(
      owner,
      {
        locationId: g.locationId,
        name: f.name,
        address: LOCATION_FIXTURE.address,
        phone: LOCATION_FIXTURE.phone,
        expectedVersion: 1,
      },
      ctx(),
    );
    expect(renamed).toEqual({ ok: true, newVersion: 2 });
  });

  it('FR-007 (2) D20 delete with an active or an inactive barber → RULE_VIOLATION "phải xóa thợ trước", unchanged', async () => {
    for (const active of [true, false]) {
      const f = await insertLocationFixture(other);
      await addBarber(f.locationId, 'Minh', active);
      const before = await locationSnapshot(other, f.locationId);
      const error = await rejected(
        deleteLocation(owner, { locationId: f.locationId, expectedVersion: 1 }, ctx()),
      );
      expect(error.code, `barber active=${active}`).toBe('RULE_VIOLATION');
      expect(error.status).toBe(409);
      expect(error.message).toBe(DB_MESSAGES.deleteBarbersFirst);
      expect(error.message).toBe('Cơ sở còn thợ, phải xóa thợ trước');
      expect(await locationSnapshot(other, f.locationId)).toEqual(before);
    }
  });

  it('VC-6 delete with a stale location.version → 409, the location still exists', async () => {
    const f = await insertLocationFixture(other);
    // U1 deactivates (1 → 2); U2 still holds version 1.
    await setLocationActive(
      owner,
      { locationId: f.locationId, active: false, expectedVersion: 1 },
      ctx(),
    );
    const before = await locationSnapshot(other, f.locationId);
    const error = await rejected(
      deleteLocation(owner, { locationId: f.locationId, expectedVersion: 1 }, ctx()),
    );
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(error.message).toBe(VERSION_CONFLICT_MESSAGE);
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });

  it('FR-016 (2) manager of the location cannot deactivate or delete it; DB unchanged', async () => {
    const f = await insertLocationFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    const who = manager(f.locationId);
    for (const call of [
      setLocationActive(
        who,
        { locationId: f.locationId, active: false, expectedVersion: 1 },
        ctx(),
      ),
      deleteLocation(who, { locationId: f.locationId, expectedVersion: 1 }, ctx()),
    ]) {
      expect((await rejected(call)).code).toBe('FORBIDDEN');
    }
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });

  it('C2 missing id → 404; location deleted between lookup and lock → 404 (setLocationActive, deleteLocation)', async () => {
    for (const error of [
      await rejected(
        setLocationActive(
          owner,
          { locationId: MISSING_ROW_ID, active: false, expectedVersion: 1 },
          ctx(),
        ),
      ),
      await rejected(
        deleteLocation(owner, { locationId: MISSING_ROW_ID, expectedVersion: 1 }, ctx()),
      ),
    ]) {
      expect(error.code).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
    }
    for (const op of ['setLocationActive', 'deleteLocation'] as const) {
      const f = await insertLocationFixture(other);
      const callTag = `deleted-midway-${op}`;
      testHooks.register(
        'afterResolveBeforeLock',
        async () => {
          await other.sql`DELETE FROM location WHERE id = ${f.locationId}`;
        },
        { op, callTag },
      );
      const call =
        op === 'setLocationActive'
          ? setLocationActive(
              owner,
              { locationId: f.locationId, active: false, expectedVersion: 1 },
              { db: runtime, callTag },
            )
          : deleteLocation(
              owner,
              { locationId: f.locationId, expectedVersion: 1 },
              { db: runtime, callTag },
            );
      const error = await rejected(call);
      expect(error.code, op).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
    }
  });
});

describe('D8 / C4 the two 23503 branches of deleteLocation', () => {
  // A table referencing location, created only in this test database (like appointment in F3).
  async function withReference<T>(fn: (locationId: string) => Promise<T>): Promise<T> {
    await other.sql`
      CREATE TABLE test_ref_location (
        id serial PRIMARY KEY,
        location_id uuid NOT NULL REFERENCES location (id) ON DELETE RESTRICT)`;
    try {
      const f = await insertLocationFixture(other);
      await other.sql`INSERT INTO test_ref_location (location_id) VALUES (${f.locationId})`;
      return await fn(f.locationId);
    } finally {
      await other.sql`DROP TABLE test_ref_location`;
    }
  }

  it('D8 delete branch: blocked by a test-only reference table → RULE_VIOLATION "chỉ có thể ngừng hoạt động", unchanged; deactivation still works', async () => {
    await withReference(async (locationId) => {
      const before = await locationSnapshot(other, locationId);
      const error = await rejected(
        deleteLocation(owner, { locationId, expectedVersion: 1 }, ctx()),
      );
      expect(error.code).toBe('RULE_VIOLATION');
      expect(error.status).toBe(409);
      expect(error.message).toBe(DB_MESSAGES.deactivateOnly);
      expect(error.message).toBe(
        'Dữ liệu đang được sử dụng nên không thể xóa, chỉ có thể ngừng hoạt động',
      );
      expect(await locationSnapshot(other, locationId)).toEqual(before);
      // "chỉ có thể ngừng hoạt động": the non-delete op on the same location succeeds.
      expect(
        await setLocationActive(owner, { locationId, active: false, expectedVersion: 1 }, ctx()),
      ).toEqual({ ok: true, newVersion: 2 });
    });
  });

  it('C4 non-delete branch: the same 23503 outside { operation: "delete" } → NOT_FOUND', async () => {
    await withReference(async (locationId) => {
      // Same DELETE statement as deleteLocation step 9, run through runWriteTx without the option.
      const error = await rejected(
        runWriteTx(ctx(), 'probeDeleteWithoutOption', async (tx) => {
          await tx.sql`DELETE FROM location WHERE id = ${locationId}`;
        }),
      );
      expect(error.code).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
      // deleteLocation on the same data takes the delete branch.
      const viaOp = await rejected(
        deleteLocation(owner, { locationId, expectedVersion: 1 }, ctx()),
      );
      expect(viaOp.code).toBe('RULE_VIOLATION');
      expect(await exists(locationId)).toBe(true);
    });
  });
});
