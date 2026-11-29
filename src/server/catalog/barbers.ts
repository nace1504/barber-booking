// Barbers (FR-004, A5, D11, D20; plan F1 "Giao diện", "Kiểm phiên bản"). Write functions follow
// the 10-step protocol of the plan (see locations.ts). A barber belongs to one location for life
// (A5: no location field in any edit input, and the barber_location_id_immutable trigger), so
// every write takes the lock of that location first (withLocationLock), then the barber row
// (lockVersionRow, barber.version). Signature: (actor, input, ctx); `ctx` is built by server
// code or tests only.
import { compareVi } from '../../lib/normalize';
import type { Actor } from '../auth/actor';
import { requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { getDbClient } from '../db/client';
import { runWriteTx, withLocationLock, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { AppError } from '../errors';
import { testHooks } from '../test-hooks';
import { defineWriteOp } from './define-op';
import { runRead } from './read';
import {
  BARBER_MESSAGES,
  createBarberSchema,
  deleteBarberSchema,
  getBarberSchema,
  listBarbersSchema,
  renameBarberSchema,
  setBarberActiveSchema,
  type CreateBarberInput,
  type DeleteBarberInput,
  type GetBarberInput,
  type ListBarbersInput,
  type RenameBarberInput,
  type SetBarberActiveInput,
} from './schemas/barber';
import { expectedVersionOf, parseInput } from './schemas/parse';
import type { CreateResult, DeleteResult, ReadContext, WriteResult } from './types';
import { parseExpectedVersion } from './version';

/** A barber as the admin screens see it (with its three version units, plan "Kiểm phiên bản"). */
export type BarberView = {
  id: string;
  locationId: string;
  displayName: string;
  active: boolean;
  /** `barber.version`: name, active state, deletion. */
  version: number;
  /** `barber.services_version`: the set of assigned services. */
  servicesVersion: number;
  /** `barber.schedule_version`: weekly template, exceptions, time off. */
  scheduleVersion: number;
};

type BarberRow = {
  id: string;
  location_id: string;
  display_name: string;
  active: boolean;
  version: number;
  services_version: number;
  schedule_version: number;
};

function toView(row: BarberRow): BarberView {
  return {
    id: row.id,
    locationId: row.location_id,
    displayName: row.display_name,
    active: row.active,
    version: row.version,
    servicesVersion: row.services_version,
    scheduleVersion: row.schedule_version,
  };
}

/**
 * FR-004 (1)(2)(4)(5): adds an active barber to an active location. Owner on any location, a
 * manager on their own (the location is resolved first: missing → 404 before 403, QĐ-G2-2).
 * Takes the location lock (not exempt from RP-2): deactivating or deleting the location
 * (setLocationActive, deleteLocation) take it too, so the "active" check below and the D20 check
 * of deleteLocation ("phải xóa thợ trước") both see a final state.
 * - inactive location → RULE_VIOLATION "Cơ sở đang ngừng hoạt động, hãy kích hoạt lại cơ sở
 *   trước khi thêm thợ";
 * - same name in the location (case-insensitive, inactive barbers included) → 23505 on
 *   barber_location_name_key_unique → RULE_VIOLATION "Tên thợ đã tồn tại ở cơ sở này".
 */
export const createBarber = defineWriteOp(
  { name: 'createBarber', action: 'createBarber', versionUnit: null, kind: 'create' },
  async (
    actor: Actor | null,
    input: CreateBarberInput,
    ctx: WriteContext = {},
  ): Promise<CreateResult> => {
    const who = requireActor(actor); // 1
    const data = parseInput(createBarberSchema, input); // 2
    return runWriteTx(ctx, 'createBarber', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'createBarber',
        'location',
        data.locationId,
      ); // 3, 4
      return withLocationLock(tx, target.id, async () => {
        // 5 (deleted since step 3 → 404)
        const [location] = await tx.sql<{ active: boolean }[]>`
          SELECT active FROM location WHERE id = ${target.id}`;
        // 8: FR-004 (2). Name uniqueness is barber_location_name_key_unique (23505).
        if (!location!.active) {
          throw new AppError('RULE_VIOLATION', BARBER_MESSAGES.locationInactive);
        }
        await testHooks.run('betweenCheckAndWrite', tx.call);
        const [row] = await tx.sql<{ id: string; version: number }[]>`
          INSERT INTO barber (location_id, display_name)
          VALUES (${target.id}, ${data.displayName})
          RETURNING id, version`;
        return { ok: true as const, id: row!.id, newVersion: row!.version };
      });
    });
  },
);

