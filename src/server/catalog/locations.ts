// Locations (FR-001, FR-006, FR-007, D20; plan F1 "Giao diện (API mức lớp dịch vụ)").
// Write functions follow the 10-step protocol of the plan ("Giao thức trên máy chủ"):
//   1 actor → 2 validate (expectedVersion first) → 3 resolve (404) → 4 authorize (403) →
//   5 withLocationLock (404) → 6 lockVersionRow (404 / 409) → 7 no-op → 8 rules → 9 write + bump.
// Every write runs through runWriteTx (retries, BUSY, mapDbError). Signature: (actor, input, ctx);
// `ctx` is built by server code or tests only (database client, lock timeout, call tag).
import { compareVi } from '../../lib/normalize';
import type { Actor } from '../auth/actor';
import { authorize, requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { getDbClient } from '../db/client';
import { DB_MESSAGES, mapDbError } from '../db/errors';
import { runWriteTx, withLocationLock, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { AppError } from '../errors';
import { defineWriteOp } from './define-op';
import {
  createLocationSchema,
  deleteLocationSchema,
  getLocationSchema,
  setLocationActiveSchema,
  updateLocationSchema,
  type CreateLocationInput,
  type DeleteLocationInput,
  type GetLocationInput,
  type SetLocationActiveInput,
  type UpdateLocationInput,
} from './schemas/location';
import { expectedVersionOf, parseInput } from './schemas/parse';
import type { CreateResult, DeleteResult, ReadContext, WriteResult } from './types';
import { parseExpectedVersion } from './version';

/** A location as the admin screens see it (with both version units, QĐ-G2-1). */
export type LocationView = {
  id: string;
  name: string;
  address: string;
  phone: string;
  active: boolean;
  /** `location.version`: name, address, phone, active state, deletion. */
  version: number;
  /** `location.schedule_version`: opening hours and closures. */
  scheduleVersion: number;
};

type LocationRow = {
  id: string;
  name: string;
  address: string;
  phone: string;
  active: boolean;
  version: number;
  schedule_version: number;
};

function toView(row: LocationRow): LocationView {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    phone: row.phone,
    active: row.active,
    version: row.version,
    scheduleVersion: row.schedule_version,
  };
}

/** Admin reads: any database error becomes an AppError (C1: no raw error reaches the client). */
async function runRead<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw mapDbError(error);
  }
}

/** FR-001: creates an active location. Owner only; no target and no lock (LOCK_EXEMPT_OPS). */
export const createLocation = defineWriteOp(
  { name: 'createLocation', action: 'createLocation', versionUnit: null, kind: 'create' },
  async (
    actor: Actor | null,
    input: CreateLocationInput,
    ctx: WriteContext = {},
  ): Promise<CreateResult> => {
    const who = requireActor(actor); // 1
    const data = parseInput(createLocationSchema, input); // 2
    authorize(who, 'createLocation', null); // 4 (no existing target: step 3 does not apply)
    // Name uniqueness (G-5) is enforced by location_name_key_unique; 23505 → RULE_VIOLATION.
    return runWriteTx(ctx, 'createLocation', async (tx) => {
      const [row] = await tx.sql<{ id: string; version: number }[]>`
        INSERT INTO location (name, address, phone)
        VALUES (${data.name}, ${data.address}, ${data.phone})
        RETURNING id, version`;
      return { ok: true as const, id: row!.id, newVersion: row!.version };
    });
  },
);

