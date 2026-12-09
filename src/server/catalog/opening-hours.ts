// Opening hours of a location, one weekday at a time (FR-008 (1)-(5), D4, D6, D16; plan flow 3,
// "Kiểm phiên bản": location.schedule_version). Follows the 10-step protocol of the plan (see
// locations.ts). Signature: (actor, input, ctx); `ctx` is built by server code or tests only.
// Step 8 is the D19 check (T023, G-6): shifts outside the new hours block the change.
import { formatDate, formatTime, formatWeekday } from '../../lib/format';
import { compareVi } from '../../lib/normalize';
import type { Actor } from '../auth/actor';
import { requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { todayVN } from '../db/today';
import { runWriteTx, withLocationLock, type Tx, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { AppError } from '../errors';
import { testHooks } from '../test-hooks';
import { defineWriteOp } from './define-op';
import { setOpeningHoursSchema, type SetOpeningHoursInput } from './schemas/schedule';
import { expectedVersionOf, parseInput } from './schemas/parse';
import type { WriteResult } from './types';
import { parseExpectedVersion } from './version';

/** A shift that would fall outside the new opening hours (D19). `workDate` null = template. */
export type BlockingShift = {
  barberName: string;
  barberId: string;
  workDate: string | null;
  startMin: number;
  endMin: number;
};

/**
 * "T, Thứ Hai, 08:00-12:00 (mẫu tuần)" or "T, 14/12/2026, 19:00-20:00". The template label keeps
 * the exact text of spec FR-008 (6); the "(mẫu tuần)" suffix tells it apart from an exception.
 */
function describeShift(shift: BlockingShift, weekday: number): string {
  const range = `${formatTime(shift.startMin)}-${formatTime(shift.endMin)}`;
  return shift.workDate === null
    ? `${shift.barberName}, ${formatWeekday(weekday)}, ${range} (mẫu tuần)`
    : `${shift.barberName}, ${formatDate(shift.workDate)}, ${range}`;
}

export const OPENING_HOURS_MESSAGES = {
  /**
   * D19 / FR-008 (6)-(9): every blocking shift, in the order given (by barber name, then the
   * template before exceptions, then date and start time). C3: says what to do.
   */
  shiftsOutsideHours: (
    weekday: number,
    hours: { open: number; close: number } | null,
    shifts: readonly BlockingShift[],
  ) => {
    const day = formatWeekday(weekday);
    const head =
      hours === null
        ? `Không thể đóng cửa ${day} vì còn các ca sau đây vào ngày này`
        : `Không thể đổi giờ mở cửa ${day} thành ${formatTime(hours.open)}-${formatTime(hours.close)} vì các ca sau đây nằm ngoài giờ mới`;
    const list = shifts.map((s) => describeShift(s, weekday)).join('; ');
    return `${head}: ${list}. Hãy sửa hoặc xóa các ca này trước rồi lưu lại`;
  },
} as const;

/** Code-unit order (ids, 'YYYY-MM-DD' dates): stable whatever the locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * D19 (plan flow 3): in one query, every template shift of weekday X and every exception shift
 * dated today or later (Vietnam time, NFR-003 (2)) on weekday X, of the barbers of the location
 * (active or not, GT-12), that lies outside [open, close); every such shift when closed. A shift
 * touching the new bounds is inside (ranges are half-open). Runs under the location lock, which
 * every write of shifts takes, so the result cannot change before the write.
 */
async function findBlockingShifts(
  tx: Tx,
  locationId: string,
  weekday: number,
  hours: { open: number; close: number } | null,
): Promise<BlockingShift[]> {
  const today = await todayVN(tx);
  const closed = hours === null;
  const open = hours?.open ?? 0;
  const close = hours?.close ?? 0;
  const rows = await tx.sql<
    {
      barber_name: string;
      barber_id: string;
      work_date: string | null;
      start_min: number;
      end_min: number;
    }[]
  >`
    WITH shifts AS (
      SELECT t.barber_id, NULL::text AS work_date, t.start_min, t.end_min
      FROM shift_template t
      WHERE t.weekday = ${weekday}
      UNION ALL
      SELECT e.barber_id, to_char(e.work_date, 'YYYY-MM-DD'), e.start_min, e.end_min
      FROM shift_exception e
      WHERE e.work_date >= ${today}::date AND extract(isodow FROM e.work_date) = ${weekday}
    )
    SELECT b.display_name AS barber_name, b.id AS barber_id, s.work_date,
           s.start_min::int AS start_min, s.end_min::int AS end_min
    FROM shifts s
    JOIN barber b ON b.id = s.barber_id
    WHERE b.location_id = ${locationId}
      -- When closed, open = close = 0 already keeps every shift; the flag states the intent.
      AND (${closed}::boolean OR s.start_min < ${open} OR s.end_min > ${close})`;
  return rows
    .map((r) => ({
      barberName: r.barber_name,
      barberId: r.barber_id,
      workDate: r.work_date,
      startMin: r.start_min,
      endMin: r.end_min,
    }))
    .sort(
      (a, b) =>
        compareVi(a.barberName, b.barberName) ||
        compareText(a.barberId, b.barberId) ||
        // The template (no date) first, then exceptions by date ('YYYY-MM-DD' sorts as text).
        compareText(a.workDate ?? '', b.workDate ?? '') ||
        a.startMin - b.startMin,
    );
}

/**
 * FR-008: sets one weekday of a location to closed (no opening_hours row, FR-008 (5)) or to one
 * range [open, close) (D6: one row per weekday). Owner on any location, a manager on their own;
 * location.schedule_version only, so editing the address (location.version) never conflicts with
 * this form (VC-7). The location may be inactive (its hours are kept for reactivation, FR-006).
 * - 3, 4: location found (404) and permission (403);
 * - 5: withLocationLock (a location deleted after step 3 → 404, VC-8 (4));
 * - 6: lockVersionRow(location, schedule_version) → 404 / 409;
 * - 7: same state as stored (closed and no row, or the same range) → no-op (VC-13);
 * - 8: D19, a shift outside the new hours → RULE_VIOLATION listing them all (FR-008 (6)-(9));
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
        // 8: D19
        const hours = data.closed ? null : { open: data.open, close: data.close };
        const blocking = await findBlockingShifts(tx, target.id, data.weekday, hours);
        if (blocking.length > 0) {
          throw new AppError(
            'RULE_VIOLATION',
            OPENING_HOURS_MESSAGES.shiftsOutsideHours(data.weekday, hours, blocking),
          );
        }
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