/**
 * FR-004 (4)(6), VC-1, VC-12, VC-13 (c): renames a barber. Owner on any location, a manager on
 * their own; barber.version. The location stays (A5: not part of the input). The new name is
 * compared with the stored one as the exact normalized string (not name_key), so "minh" → "Minh"
 * is a change; an equal name is a no-op with the same version (VC-13).
 */
export const renameBarber = defineWriteOp(
  {
    name: 'renameBarber',
    action: 'renameBarber',
    versionUnit: 'barber.version',
    kind: 'update',
  },
  async (
    actor: Actor | null,
    input: RenameBarberInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(renameBarberSchema, input);
    return runWriteTx(ctx, 'renameBarber', async (tx) => {
      const target = await resolveAndAuthorize(tx, who, 'renameBarber', 'barber', data.barberId); // 3, 4
      // A barber always has a location (NOT NULL), so locationId is set for this kind.
      return withLocationLock(tx, target.locationId!, async () => {
        // 5
        const current = await lockVersionRow(tx, 'barber', target.id, 'version', expected); // 6
        const [row] = await tx.sql<{ display_name: string }[]>`
          SELECT display_name FROM barber WHERE id = ${target.id}`;
        if (row!.display_name === data.displayName) {
          return { ok: true as const, newVersion: current }; // 7
        }
        // 8: name uniqueness is barber_location_name_key_unique (23505 → RULE_VIOLATION).
        await testHooks.run('betweenCheckAndWrite', tx.call);
        await tx.sql`
          UPDATE barber SET display_name = ${data.displayName} WHERE id = ${target.id}`; // 9
        const newVersion = await bumpVersion(tx, 'barber', target.id, 'version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);

/**
 * FR-006 (5)(6): deactivates or reactivates a barber. Owner on any location, a manager on their
 * own; barber.version. Assignments, weekly template, exceptions and time off are kept as they
 * are (only `active` changes). Requesting the current state is a no-op (VC-13).
 */
export const setBarberActive = defineWriteOp(
  {
    name: 'setBarberActive',
    action: 'setBarberActive',
    versionUnit: 'barber.version',
    kind: 'setActive',
  },
  async (
    actor: Actor | null,
    input: SetBarberActiveInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(setBarberActiveSchema, input);
    return runWriteTx(ctx, 'setBarberActive', async (tx) => {
      const target = await resolveAndAuthorize(tx, who, 'setBarberActive', 'barber', data.barberId); // 3, 4
      return withLocationLock(tx, target.locationId!, async () => {
        // 5
        const current = await lockVersionRow(tx, 'barber', target.id, 'version', expected); // 6
        // Assumes the FOR UPDATE row lock of step 6: the row cannot change or vanish before this
        // read. With the skipVersionCheck test hook the row is not locked, so this holds only
        // through the location lock (every barber write takes it).
        const [row] = await tx.sql<{ active: boolean }[]>`
          SELECT active FROM barber WHERE id = ${target.id}`;
        if (row!.active === data.active) return { ok: true as const, newVersion: current }; // 7
        await tx.sql`UPDATE barber SET active = ${data.active} WHERE id = ${target.id}`; // 9
        const newVersion = await bumpVersion(tx, 'barber', target.id, 'version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);

/**
 * FR-007 (4), D8: deletes a barber; assignments, weekly template, exceptions and time off go with
 * it (CASCADE), and the name can be used again in the location. Owner on any location, a manager
 * on their own; checks barber.version only (not services_version / schedule_version, plan "Kiểm
 * phiên bản"). Takes the location lock first like every barber write (ADR-0002 Q2).
 * - any row referencing the barber with RESTRICT (appointment from F3) makes the DELETE fail
 *   with 23503, mapped by runWriteTx with `operation: 'delete'` to "chỉ có thể ngừng hoạt động"
 *   (by table name, never by message text; C4).
 * Limit (R6-G4): the option applies to the whole transaction, so the DELETE must stay the only
 * statement here that can raise 23503 (the others only read and lock).
 */
export const deleteBarber = defineWriteOp(
  {
    name: 'deleteBarber',
    action: 'deleteBarber',
    versionUnit: 'barber.version',
    kind: 'delete',
  },
  async (
    actor: Actor | null,
    input: DeleteBarberInput,
    ctx: WriteContext = {},
  ): Promise<DeleteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(deleteBarberSchema, input);
    return runWriteTx(
      ctx,
      'deleteBarber',
      async (tx) => {
        const target = await resolveAndAuthorize(tx, who, 'deleteBarber', 'barber', data.barberId); // 3, 4
        return withLocationLock(tx, target.locationId!, async () => {
          // 5
          const current = await lockVersionRow(tx, 'barber', target.id, 'version', expected); // 6
          await testHooks.run('betweenCheckAndWrite', tx.call);
          // 9: the version condition is defence in depth (the row is locked since step 6).
          const deleted = await tx.sql`
            DELETE FROM barber WHERE id = ${target.id} AND version = ${current}`;
          if (deleted.count !== 1) throw new AppError('VERSION_CONFLICT');
          return { ok: true as const };
        });
      },
      { operation: 'delete' },
    );
  },
);

/**
 * FR-004 (1)(6) admin side: the barbers of one location, active or not, sorted by name in
 * Vietnamese order (GA-10). The location is resolved first (missing → 404, before 403); a manager
 * may only read their own location (authorize gets the location read from the database, which
 * for an allowed manager is `actor.locationId`, review G7). Never cached (NFR-004).
 */
export async function listBarbers(
  actor: Actor | null,
  input: ListBarbersInput,
  ctx: ReadContext = {},
): Promise<BarberView[]> {
  const who = requireActor(actor);
  const { locationId } = parseInput(listBarbersSchema, input);
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const target = await resolveAndAuthorize(db, who, 'listBarbers', 'location', locationId);
    // One statement reads the location with its barbers (LEFT JOIN): no row at all means the
    // location was deleted between the lookup and this read (C2) → 404, like getBarber; a row
    // with a null barber id is a location without barbers.
    const rows = await db.sql<(Omit<BarberRow, 'id'> & { id: string | null })[]>`
      SELECT b.id, b.location_id, b.display_name, b.active, b.version, b.services_version,
             b.schedule_version
      FROM location l LEFT JOIN barber b ON b.location_id = l.id
      WHERE l.id = ${target.id}`;
    if (rows.length === 0) throw new AppError('NOT_FOUND');
    return rows
      .filter((row): row is BarberRow => row.id !== null)
      .map(toView)
      .sort((a, b) => compareVi(a.displayName, b.displayName));
  });
}

/** One barber with its versions (forms of the barber screens). Missing id → 404 before 403. */
export async function getBarber(
  actor: Actor | null,
  input: GetBarberInput,
  ctx: ReadContext = {},
): Promise<BarberView> {
  const who = requireActor(actor);
  const { barberId } = parseInput(getBarberSchema, input);
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const target = await resolveAndAuthorize(db, who, 'getBarber', 'barber', barberId);
    const [row] = await db.sql<BarberRow[]>`
      SELECT id, location_id, display_name, active, version, services_version, schedule_version
      FROM barber WHERE id = ${target.id}`;
    // Deleted between the lookup and this read (C2) → 404.
    if (!row) throw new AppError('NOT_FOUND');
    return toView(row);
  });
}