/** FR-001 (6)(7): edits name, address and phone (all three sent). Owner only; location.version. */
export const updateLocation = defineWriteOp(
  {
    name: 'updateLocation',
    action: 'updateLocation',
    versionUnit: 'location.version',
    kind: 'update',
  },
  async (
    actor: Actor | null,
    input: UpdateLocationInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(updateLocationSchema, input);
    return runWriteTx(ctx, 'updateLocation', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'updateLocation',
        'location',
        data.locationId,
      ); // 3, 4
      return withLocationLock(tx, target.id, async () => {
        // 5
        const current = await lockVersionRow(tx, 'location', target.id, 'version', expected); // 6
        const [row] = await tx.sql<{ name: string; address: string; phone: string }[]>`
          SELECT name, address, phone FROM location WHERE id = ${target.id}`;
        // 7: compared after normalization, the name as the exact stored string (not name_key).
        if (row!.name === data.name && row!.address === data.address && row!.phone === data.phone) {
          return { ok: true as const, newVersion: current };
        }
        // 9 (8: name uniqueness is location_name_key_unique; 23505 → RULE_VIOLATION).
        await tx.sql`
          UPDATE location SET name = ${data.name}, address = ${data.address}, phone = ${data.phone}
          WHERE id = ${target.id}`;
        const newVersion = await bumpVersion(tx, 'location', target.id, 'version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);

/**
 * FR-006 (1)(2): deactivates or reactivates a location. Owner only; location.version. Only the
 * `active` flag changes: barbers, opening hours, shifts and closures are kept untouched, so they
 * apply again after reactivation. Requesting the current state is a no-op (VC-13).
 */
export const setLocationActive = defineWriteOp(
  {
    name: 'setLocationActive',
    action: 'setLocationActive',
    versionUnit: 'location.version',
    kind: 'setActive',
  },
  async (
    actor: Actor | null,
    input: SetLocationActiveInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(setLocationActiveSchema, input);
    return runWriteTx(ctx, 'setLocationActive', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'setLocationActive',
        'location',
        data.locationId,
      ); // 3, 4
      return withLocationLock(tx, target.id, async () => {
        // 5
        const current = await lockVersionRow(tx, 'location', target.id, 'version', expected); // 6
        const [row] = await tx.sql<{ active: boolean }[]>`
          SELECT active FROM location WHERE id = ${target.id}`;
        if (row!.active === data.active) return { ok: true as const, newVersion: current }; // 7
        await tx.sql`UPDATE location SET active = ${data.active} WHERE id = ${target.id}`; // 9
        const newVersion = await bumpVersion(tx, 'location', target.id, 'version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);

/**
 * FR-007 (1)(2), D20, D8: deletes a location with no barber (active or not). Owner only; checks
 * location.version only (plan "Kiểm phiên bản"). Opening hours and closures go with it (CASCADE).
 * - a barber left → RULE_VIOLATION "phải xóa thợ trước" (checked under the location lock; the
 *   RESTRICT foreign key of barber is the last line);
 * - any other row referencing the location (appointment from F3) makes the DELETE fail with
 *   23503, mapped by runWriteTx with `operation: 'delete'` to "chỉ có thể ngừng hoạt động"
 *   (by table name, never by message text; decision of 2026-11-29).
 * Limit (R6-G4): `{ operation: 'delete' }` applies to the whole transaction, so a 23503 raised by
 * any other statement of this function would be reported as a deletion error too. Keep the
 * DELETE the only statement here that can raise 23503 (same rule for deleteService, T018, and
 * deleteBarber, T020).
 */
export const deleteLocation = defineWriteOp(
  {
    name: 'deleteLocation',
    action: 'deleteLocation',
    versionUnit: 'location.version',
    kind: 'delete',
  },
  async (
    actor: Actor | null,
    input: DeleteLocationInput,
    ctx: WriteContext = {},
  ): Promise<DeleteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(deleteLocationSchema, input);
    return runWriteTx(
      ctx,
      'deleteLocation',
      async (tx) => {
        const target = await resolveAndAuthorize(
          tx,
          who,
          'deleteLocation',
          'location',
          data.locationId,
        ); // 3, 4
        return withLocationLock(tx, target.id, async () => {
          // 5
          const current = await lockVersionRow(tx, 'location', target.id, 'version', expected); // 6
          // 8: D20. A barber added concurrently needs this lock too (createBarber), and a raw
          // INSERT would wait on its foreign-key check, so the count is final until COMMIT.
          const [barbers] = await tx.sql<{ any: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM barber WHERE location_id = ${target.id}) AS any`;
          if (barbers!.any) throw new AppError('RULE_VIOLATION', DB_MESSAGES.deleteBarbersFirst);
          // 9: the version condition is defence in depth (the row is locked since step 6).
          const deleted = await tx.sql`
            DELETE FROM location WHERE id = ${target.id} AND version = ${current}`;
          if (deleted.count !== 1) throw new AppError('VERSION_CONFLICT');
          return { ok: true as const };
        });
      },
      { operation: 'delete' },
    );
  },
);

/**
 * Admin list (FR-001 (1), FR-006 (1)): the owner sees every location, active or not; a manager
 * only their own location (authorize gets `actor.locationId` as the target, review G7). Sorted by
 * name in Vietnamese order (GA-10). Read on every call, never cached (NFR-004).
 */
export async function listLocations(
  actor: Actor | null,
  ctx: ReadContext = {},
): Promise<LocationView[]> {
  const who = requireActor(actor);
  const scope = who.role === 'owner' ? null : who.locationId;
  authorize(who, 'listLocations', scope);
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const rows =
      scope === null
        ? await db.sql<LocationRow[]>`
            SELECT id, name, address, phone, active, version, schedule_version FROM location`
        : await db.sql<LocationRow[]>`
            SELECT id, name, address, phone, active, version, schedule_version FROM location
            WHERE id = ${scope}`;
    return rows.map(toView).sort((a, b) => compareVi(a.name, b.name));
  });
}

/** One location with its versions (form of the edit screen). Missing id → 404 before 403. */
export async function getLocation(
  actor: Actor | null,
  input: GetLocationInput,
  ctx: ReadContext = {},
): Promise<LocationView> {
  const who = requireActor(actor);
  const { locationId } = parseInput(getLocationSchema, input);
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const target = await resolveAndAuthorize(db, who, 'getLocation', 'location', locationId);
    const [row] = await db.sql<LocationRow[]>`
      SELECT id, name, address, phone, active, version, schedule_version FROM location
      WHERE id = ${target.id}`;
    // Deleted between the lookup and this read (C2) → 404.
    if (!row) throw new AppError('NOT_FOUND');
    return toView(row);
  });
}
