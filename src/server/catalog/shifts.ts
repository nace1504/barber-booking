// Shifts of a barber: the weekly template, one weekday at a time (FR-009, FR-010; D2, D5, D16,
// G-10; plan flow 1), and the exceptions, one date at a time (FR-009 (2)-(4), FR-011 (4); D21,
// G-7, G-8, GA-7; plan flow 2). Unit barber.schedule_version for both ("Kiểm phiên bản"). Follows
// the 10-step protocol of the plan (see locations.ts). Signature: (actor, input, ctx); `ctx` is
// built by server code or tests only.
import { formatDate, formatTime, formatWeekday } from '../../lib/format';
import type { Actor } from '../auth/actor';
import { requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { DB_MESSAGES } from '../db/errors';
import { checkNotTooFar, dateWindowVN, todayVN } from '../db/today';
import { runWriteTx, withLocationLock, type Tx, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { AppError } from '../errors';
import { testHooks } from '../test-hooks';
import { defineWriteOp } from './define-op';
import {
  deleteExceptionSchema,
  isoWeekdayOf,
  saveExceptionSchema,
  saveTemplateDaySchema,
  type DeleteExceptionInput,
  type SaveExceptionInput,
  type SaveTemplateDayInput,
} from './schemas/schedule';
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

/** Messages of the exception functions (T026). */
export const EXCEPTION_MESSAGES = {
  /** FR-011 (4), NFR-003 (2): `date` is before today (Vietnam time, computed by the database). */
  pastDate: (date: string, today: string) =>
    `Không thể thay đổi ngoại lệ của ngày đã qua (${formatDate(date)}). ` +
    `Hãy chọn ngày từ hôm nay (${formatDate(today)}) trở đi`,
  /**
   * FR-010 (5), D5 for an exception: the location is closed on the weekday of `date`. Not the
   * template text (SHIFT_MESSAGES.closedDay): an exception cannot be emptied (D21).
   */
  closedDay: (date: string, weekday: number) => {
    const day = formatWeekday(weekday);
    return (
      `Cơ sở đóng cửa ${day} nên không khai báo được ca ngoại lệ ngày ${formatDate(date)}. ` +
      `Hãy đặt giờ mở cửa ${day} trước`
    );
  },
} as const;

const byStart = (a: Shift, b: Shift) => a.start - b.start || a.end - b.end;

/** True when two shifts of a list sorted by start overlap; adjacent ones ([) ranges) do not. */
function hasOverlap(sorted: readonly Shift[]): boolean {
  return sorted.some((s, i) => i > 0 && s.start < sorted[i - 1]!.end);
}

/**
 * D5, FR-010 (4)(5): every shift of `wanted` (not empty) inside the opening hours of `weekday` of
 * the location. Closed that weekday → RULE_VIOLATION `closedMessage`; shifts outside the hours →
 * RULE_VIOLATION naming the hours and every such shift. Called under the location lock.
 */
async function checkOpeningHours(
  tx: Tx,
  locationId: string,
  weekday: number,
  wanted: readonly Shift[],
  closedMessage: string,
): Promise<void> {
  const [hours] = await tx.sql<{ open_min: number; close_min: number }[]>`
    SELECT open_min::int AS open_min, close_min::int AS close_min FROM opening_hours
    WHERE location_id = ${locationId} AND weekday = ${weekday}`;
  if (!hours) throw new AppError('RULE_VIOLATION', closedMessage);
  const outside = wanted.filter((s) => s.start < hours.open_min || s.end > hours.close_min);
  if (outside.length > 0) {
    throw new AppError(
      'RULE_VIOLATION',
      SHIFT_MESSAGES.outsideHours(
        weekday,
        { open: hours.open_min, close: hours.close_min },
        outside,
      ),
    );
  }
}

/** FR-011 (4), NFR-003 (2): `date` must be today or later; `today` comes from the database. */
function checkNotPastOn(date: string, today: string): void {
  // Both are "YYYY-MM-DD" with a 4-digit year, so the text order is the date order.
  if (date < today) throw new AppError('RULE_VIOLATION', EXCEPTION_MESSAGES.pastDate(date, today));
}

/** checkNotPastOn with today read from the database (todayVN). */
async function checkNotPast(tx: Tx, date: string): Promise<void> {
  checkNotPastOn(date, await todayVN(tx));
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
          await checkOpeningHours(
            tx,
            target.locationId!,
            data.weekday,
            wanted,
            SHIFT_MESSAGES.closedDay(data.weekday),
          );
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

/**
 * FR-009 (2), D21, GA-7, plan flow 2: replaces every shift of the exception of (barber, date)
 * with the given list, which is never empty (FR-009 (4): a day off is a time off, FR-011). Same
 * permissions as saveTemplateDay (owner; a manager on the barber's location; G-10). Any date from
 * today to today + MAX_DAYS_AHEAD (365, B-27; no 30-day limit, G-8); a closure day of the location
 * or of the barber is accepted (G-7: the closure wins when availability is computed).
 * barber.schedule_version.
 * - 2: date "YYYY-MM-DD" that exists, a non-empty list, each shift as in saveTemplateDay;
 * - 3, 4, 5, 6: as saveTemplateDay;
 * - then, before step 7: `date` before today (Vietnam time, from the database) → RULE_VIOLATION
 *   (FR-011 (4)), so that even an unchanged past exception is refused; then `date` after today +
 *   MAX_DAYS_AHEAD → RULE_VIOLATION DATE_LIMIT_MESSAGES.tooFar (B-27), so that an unchanged
 *   exception that far is refused too. One round trip reads both bounds (dateWindowVN);
 * - 7: the same list as stored → no-op (VC-13); a date without an exception is always a change
 *   (the list is never empty);
 * - 8: "trùng ca" (FR-010 (2)), then D5 against the opening hours of the weekday of `date`
 *   (FR-010 (4)(5));
 * - 9: DELETE the shifts of (barber, date), hook betweenDeleteAndInsert, INSERT, bump
 *   schedule_version. EXCLUDE shift_exception_no_overlap is the last line (23P01 → "trùng ca").
 */
export const saveException = defineWriteOp(
  {
    name: 'saveException',
    action: 'saveException',
    versionUnit: 'barber.schedule_version',
    kind: 'replace',
  },
  async (
    actor: Actor | null,
    input: SaveExceptionInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(saveExceptionSchema, input);
    const wanted = [...data.shifts].sort(byStart);
    const weekday = isoWeekdayOf(data.date);
    return runWriteTx(ctx, 'saveException', async (tx) => {
      const target = await resolveAndAuthorize(tx, who, 'saveException', 'barber', data.barberId); // 3, 4
      return withLocationLock(tx, target.locationId!, async () => {
        // 5
        const current = await lockVersionRow(tx, 'barber', target.id, 'schedule_version', expected); // 6
        const window = await dateWindowVN(tx);
        checkNotPastOn(data.date, window.today); // FR-011 (4)
        checkNotTooFar(data.date, window); // B-27, before the no-op (step 7)
        // A plain read, as in saveTemplateDay: the location lock covers these rows, and a row
        // lock here would hide a missing location lock from the concurrency test.
        const stored = await tx.sql<{ start_min: number; end_min: number }[]>`
          SELECT start_min::int AS start_min, end_min::int AS end_min FROM shift_exception
          WHERE barber_id = ${target.id} AND work_date = ${data.date}::date
          ORDER BY start_min`;
        // 7. As in saveTemplateDay, returning before D5 relies on D19 (T023 also checks the
        // exceptions dated today or later, and the date is not in the past here).
        const unchanged =
          stored.length === wanted.length &&
          stored.every((s, i) => s.start_min === wanted[i]!.start && s.end_min === wanted[i]!.end);
        if (unchanged) return { ok: true as const, newVersion: current };
        // 8: FR-010 (2), then D5
        if (hasOverlap(wanted)) throw new AppError('RULE_VIOLATION', SHIFT_MESSAGES.overlap);
        await checkOpeningHours(
          tx,
          target.locationId!,
          weekday,
          wanted,
          EXCEPTION_MESSAGES.closedDay(data.date, weekday),
        );
        await testHooks.run('betweenCheckAndWrite', tx.call);
        // 9
        await tx.sql`
          DELETE FROM shift_exception
          WHERE barber_id = ${target.id} AND work_date = ${data.date}::date`;
        await testHooks.run('betweenDeleteAndInsert', tx.call);
        await tx.sql`
          INSERT INTO shift_exception ${tx.sql(
            wanted.map((s) => ({
              barber_id: target.id,
              work_date: data.date,
              start_min: s.start,
              end_min: s.end,
            })),
          )}`;
        const newVersion = await bumpVersion(tx, 'barber', target.id, 'schedule_version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);

/**
 * FR-009 (3), plan flow 2: deletes the exception of (barber, date); the day goes back to the
 * weekly template. Always a change (plan "Định nghĩa không đổi gì"); the barber stays, so the
 * result carries the new schedule_version. Same permissions as saveException.
 * - 6, then `date` before today → RULE_VIOLATION (FR-011 (4)). No upper bound (B-27): a deletion
 *   creates no row;
 * - 9: DELETE the shifts of (barber, date); none → NOT_FOUND (C2; plan: the object to delete is
 *   gone), nothing written; else bump schedule_version.
 * runWriteTx gets `operation: 'delete'` (C4): a 23503 can only come from that DELETE (a row
 * referencing an exception shift; no table does in F1) and then means "in use".
 */
export const deleteException = defineWriteOp(
  {
    name: 'deleteException',
    action: 'deleteException',
    versionUnit: 'barber.schedule_version',
    kind: 'delete',
  },
  async (
    actor: Actor | null,
    input: DeleteExceptionInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(deleteExceptionSchema, input);
    return runWriteTx(
      ctx,
      'deleteException',
      async (tx) => {
        const target = await resolveAndAuthorize(
          tx,
          who,
          'deleteException',
          'barber',
          data.barberId,
        ); // 3, 4
        return withLocationLock(tx, target.locationId!, async () => {
          // 5
          await lockVersionRow(tx, 'barber', target.id, 'schedule_version', expected); // 6
          await checkNotPast(tx, data.date); // FR-011 (4)
          await testHooks.run('betweenCheckAndWrite', tx.call);
          // 9
          const deleted = await tx.sql`
            DELETE FROM shift_exception
            WHERE barber_id = ${target.id} AND work_date = ${data.date}::date`;
          if (deleted.count === 0) throw new AppError('NOT_FOUND');
          const newVersion = await bumpVersion(
            tx,
            'barber',
            target.id,
            'schedule_version',
            expected,
          );
          return { ok: true as const, newVersion };
        });
      },
      { operation: 'delete' },
    );
  },
);
