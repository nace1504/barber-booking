// T018: setServiceActive, deleteService (+ service_audit in the same transaction) and
// listServiceAudit through the service layer on real Postgres (FR-003 (2)(3)(4), FR-006 (3)(4)
// data side, FR-007 (3), D8, VC-6, VC-13 (b), NFR-002, C2, C3, C4). VC-3 / VC-4 / VC-13 / FR-016 /
// RP-2 / VC-14 also run on the rows of cases.ts and read-cases.ts.
//
// C4, the two 23503 branches of deleteService (runWriteTx(..., { operation: 'delete' })):
//   - delete branch: a row of a test-only table referencing the service with RESTRICT makes the
//     DELETE fail with 23503 → "chỉ có thể ngừng hoạt động" (D8). barber_service is CASCADE, so
//     "phải xóa thợ trước" (table barber) cannot come from deleting a service;
//   - non-delete branch: deleteService runs no other statement that can raise 23503 (R6-G4: the
//     audit INSERT has no foreign key), so the branch is covered by running the very same DELETE
//     through runWriteTx without the option (→ NOT_FOUND), next to deleteService on the same data
//     (→ RULE_VIOLATION): the option alone makes the difference.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { listWriteOps } from '../../../src/server/catalog/define-op';
import * as catalog from '../../../src/server/catalog/index';
import {
  createService,
  deleteService,
  listServiceAudit,
  listServices,
  setServiceActive,
  updateService,
} from '../../../src/server/catalog/index';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import { SERVICE_MESSAGES } from '../../../src/server/catalog/schemas/service';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { runWriteTx } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import {
  auditCountOf,
  insertLocationFixture,
  insertServiceFixture,
  MISSING_ROW_ID,
  serviceSnapshot,
  TEST_OWNER,
  uniqueName,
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

/** Plan "Bảng mã lỗi" and D8, word for word (C3). */
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const FORBIDDEN_MESSAGE = 'Bạn không có quyền thực hiện thao tác này';
const UNAUTHENTICATED_MESSAGE = 'Vui lòng đăng nhập';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';
const DEACTIVATE_ONLY_MESSAGE =
  'Dữ liệu đang được sử dụng nên không thể xóa, chỉ có thể ngừng hoạt động';

function manager(locationId: string): Actor {
  return {
    userId: '00000000-0000-4000-8000-0000000000b2',
    displayName: 'Quản lý',
    role: 'manager',
    locationId,
  };
}

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

async function serviceExists(serviceId: string): Promise<boolean> {
  const [row] = await other.sql`SELECT 1 FROM service WHERE id = ${serviceId}`;
  return row !== undefined;
}

/** A barber of a new location, assigned to `serviceId` with SQL (tasks.md T018). */
async function assign(serviceId: string): Promise<string> {
  const loc = await insertLocationFixture(other);
  const [barber] = await other.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name) VALUES (${loc.locationId}, 'Minh')
    RETURNING id`;
  await other.sql`INSERT INTO barber_service (barber_id, service_id) VALUES (${barber!.id}, ${serviceId})`;
  return barber!.id;
}

async function assignmentsOf(serviceId: string): Promise<string[]> {
  const rows = await other.sql<{ barber_id: string }[]>`
    SELECT barber_id FROM barber_service WHERE service_id = ${serviceId} ORDER BY barber_id`;
  return rows.map((r) => r.barber_id);
}

describe('FR-006 deactivate and reactivate a service', () => {
  it('FR-006 (4) reactivation keeps assignments (and deactivation, FR-006 (3), keeps them too); one entry each', async () => {
    const f = await insertServiceFixture(other);
    const barberId = await assign(f.serviceId);
    expect(
      await setServiceActive(
        owner,
        { serviceId: f.serviceId, active: false, expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect((await listServices(owner, ctx())).find((s) => s.id === f.serviceId)).toMatchObject({
      active: false,
      version: 2,
    });
    expect(await assignmentsOf(f.serviceId)).toEqual([barberId]);

    expect(
      await setServiceActive(
        owner,
        { serviceId: f.serviceId, active: true, expectedVersion: 2 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 3 });
    expect(await assignmentsOf(f.serviceId)).toEqual([barberId]);

    const log = await listServiceAudit(owner, { serviceId: f.serviceId }, ctx());
    expect(log.map((e) => [e.action, e.serviceName, e.changes, e.actorName])).toEqual([
      ['reactivate', f.name, [{ field: 'active', before: false, after: true }], owner.displayName],
      ['deactivate', f.name, [{ field: 'active', before: true, after: false }], owner.displayName],
    ]);
  });

  it('VC-13 setServiceActive to the current state → no-op: version, updated_at and log unchanged', async () => {
    const f = await insertServiceFixture(other);
    const before = await serviceSnapshot(other, f.serviceId);
    expect(
      await setServiceActive(
        owner,
        { serviceId: f.serviceId, active: true, expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 1 });
    expect(await serviceSnapshot(other, f.serviceId)).toEqual(before);
    expect(await auditCountOf(other, f.serviceId)).toBe(0);
  });

  it('VC-6 U1 renames S (1 → 2), U2 deactivates with version 1 → 409, S still active, no entry', async () => {
    const f = await insertServiceFixture(other);
    await updateService(
      owner,
      {
        serviceId: f.serviceId,
        name: `${f.name} mới`,
        description: null,
        durationMin: 30,
        priceVnd: 100_000,
        expectedVersion: 1,
      },
      ctx(),
    );
    const before = await serviceSnapshot(other, f.serviceId);
    const error = await rejected(
      setServiceActive(owner, { serviceId: f.serviceId, active: false, expectedVersion: 1 }, ctx()),
    );
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(error.message).toBe(VERSION_CONFLICT_MESSAGE);
    const after = await serviceSnapshot(other, f.serviceId);
    expect(after).toEqual(before);
    expect(after.children).toMatchObject({ service: { active: true } });
  });

  it('NFR-002 invalid "active" or an unknown key → VALIDATION_ERROR naming the field, DB unchanged', async () => {
    const f = await insertServiceFixture(other);
    const before = await serviceSnapshot(other, f.serviceId);
    for (const [input, message] of [
      [
        { serviceId: f.serviceId, active: 'false', expectedVersion: 1 },
        SERVICE_MESSAGES.activeRequired,
      ],
      [{ serviceId: f.serviceId, expectedVersion: 1 }, SERVICE_MESSAGES.activeRequired],
      [
        { serviceId: f.serviceId, active: false, expectedVersion: 1, priceVnd: 1 },
        INPUT_MESSAGES.unknownField,
      ],
    ] as const) {
      const error = await rejected(setServiceActive(owner, input as never, ctx()));
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.message).toBe(message);
    }
    expect(SERVICE_MESSAGES.activeRequired).toBe('Trạng thái hoạt động không hợp lệ');
    expect(await serviceSnapshot(other, f.serviceId)).toEqual(before);
  });
});

describe('FR-007 delete a service', () => {
  it('FR-007 (3) delete removes the service and its assignments; absent from listServices', async () => {
    const f = await insertServiceFixture(other);
    await assign(f.serviceId);
    expect(await assignmentsOf(f.serviceId)).toHaveLength(1);
    expect(
      await deleteService(owner, { serviceId: f.serviceId, expectedVersion: 1 }, ctx()),
    ).toEqual({ ok: true });
    expect(await serviceExists(f.serviceId)).toBe(false);
    expect(await assignmentsOf(f.serviceId)).toEqual([]);
    expect((await listServices(owner, ctx())).map((s) => s.id)).not.toContain(f.serviceId);
  });

  it('FR-003 (2) after delete, old entries remain and a delete entry is added (newest first)', async () => {
    const name = uniqueName('Dịch vụ');
    const { id } = await createService(
      owner,
      { name, description: 'Gội', durationMin: 30, priceVnd: 100_000 },
      ctx(),
    );
    await updateService(
      owner,
      {
        serviceId: id,
        name,
        description: 'Gội',
        durationMin: 30,
        priceVnd: 120_000,
        expectedVersion: 1,
      },
      ctx(),
    );
    const beforeDelete = await listServiceAudit(owner, { serviceId: id }, ctx());
    expect(beforeDelete.map((e) => e.action)).toEqual(['update', 'create']);

    await deleteService(owner, { serviceId: id, expectedVersion: 2 }, ctx());
    const log = await listServiceAudit(owner, { serviceId: id }, ctx());
    expect(log.map((e) => e.action)).toEqual(['delete', 'update', 'create']);
    // The older entries are exactly the ones read before the deletion.
    expect(log.slice(1)).toEqual(beforeDelete);
    expect(log[0]).toMatchObject({
      serviceId: id,
      serviceName: name,
      actorUserId: owner.userId,
      actorName: owner.displayName,
      // The last stored values, with the stable keys of the log (column names).
      changes: [
        { field: 'name', before: name, after: null },
        { field: 'description', before: 'Gội', after: null },
        { field: 'duration_min', before: 30, after: null },
        { field: 'price_vnd', before: 120_000, after: null },
      ],
    });
    expect(log[0]!.occurredAt).toBeInstanceOf(Date);
    expect(Number(log[0]!.id)).toBeGreaterThan(Number(log[1]!.id));
  });

  it('VC-6 delete with a stale service.version → 409, the service still exists, no entry', async () => {
    const f = await insertServiceFixture(other);
    await setServiceActive(
      owner,
      { serviceId: f.serviceId, active: false, expectedVersion: 1 },
      ctx(),
    );
    const before = await serviceSnapshot(other, f.serviceId);
    const error = await rejected(
      deleteService(owner, { serviceId: f.serviceId, expectedVersion: 1 }, ctx()),
    );
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(error.message).toBe(VERSION_CONFLICT_MESSAGE);
    expect(await serviceSnapshot(other, f.serviceId)).toEqual(before);
  });

  it('C2 missing id → 404; service deleted between lookup and lock → 404, nothing logged', async () => {
    for (const error of [
      await rejected(
        setServiceActive(
          owner,
          { serviceId: MISSING_ROW_ID, active: false, expectedVersion: 1 },
          ctx(),
        ),
      ),
      await rejected(
        deleteService(owner, { serviceId: MISSING_ROW_ID, expectedVersion: 1 }, ctx()),
      ),
    ]) {
      expect(error.code).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
    }
    for (const op of ['setServiceActive', 'deleteService'] as const) {
      const f = await insertServiceFixture(other);
      const callTag = `deleted-midway-${op}`;
      testHooks.register(
        'afterResolveBeforeLock',
        async () => {
          await other.sql`DELETE FROM service WHERE id = ${f.serviceId}`;
        },
        { op, callTag },
      );
      const call =
        op === 'setServiceActive'
          ? setServiceActive(
              owner,
              { serviceId: f.serviceId, active: false, expectedVersion: 1 },
              { db: runtime, callTag },
            )
          : deleteService(
              owner,
              { serviceId: f.serviceId, expectedVersion: 1 },
              { db: runtime, callTag },
            );
      const error = await rejected(call);
      expect(error.code, op).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
      expect(await auditCountOf(other, f.serviceId)).toBe(0);
    }
  });
});

describe('D8 / C4 the two 23503 branches of deleteService', () => {
  // A table referencing service with RESTRICT, created only in this test database (like
  // appointment in F3).
  async function withReference<T>(fn: (serviceId: string) => Promise<T>): Promise<T> {
    await other.sql`
      CREATE TABLE test_ref_service (
        id serial PRIMARY KEY,
        service_id uuid NOT NULL REFERENCES service (id) ON DELETE RESTRICT)`;
    try {
      const f = await insertServiceFixture(other);
      await other.sql`INSERT INTO test_ref_service (service_id) VALUES (${f.serviceId})`;
      return await fn(f.serviceId);
    } finally {
      await other.sql`DROP TABLE test_ref_service`;
    }
  }

  it('D8 delete branch: blocked by a test-only reference table → RULE_VIOLATION "chỉ có thể ngừng hoạt động", unchanged, no entry; deactivation still works', async () => {
    await withReference(async (serviceId) => {
      const before = await serviceSnapshot(other, serviceId);
      const error = await rejected(deleteService(owner, { serviceId, expectedVersion: 1 }, ctx()));
      expect(error.code).toBe('RULE_VIOLATION');
      expect(error.status).toBe(409);
      expect(error.message).toBe(DB_MESSAGES.deactivateOnly);
      expect(error.message).toBe(DEACTIVATE_ONLY_MESSAGE);
      expect(await serviceSnapshot(other, serviceId)).toEqual(before);
      expect(
        await setServiceActive(owner, { serviceId, active: false, expectedVersion: 1 }, ctx()),
      ).toEqual({ ok: true, newVersion: 2 });
    });
  });

  it('C4 non-delete branch: the same 23503 outside { operation: "delete" } → NOT_FOUND', async () => {
    await withReference(async (serviceId) => {
      // Same DELETE statement as deleteService step 9, run through runWriteTx without the option.
      const error = await rejected(
        runWriteTx(ctx(), 'probeDeleteWithoutOption', async (tx) => {
          await tx.sql`DELETE FROM service WHERE id = ${serviceId}`;
        }),
      );
      expect(error.code).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
      const viaOp = await rejected(deleteService(owner, { serviceId, expectedVersion: 1 }, ctx()));
      expect(viaOp.code).toBe('RULE_VIOLATION');
      expect(await serviceExists(serviceId)).toBe(true);
      // R6-G4: the branch above relies on the audit INSERT never raising 23503, i.e. on
      // service_audit having no foreign key at all.
      const fks = await other.sql`
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'service_audit'::regclass AND contype = 'f'`;
      expect(fks).toHaveLength(0);
    });
  });
});

describe('FR-003 the service log', () => {
  it('FR-003 (3) manager → FORBIDDEN and null actor (khách) → UNAUTHENTICATED on listServiceAudit; no public function exposes audit', async () => {
    const f = await insertServiceFixture(other);
    const own = await insertLocationFixture(other);
    const denied = await rejected(
      listServiceAudit(manager(own.locationId), { serviceId: f.serviceId }, ctx()),
    );
    expect([denied.code, denied.status, denied.message]).toEqual([
      'FORBIDDEN',
      403,
      FORBIDDEN_MESSAGE,
    ]);
    const guest = await rejected(listServiceAudit(null, { serviceId: f.serviceId }, ctx()));
    expect([guest.code, guest.status, guest.message]).toEqual([
      'UNAUTHENTICATED',
      401,
      UNAUTHENTICATED_MESSAGE,
    ]);
    // The only exported function about the log is listServiceAudit, a read op.
    const auditExports = Object.entries(catalog)
      .filter(([name, value]) => typeof value === 'function' && /audit/i.test(name))
      .map(([name]) => name);
    expect(auditExports).toEqual(['listServiceAudit']);
    expect(catalog.READ_OPS).toContain('listServiceAudit');
    // listServices (owner and managers) carries no log field.
    const listed = (await listServices(owner, ctx())).find((s) => s.id === f.serviceId);
    expect(Object.keys(listed!).sort()).toEqual(
      ['active', 'description', 'durationMin', 'id', 'name', 'priceVnd', 'version'].sort(),
    );
  });

  it('FR-003 (4) catalog exports no function that updates or deletes audit entries (write-op registry)', () => {
    // No write op is about the log: every write op names a catalog entity, none the audit.
    const writeOps = listWriteOps().map((m) => m.name);
    expect(writeOps.filter((name) => /audit/i.test(name))).toEqual([]);
    // Every exported function is a registered write op or a read op (VC-14), so the list above
    // covers every way to write through the catalog.
    const exported = Object.entries(catalog)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name);
    expect(
      exported.filter((name) => !writeOps.includes(name) && !catalog.READ_OPS.includes(name)),
    ).toEqual([]);
  });

  it('listServiceAudit: missing or non-UUID id → 404; unknown key → 422; empty log of an existing service → []', async () => {
    for (const serviceId of [MISSING_ROW_ID, 'not-a-uuid']) {
      const error = await rejected(listServiceAudit(owner, { serviceId }, ctx()));
      expect(error.code, serviceId).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
    }
    const f = await insertServiceFixture(other);
    const bad = await rejected(
      listServiceAudit(owner, { serviceId: f.serviceId, extra: 1 } as never, ctx()),
    );
    expect([bad.code, bad.message]).toEqual(['VALIDATION_ERROR', INPUT_MESSAGES.unknownField]);
    expect(await listServiceAudit(owner, { serviceId: f.serviceId.toUpperCase() }, ctx())).toEqual(
      [],
    );
  });

  it('FR-003 (3) manager on a deleted service that still has entries → FORBIDDEN, no data', async () => {
    const { id } = await createService(
      owner,
      { name: uniqueName('Dịch vụ'), description: null, durationMin: 30, priceVnd: 100_000 },
      ctx(),
    );
    await deleteService(owner, { serviceId: id, expectedVersion: 1 }, ctx());
    expect(await serviceExists(id)).toBe(false);
    expect(await auditCountOf(other, id)).toBe(2);
    const own = await insertLocationFixture(other);
    const result = await outcomeOf(
      listServiceAudit(manager(own.locationId), { serviceId: id }, ctx()),
    );
    expect(result.value).toBeUndefined();
    expect(result.error).toBeInstanceOf(AppError);
    const denied = result.error as AppError;
    expect([denied.code, denied.status, denied.message]).toEqual([
      'FORBIDDEN',
      403,
      FORBIDDEN_MESSAGE,
    ]);
  });

  it('listServiceAudit: owner with the id of a location or a barber → 404', async () => {
    const f = await insertServiceFixture(other);
    const barberId = await assign(f.serviceId);
    const loc = await insertLocationFixture(other);
    for (const serviceId of [loc.locationId, barberId]) {
      const error = await rejected(listServiceAudit(owner, { serviceId }, ctx()));
      expect(error.code, serviceId).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
    }
  });
});
