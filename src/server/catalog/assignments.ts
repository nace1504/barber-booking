// Assignments of services to barbers (FR-005, FR-006 (3)(4); plan F1 "Giao diện", "Kiểm phiên
// bản": barber.services_version). Follows the 10-step protocol of the plan (see locations.ts).
// Signature: (actor, input, ctx); `ctx` is built by server code or tests only.
import type { Actor } from '../auth/actor';
import { requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { lockServicesShared, runWriteTx, withLocationLock, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { AppError } from '../errors';
import { testHooks } from '../test-hooks';
import { defineWriteOp } from './define-op';
import {
  ASSIGNMENT_MESSAGES,
  setBarberServicesSchema,
  type SetBarberServicesInput,
} from './schemas/assignment';
import { expectedVersionOf, parseInput } from './schemas/parse';
import type { WriteResult } from './types';
import { parseExpectedVersion } from './version';

// Same check as resolveTarget (auth/resolve.ts, backlog B-06): an id that is not a UUID can never
// exist → 404, and never reaches the database (no raw 22P02).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * FR-005 (1)(2)(3): replaces the whole set of services of a barber. Owner on any location, a
 * manager on their own (the barber's location, read from the database); barber.services_version.
 * Order of the steps and locks (ADR-0002 Q2, review T011):
 * - 3, 4: barber found (404) and permission (403);
 * - 5: withLocationLock (every barber write takes it, so the stored set read next cannot change
 *   under us except by a CASCADE of deleteService, which only removes rows), then
 *   lockServicesShared on the newly added services only, ascending id (B-05: a service is locked
 *   before any barber_service row is touched, like deleteService / setServiceActive which lock
 *   the service first): a missing one (never existed, or deleted meanwhile) → 404;
 * - 6: lockVersionRow(barber, services_version) → 404 / 409;
 * - 7: same set (ids compared as a sorted, de-duplicated, lowercase list) → no-op, so the same
 *   set in another order changes nothing (VC-13);
 * - 8: a newly added service that is inactive → RULE_VIOLATION naming it (FR-005 (3)). A service
 *   already assigned and deactivated later may stay (FR-006 (3)(4): the assignment is kept);
 * - 9: deletes the removed rows and inserts the added ones only (kept rows are not rewritten, so
 *   their created_at stays), then bumps services_version.
 * Duplicate ids in the input are removed (T021 choice, no error).
 */
export const setBarberServices = defineWriteOp(
  {
    name: 'setBarberServices',
    action: 'setBarberServices',
    versionUnit: 'barber.services_version',
    kind: 'replace',
  },
  async (
    actor: Actor | null,
    input: SetBarberServicesInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(setBarberServicesSchema, input);
    return runWriteTx(ctx, 'setBarberServices', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'setBarberServices',
        'barber',
        data.barberId,
      ); // 3, 4
      // C2: an id that is not a UUID can never exist (checked after 404/403 of the barber).
      if (data.serviceIds.some((id) => !UUID_RE.test(id))) throw new AppError('NOT_FOUND');
      const wanted = [...new Set(data.serviceIds.map((id) => id.toLowerCase()))].sort();
      return withLocationLock(tx, target.locationId!, async () => {
        // 5
        const storedRows = await tx.sql<{ service_id: string }[]>`
          SELECT service_id FROM barber_service WHERE barber_id = ${target.id}`;
        const stored = new Set(storedRows.map((r) => r.service_id));
        const added = wanted.filter((id) => !stored.has(id));
        const locked = await lockServicesShared(tx, added); // missing → 404
        const current = await lockVersionRow(tx, 'barber', target.id, 'services_version', expected); // 6
        const removed = [...stored].filter((id) => !wanted.includes(id));
        if (added.length === 0 && removed.length === 0) {
          return { ok: true as const, newVersion: current }; // 7
        }
        // 8: FR-005 (3), only the newly added services (they are locked FOR SHARE, so none can
        // be deactivated or deleted until this transaction ends).
        const inactive = locked.filter((s) => !s.active).map((s) => s.id);
        if (inactive.length > 0) {
          const names = await tx.sql<{ name: string }[]>`
            SELECT name FROM service WHERE id IN ${tx.sql(inactive)} ORDER BY name_key, id`;
          throw new AppError(
            'RULE_VIOLATION',
            ASSIGNMENT_MESSAGES.serviceInactive(names.map((n) => n.name)),
          );
        }
        await testHooks.run('betweenCheckAndWrite', tx.call);
        // 9
        if (removed.length > 0) {
          await tx.sql`
            DELETE FROM barber_service
            WHERE barber_id = ${target.id} AND service_id IN ${tx.sql(removed)}`;
        }
        if (added.length > 0) {
          await tx.sql`
            INSERT INTO barber_service ${tx.sql(
              added.map((serviceId) => ({ barber_id: target.id, service_id: serviceId })),
            )}`;
        }
        const newVersion = await bumpVersion(tx, 'barber', target.id, 'services_version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);
