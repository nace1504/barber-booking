// Weekly template shifts of a barber, one weekday at a time (FR-009, FR-010; D2, D5, D16, G-10;
// plan flow 1, "Kiểm phiên bản": barber.schedule_version). Follows the 10-step protocol of the
// plan (see locations.ts). Signature: (actor, input, ctx); `ctx` is built by server code or tests
// only.
import { formatTime, formatWeekday } from '../../lib/format';
import type { Actor } from '../auth/actor';
import { requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { DB_MESSAGES } from '../db/errors';
import { runWriteTx, withLocationLock, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { AppError } from '../errors';
import { testHooks } from '../test-hooks';
import { defineWriteOp } from './define-op';
import { saveTemplateDaySchema, type SaveTemplateDayInput } from './schemas/schedule';
import { expectedVersionOf, parseInput } from './schemas/parse';
import type { WriteResult } from './types';
import { parseExpectedVersion } from './version';

/** A shift [start, end) in minutes since 00:00. */
type Shift = { start: number; end: number };

const range = (s: Shift) => `${formatTime(s.start)}-${formatTime(s.end)}`;

export const SHIFT_MESSAGES = {
  /**
   * FR-010 (2): two shifts of the list overlap. The same text as the shift_template_no_overlap
   * mapping of mapDbError (T009), so the check here and the database constraint read alike.
   */
  overlap: DB_MESSAGES.shiftOverlap,
  /** FR-010 (4), D5: names the opening hours of that weekday and every shift outside them. */
  outsideHours: (weekday: number, hours: { open: number; close: number }, shifts: Shift[]) =>
    `Ca ${shifts.map(range).join(', ')} nằm ngoài giờ mở cửa ${formatWeekday(weekday)} của cơ sở ` +
    `(${formatTime(hours.open)}-${formatTime(hours.close)}). Hãy chọn ca nằm trong giờ mở cửa`,
  /** FR-010 (5), D5: the location is closed that weekday. */
  closedDay: (weekday: number) => {
    const day = formatWeekday(weekday);
    return (
      `Cơ sở đóng cửa ${day} nên không khai báo được ca vào ngày này. ` +
      `Hãy đặt giờ mở cửa ${day} trước, hoặc để trống danh sách ca`
    );
  },
} as const;

const byStart = (a: Shift, b: Shift) => a.start - b.start || a.end - b.end;

/** True when two shifts of a list sorted by start overlap; adjacent ones ([) ranges) do not. */
function hasOverlap(sorted: readonly Shift[]): boolean {
  return sorted.some((s, i) => i > 0 && s.start < sorted[i - 1]!.end);
}

/**
 * FR-009, plan flow 1: replaces every template shift of (barber, weekday) with the given list,
 * which may be empty (no shift that day). Owner on any location, a manager on their own (the
 * barber's location, read from the database); the location and the barber may be inactive
 * (G-10). barber.schedule_version.
 * - 2: format, 30-minute marks and start < end of each shift, by the schema (FR-010 (1));
 * - 3, 4: barber found (404) and permission (403);
 * - 5: withLocationLock: every write of shifts and of opening hours takes it, so the stored
 *   shifts and the opening hours read next cannot change before the write (NFR-007, VC-9);
 * - 6: lockVersionRow(barber, schedule_version) → 404 / 409;
 * - 7: the same list as stored (both sorted by start) → no-op (VC-13), so another order of the
 *   same shifts writes nothing;
 * - 8: two shifts of the list overlap → RULE_VIOLATION "trùng ca" (FR-010 (2)), before any write;
 *   then D5: closed that weekday, or a shift outside the opening hours → RULE_VIOLATION naming
 *   the hours (FR-010 (4)(5)). An empty list is never checked against the hours;
 * - 9: DELETE the shifts of that weekday, hook betweenDeleteAndInsert, INSERT the new list, bump
 *   schedule_version. The EXCLUDE constraint shift_template_no_overlap is the last line (23P01 →
 *   "trùng ca" via mapDbError).
 */
export const saveTemplateDay = defineWriteOp(
  {
    name: 'saveTemplateDay',
    action: 'saveTemplateDay',
    versionUnit: 'barber.schedule_version',
    kind: 'replace',
  },
  async (
    actor: Actor | null,
    input: SaveTemplateDayInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(saveTemplateDaySchema, input);
    const wanted = [...data.shifts].sort(byStart);
    return runWriteTx(ctx, 'saveTemplateDay', async (tx) => {
      const target = await resolveAndAuthorize(tx, who, 'saveTemplateDay', 'barber', data.barberId); // 3, 4
      return withLocationLock(tx, target.locationId!, async () => {
        // 5
        const current = await lockVersionRow(tx, 'barber', target.id, 'schedule_version', expected); // 6
        // A plain read: under the location lock no other write of these rows can run (a
        // FOR UPDATE here would also serialize two calls on its own and hide a missing location
        // lock from NFR-007 (c2)).
        const stored = await tx.sql<{ start_min: number; end_min: number }[]>`
          SELECT start_min::int AS start_min, end_min::int AS end_min FROM shift_template
          WHERE barber_id = ${target.id} AND weekday = ${data.weekday}
          ORDER BY start_min`;
        // 7. Returning before D5 relies on the D19 invariant: setOpeningHours (T023) refuses any
        // change of the opening hours that would leave a stored shift outside them, so the stored
        // list (equal to the new one here) is already inside the hours of that weekday.
        const unchanged =
          stored.length === wanted.length &&
          stored.every((s, i) => s.start_min === wanted[i]!.start && s.end_min === wanted[i]!.end);
        if (unchanged) return { ok: true as const, newVersion: current };
        // 8: FR-010 (2), then D5
        if (hasOverlap(wanted)) throw new AppError('RULE_VIOLATION', SHIFT_MESSAGES.overlap);
        if (wanted.length > 0) {
          const [hours] = await tx.sql<{ open_min: number; close_min: number }[]>`
            SELECT open_min::int AS open_min, close_min::int AS close_min FROM opening_hours
            WHERE location_id = ${target.locationId!} AND weekday = ${data.weekday}`;
          if (!hours) {
            throw new AppError('RULE_VIOLATION', SHIFT_MESSAGES.closedDay(data.weekday));
          }
          const outside = wanted.filter((s) => s.start < hours.open_min || s.end > hours.close_min);
          if (outside.length > 0) {
            throw new AppError(
              'RULE_VIOLATION',
              SHIFT_MESSAGES.outsideHours(
                data.weekday,
                { open: hours.open_min, close: hours.close_min },
                outside,
              ),
            );
          }
        }
        await testHooks.run('betweenCheckAndWrite', tx.call);
        // 9
        await tx.sql`
          DELETE FROM shift_template
          WHERE barber_id = ${target.id} AND weekday = ${data.weekday}`;
        await testHooks.run('betweenDeleteAndInsert', tx.call);
        if (wanted.length > 0) {
          await tx.sql`
            INSERT INTO shift_template ${tx.sql(
              wanted.map((s) => ({
                barber_id: target.id,
                weekday: data.weekday,
                start_min: s.start,
                end_min: s.end,
              })),
            )}`;
        }
        const newVersion = await bumpVersion(tx, 'barber', target.id, 'schedule_version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);
