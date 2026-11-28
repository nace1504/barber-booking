// Shared parameter table of write functions (tasks.md "Quy ước chung", T013). Every functional
// task (T015-T028) adds one row per write op it defines; rp02-lock-required (T013) and the
// VC-3 / VC-4 / VC-13 / FR-016 / VC-14 tests (T013b) run for every row automatically.
import type { Actor } from '../../../src/server/auth/actor';
import type { WriteOp } from '../../../src/server/catalog/define-op';
import type { DbClient } from '../../../src/server/db/client';
import type { WriteContext } from '../../../src/server/db/tx';

/** Row whose lock the op must take first (ADR-0002 Q2): its location, or the service it edits. */
export type LockTarget = { table: 'location' | 'service'; id: string };

/** What must not change when a call is rejected or is a no-op (VC-3, VC-4, VC-13). */
export type CaseSnapshot = {
  /** Version columns of the unit and its parents, e.g. `{ 'barber.schedule_version': 3 }`. */
  versions: Record<string, number>;
  /** Child rows of the unit (shifts, assignments, closures...), in a stable order. */
  children: unknown;
  /** service_audit entries of the service involved (0 for non-service ops). */
  auditEntries: number;
  /** `updated_at` of the unit row (ISO string), null when the op has no unit row. */
  updatedAt: string | null;
};

/**
 * One row of the table. `F` is the fixture built by `setup`; `I` the input of the op.
 * Methods (not function properties) so that rows of any `F`/`I` fit in `WRITE_CASES`.
 *
 * Input convention (plan "Kiểm phiên bản"): an op with a versionUnit takes `expectedVersion` as a
 * top-level key of its input object; the VC-3 / VC-4 / VC-13 tests set or remove that key.
 */
export interface WriteCase<F = unknown, I = unknown> {
  /** The op under test, declared through defineWriteOp (name, action, versionUnit, kind). */
  readonly op: WriteOp;
  /** Inserts the data the op needs (migrator client of the file's database) and returns ids. */
  setup(db: DbClient): Promise<F>;
  /** Calls the op through the service layer with the given context (client, callTag). */
  call(ctx: WriteContext, actor: Actor | null, input: I): Promise<unknown>;
  /** An input that succeeds for the owner on fresh fixture data. */
  validInput(fixture: F): I;
  /** An input equal to the stored state (update/setActive/replace ops; VC-13). */
  noOpInput?(fixture: F): I;
  /** Row the op must lock first; omitted only for ops in LOCK_EXEMPT_OPS (RP-2). */
  lockTarget?(fixture: F): LockTarget;
  /** Id of the row carrying the op's versionUnit (VC-3 / VC-13 set its version); ops with a versionUnit. */
  unitId?(fixture: F): string;
  /**
   * Like validInput but targeting an id that does not exist (FR-016 / QĐ-G2-2). Required for every
   * op except the creations without a target of TARGETLESS_CREATE_OPS; createBarber needs one
   * (a location that does not exist).
   */
  missingInput?(fixture: F): I;
  /** Reads the state that a rejected or no-op call must leave unchanged. */
  snapshot(db: DbClient, fixture: F): Promise<CaseSnapshot>;
}

/** Keeps the fixture/input types of a row while storing it in WRITE_CASES. */
export function writeCase<F, I>(row: WriteCase<F, I>): WriteCase {
  return row as WriteCase;
}

/**
 * RP-2 exemption list of rp02-lock-required.test.ts, fixed (owner decision 2026-11-29):
 * createLocation and createService have no row to lock (name uniqueness is enforced by UNIQUE in
 * the database). createBarber is not exempt: it locks the location it joins. Kept here (not in a
 * test file) so that rp02-lock-required and vc14-registry (T013b) import the same list.
 * Not the same list as TARGETLESS_CREATE_OPS on purpose (R3-G5, see there).
 */
export const LOCK_EXEMPT_OPS: readonly string[] = ['createLocation', 'createService'];

/**
 * Creations without a target (review R2-2, owner decision): no existing row is named by the input,
 * so FR-016 has no "missing id → 404 before 403" check for them. Every other op, createBarber
 * included (its target is the location it joins), must have missingInput and is checked.
 *
 * Deliberately separate from LOCK_EXEMPT_OPS even though both hold the same two names today
 * (R3-G5): this list is about permissions (FR-016, 404 before 403), LOCK_EXEMPT_OPS is about
 * locking (RP-2). A future op may need a lock but have no target, or the reverse, so the lists may
 * diverge; do not merge them.
 */
export const TARGETLESS_CREATE_OPS: readonly string[] = ['createLocation', 'createService'];

/** Owner actor used by success-path calls. */
export const TEST_OWNER: Actor = {
  userId: '00000000-0000-4000-8000-000000000001',
  displayName: 'Chủ thương hiệu (test)',
  role: 'owner',
  locationId: null,
};

/** Rows of every write op; empty until T015 adds the first functions. */
export const WRITE_CASES: readonly WriteCase[] = [];
