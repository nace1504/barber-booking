// Opening hours of a location, one weekday at a time (FR-008 (1)-(5), D4, D6, D16; plan flow 3,
// "Kiểm phiên bản": location.schedule_version). Follows the 10-step protocol of the plan (see
// locations.ts). Signature: (actor, input, ctx); `ctx` is built by server code or tests only.
// The D19 check (shifts outside the new hours block the change, G-6) is added at step 8 by T023.
import type { Actor } from '../auth/actor';
import { requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { runWriteTx, withLocationLock, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { testHooks } from '../test-hooks';
import { defineWriteOp } from './define-op';
import { setOpeningHoursSchema, type SetOpeningHoursInput } from './schemas/schedule';
import { expectedVersionOf, parseInput } from './schemas/parse';
import type { WriteResult } from './types';
import { parseExpectedVersion } from './version';

/**
 * FR-008: sets one weekday of a location to closed (no opening_hours row, FR-008 (5)) or to one
 * range [open, close) (D6: one row per weekday). Owner on any location, a manager on their own;
 * location.schedule_version only, so editing the address (location.version) never conflicts with
 * this form (VC-7). The location may be inactive (its hours are kept for reactivation, FR-006).
 * - 3, 4: location found (404) and permission (403);
 * - 5: withLocationLock (a location deleted after step 3 → 404, VC-8 (4));
 * - 6: lockVersionRow(location, schedule_version) → 404 / 409;
 * - 7: same state as stored (closed and no row, or the same range) → no-op (VC-13);
 * - 8: (T023: D19);
 * - 9: deletes the row (closed) or upserts it, then bumps schedule_version.
 * Format, 30-minute marks, open < close and the weekday are checked by the schema (step 2), so
 * the opening_hours CHECK constraints are only the last line.
 */
export const setOpeningHours = defineWriteOp(
  {
    name: 'setOpeningHours',
    action: 'setOpeningHours',
    versionUnit: 'location.schedule_version',
    kind: 'replace',
  },
  async (
    actor: Actor | null,
    input: SetOpeningHoursInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(setOpeningHoursSchema, input);
    return runWriteTx(ctx, 'setOpeningHours', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'setOpeningHours',
        'location',
        data.locationId,
      ); // 3, 4
      return withLocationLock(tx, target.id, async () => {
        // 5
        const current = await lockVersionRow(
          tx,
          'location',
          target.id,
          'schedule_version',
          expected,
        ); // 6
        // Under the location lock: every write of opening_hours takes it, so this row is final.
        // FOR UPDATE as well (a child row, after the version row: lock order C6).
        const [stored] = await tx.sql<{ open_min: number; close_min: number }[]>`
          SELECT open_min, close_min FROM opening_hours
          WHERE location_id = ${target.id} AND weekday = ${data.weekday}
          FOR UPDATE`;
        // 7
        const unchanged = data.closed
          ? stored === undefined
          : stored !== undefined &&
            stored.open_min === data.open &&
            stored.close_min === data.close;
        if (unchanged) return { ok: true as const, newVersion: current };
        // 8: D19 (T023)
        await testHooks.run('betweenCheckAndWrite', tx.call);
        // 9
        if (data.closed) {
          await tx.sql`
            DELETE FROM opening_hours
            WHERE location_id = ${target.id} AND weekday = ${data.weekday}`;
        } else {
          await tx.sql`
            INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
            VALUES (${target.id}, ${data.weekday}, ${data.open}, ${data.close})
            ON CONFLICT (location_id, weekday)
            DO UPDATE SET open_min = EXCLUDED.open_min, close_min = EXCLUDED.close_min`;
        }
        const newVersion = await bumpVersion(
          tx,
          'location',
          target.id,
          'schedule_version',
          expected,
        );
        return { ok: true as const, newVersion };
      });
    });
  },
);
