// Closures of a location: whole days off, one or more consecutive days (FR-011 (1)(2)(4); D7,
// G-8, G-9, GA-6, GT-2; plan flow 4). Unit location.schedule_version ("Kiểm phiên bản"), the
// same unit as the opening hours (one screen). Follows the 10-step protocol of the plan (see
// locations.ts). Signature: (actor, input, ctx); `ctx` is built by server code or tests only.
//
// A closure is stored as a daterange [first day, last day + 1) (location_closure.days); the
// EXCLUDE constraint location_closure_no_overlap is the last line against overlaps (23P01 →
// DB_MESSAGES.closureOverlap via mapDbError). GA-6:
// - a range that overlaps a stored one is refused, the message names the stored ranges;
// - deleting a range not started yet removes it; deleting a range in progress keeps its past part
//   (the days before today) and removes the rest; a range that has ended cannot be deleted;
// - "update" (GT-2), under the same rules, in one transaction: keeping the stored first day updates
//   the row in place (one row, same id; owner decision 2026-12-01, option B); another first day
//   is delete + add (the range is removed from today on, as by a deletion, then a new row).
import { formatDate } from '../../lib/format';
import type { Actor } from '../auth/actor';
import { requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { checkNotTooFar, dateWindowVN, todayVN, type DateWindow } from '../db/today';
import { runWriteTx, withLocationLock, type Tx, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { AppError } from '../errors';
import { testHooks } from '../test-hooks';
import { defineWriteOp } from './define-op';
import {
  addLocationClosureSchema,
  deleteLocationClosureSchema,
  updateLocationClosureSchema,
  type AddLocationClosureInput,
  type DeleteLocationClosureInput,
  type UpdateLocationClosureInput,
} from './schemas/closure';
import { expectedVersionOf, parseInput } from './schemas/parse';
import type { CreateResult, WriteResult } from './types';
import { parseExpectedVersion } from './version';

/** A range of whole days, first and last day included, both 'YYYY-MM-DD'. */
type DayRange = { first: string; last: string };

/** "ngày 07/12/2026" for one day, "từ 07/12/2026 đến 09/12/2026" for several. */
const dayRangeText = (r: DayRange) =>
  r.first === r.last
    ? `ngày ${formatDate(r.first)}`
    : `từ ${formatDate(r.first)} đến ${formatDate(r.last)}`;

/** Messages of the closure functions (T027). */
export const CLOSURE_MESSAGES = {
  /** FR-011 (4), NFR-003 (2): the new range starts before today (Vietnam time, from the DB). */
  pastStart: (from: string, today: string) =>
    `Không thể khai báo ngày nghỉ bắt đầu từ ngày đã qua (${formatDate(from)}). ` +
    `Hãy chọn ngày bắt đầu từ hôm nay (${formatDate(today)}) trở đi`,
  /** FR-011 (4), GA-6: the stored range ended before today. */
  ended: (range: DayRange, today: string) =>
    `Ngày nghỉ ${dayRangeText(range)} đã kết thúc nên không thể sửa hoặc xóa. ` +
    `Chỉ sửa, xóa được ngày nghỉ còn kéo dài tới hôm nay (${formatDate(today)}) trở đi`,
  /**
   * GA-6 (owner decision 2026-12-01, option B): an ongoing range kept its stored start but the
   * new last day is before today, which would remove past days. Deleting the closure removes the
   * days from today on and keeps the past ones.
   */
  endBeforeToday: (today: string) =>
    `Ngày kết thúc nghỉ không thể trước hôm nay (${formatDate(today)}). ` +
    'Muốn bỏ các ngày nghỉ từ hôm nay trở đi, hãy xóa ngày nghỉ này (các ngày đã qua được giữ lại)',
  /** GA-6: names every stored range the new one overlaps, in date order. */
  overlap: (ranges: readonly DayRange[]) =>
    `Ngày nghỉ bị trùng với ngày nghỉ đã có (${ranges.map(dayRangeText).join('; ')}). ` +
    'Hãy chọn khoảng ngày khác hoặc sửa ngày nghỉ đã có',
} as const;

type StoredClosure = DayRange & { reason: string | null };

/**
 * The stored closure `id` of location `locationId`, under the location lock (a plain read: every
 * write of these rows takes that lock). Gone since step 3 → NOT_FOUND (C2). The location filter is
 * defence in depth: `locationId` is the one resolved, authorized and locked for this closure.
 */
async function readClosure(tx: Tx, id: string, locationId: string): Promise<StoredClosure> {
  const [row] = await tx.sql<{ first: string; last: string; reason: string | null }[]>`
    SELECT to_char(lower(days), 'YYYY-MM-DD') AS first,
           to_char(upper(days) - 1, 'YYYY-MM-DD') AS last,
           reason
    FROM location_closure WHERE id = ${id} AND location_id = ${locationId}`;
  if (!row) throw new AppError('NOT_FOUND');
  return row;
}

/** FR-011 (4), GA-6: a stored range whose last day is before today cannot change. */
function checkNotEnded(stored: DayRange, today: string): void {
  // 'YYYY-MM-DD' with a 4-digit year: the text order is the date order.
  if (stored.last < today) {
    throw new AppError('RULE_VIOLATION', CLOSURE_MESSAGES.ended(stored, today));
  }
}

/**
 * Checks of a new range [from, to] (add and update), in the order of plan flow 4 and B-27: `from`
 * before today → pastStart (FR-011 (4)); then `to` after today + MAX_DAYS_AHEAD → tooFar (B-27).
 * `window` comes from one dateWindowVN round trip (both bounds, same clock).
 *
 * `storedStart` (update only; owner decision 2026-12-01, option B): the first day of the stored
 * range. A `from` equal to it is accepted even in the past (an ongoing range keeps its start, so
 * only the days from today on change); its `to` must then be today or later (endBeforeToday), so
 * that no past day is removed.
 *
 * Order dependency: the caller must run checkNotEnded on the stored range first. The `storedStart`
 * exemption is only safe for a range that has not ended: without that check, an ended range sent
 * back with its start and a `to` of today or later would be extended, changing a closed past.
 */
function checkNewRange(
  window: DateWindow,
  from: string,
  to: string,
  storedStart: string | null = null,
): void {
  if (from < window.today) {
    if (from !== storedStart) {
      throw new AppError('RULE_VIOLATION', CLOSURE_MESSAGES.pastStart(from, window.today));
    }
    if (to < window.today) {
      throw new AppError('RULE_VIOLATION', CLOSURE_MESSAGES.endBeforeToday(window.today));
    }
  }
  checkNotTooFar(to, window);
}

/**
 * GA-6: stored closures of the location overlapping [from, to], except `exceptId` (the closure
 * being updated) → RULE_VIOLATION naming them. Before any write, so the message names the ranges;
 * the EXCLUDE constraint stays the last line.
 */
async function checkNoOverlap(
  tx: Tx,
  locationId: string,
  from: string,
  to: string,
  exceptId: string | null,
): Promise<void> {
  const rows = await tx.sql<DayRange[]>`
    SELECT to_char(lower(days), 'YYYY-MM-DD') AS first,
           to_char(upper(days) - 1, 'YYYY-MM-DD') AS last
    FROM location_closure
    WHERE location_id = ${locationId}
      AND days && daterange(${from}::date, ${to}::date, '[]')
      AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)
    ORDER BY lower(days)`;
  if (rows.length > 0) throw new AppError('RULE_VIOLATION', CLOSURE_MESSAGES.overlap(rows));
}

/**
 * GA-6, the "delete" half shared by update and delete: a range not started yet (first day ≥
 * today) is deleted; a range in progress keeps its days before today. The caller has checked that
 * the range has not ended.
 */
async function removeFromToday(
  tx: Tx,
  id: string,
  locationId: string,
  stored: DayRange,
  today: string,
) {
  if (stored.first >= today) {
    await tx.sql`DELETE FROM location_closure WHERE id = ${id} AND location_id = ${locationId}`;
  } else {
    await tx.sql`
      UPDATE location_closure SET days = daterange(lower(days), ${today}::date, '[)')
      WHERE id = ${id} AND location_id = ${locationId}`;
  }
}

async function insertClosure(
  tx: Tx,
  locationId: string,
  from: string,
  to: string,
  reason: string | null,
): Promise<string> {
  const [row] = await tx.sql<{ id: string }[]>`
    INSERT INTO location_closure (location_id, days, reason)
    VALUES (${locationId}, daterange(${from}::date, ${to}::date, '[]'), ${reason})
    RETURNING id`;
  return row!.id;
}

/**
 * FR-011 (1), D7, G-8, G-9, plan flow 4: closes the location every day from `from` to `to`
 * (included; one day when equal), with an optional internal reason (never public, FR-016 (5)).
 * Owner on any location, a manager on their own; the location may be inactive.
 * location.schedule_version. Returns the id of the new closure and the new version.
 * - 2: version (400), then the schema (422): dates that exist, from ≤ to, reason ≤ 200;
 * - 3, 4: location found (404), permission (403);
 * - 5: withLocationLock; 6: lockVersionRow(location, schedule_version) → 404 / 409;
 * - then `from` before today → RULE_VIOLATION (FR-011 (4)); `to` after today + 365 →
 *   RULE_VIOLATION DATE_LIMIT_MESSAGES.tooFar (B-27). An addition is always a change (no step 7);
 * - 8: overlap with a stored closure → RULE_VIOLATION naming it (GA-6);
 * - 9: INSERT, bump schedule_version.
 */
export const addLocationClosure = defineWriteOp(
  {
    name: 'addLocationClosure',
    action: 'addLocationClosure',
    versionUnit: 'location.schedule_version',
    kind: 'add',
  },
  async (
    actor: Actor | null,
    input: AddLocationClosureInput,
    ctx: WriteContext = {},
  ): Promise<CreateResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(addLocationClosureSchema, input);
    return runWriteTx(ctx, 'addLocationClosure', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'addLocationClosure',
        'location',
        data.locationId,
      ); // 3, 4
      return withLocationLock(tx, target.id, async () => {
        // 5
        await lockVersionRow(tx, 'location', target.id, 'schedule_version', expected); // 6
        checkNewRange(await dateWindowVN(tx), data.from, data.to); // FR-011 (4), B-27
        await checkNoOverlap(tx, target.id, data.from, data.to, null); // 8
        await testHooks.run('betweenCheckAndWrite', tx.call);
        // 9
        const id = await insertClosure(tx, target.id, data.from, data.to, data.reason);
        const newVersion = await bumpVersion(
          tx,
          'location',
          target.id,
          'schedule_version',
          expected,
        );
        return { ok: true as const, id, newVersion };
      });
    });
  },
);

/**
 * GA-6, GT-2: replaces closure `closureId` by [from, to] with `reason`, in one transaction, under
 * the rules of add and delete: the stored first day kept → the row is updated in place (same id);
 * another first day → delete (from today on) + add (new id). Same permissions as addLocationClosure (the location is
 * the closure's, read from the database). location.schedule_version. Returns the id of the closure
 * now holding [from, to] and the new version.
 * - 2: as addLocationClosure; the reason key is required (R7-3 (a));
 * - 3-6: closure found (404), permission on its location (403), location lock, version;
 * - then the stored range has ended → RULE_VIOLATION (FR-011 (4)); `from` before today and not
 *   the stored first day → pastStart; the stored first day kept in the past with `to` before
 *   today → endBeforeToday (owner decision 2026-12-01, option B); `to` after today + 365 → tooFar
 *   (B-27). All before step 7, so that an unchanged range too far is refused too;
 * - 7: the same range and reason (after normalization) → no-op (VC-13 (b)), also for an ongoing
 *   range sent back unchanged;
 * - 8: overlap with another stored closure → RULE_VIOLATION naming it;
 * - 9: `from` = the stored first day: the row is updated in place (one row, same id; the days
 *   before today are unchanged since the start stays and `to` ≥ today). Another `from` (today or
 *   later): the stored range is removed from today on (deleted, or its past part kept), hook
 *   betweenDeleteAndInsert, the new range INSERTed (new id). Then bump schedule_version. Any
 *   failure rolls the whole transaction back: the stored range stays as it was.
 */
export const updateLocationClosure = defineWriteOp(
  {
    name: 'updateLocationClosure',
    action: 'updateLocationClosure',
    versionUnit: 'location.schedule_version',
    kind: 'update',
  },
  async (
    actor: Actor | null,
    input: UpdateLocationClosureInput,
    ctx: WriteContext = {},
  ): Promise<CreateResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(updateLocationClosureSchema, input);
    return runWriteTx(ctx, 'updateLocationClosure', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'updateLocationClosure',
        'locationClosure',
        data.closureId,
      ); // 3, 4
      const locationId = target.locationId!;
      return withLocationLock(tx, locationId, async () => {
        // 5
        const current = await lockVersionRow(
          tx,
          'location',
          locationId,
          'schedule_version',
          expected,
        ); // 6
        const stored = await readClosure(tx, target.id, locationId);
        const window = await dateWindowVN(tx);
        checkNotEnded(stored, window.today); // FR-011 (4)
        checkNewRange(window, data.from, data.to, stored.first); // FR-011 (4), GA-6, B-27
        // 7
        if (
          stored.first === data.from &&
          stored.last === data.to &&
          stored.reason === data.reason
        ) {
          return { ok: true as const, id: target.id, newVersion: current };
        }
        await checkNoOverlap(tx, locationId, data.from, data.to, target.id); // 8
        await testHooks.run('betweenCheckAndWrite', tx.call);
        // 9
        let id = target.id;
        if (data.from === stored.first) {
          await tx.sql`
            UPDATE location_closure
            SET days = daterange(${data.from}::date, ${data.to}::date, '[]'), reason = ${data.reason}
            WHERE id = ${target.id} AND location_id = ${locationId}`;
        } else {
          await removeFromToday(tx, target.id, locationId, stored, window.today);
          await testHooks.run('betweenDeleteAndInsert', tx.call);
          id = await insertClosure(tx, locationId, data.from, data.to, data.reason);
        }
        const newVersion = await bumpVersion(
          tx,
          'location',
          locationId,
          'schedule_version',
          expected,
        );
        return { ok: true as const, id, newVersion };
      });
    });
  },
);

/**
 * FR-011 (2), GA-6: deletes closure `closureId`: the whole range if it has not started, only the
 * days from today on if it is in progress (the past part stays). Always a change (plan "Định nghĩa
 * không đổi gì"); the location stays, so the result carries the new schedule_version.
 * - 3-6: as updateLocationClosure;
 * - then the stored range has ended → RULE_VIOLATION (FR-011 (4)). No upper bound (B-27): a
 *   deletion creates no row;
 * - 9: DELETE (or shorten the range), bump schedule_version.
 * runWriteTx gets `operation: 'delete'` (C4): a 23503 can only come from that DELETE (a row
 * referencing a closure; no table does in F1) and then means "in use".
 */
export const deleteLocationClosure = defineWriteOp(
  {
    name: 'deleteLocationClosure',
    action: 'deleteLocationClosure',
    versionUnit: 'location.schedule_version',
    kind: 'delete',
  },
  async (
    actor: Actor | null,
    input: DeleteLocationClosureInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(deleteLocationClosureSchema, input);
    return runWriteTx(
      ctx,
      'deleteLocationClosure',
      async (tx) => {
        const target = await resolveAndAuthorize(
          tx,
          who,
          'deleteLocationClosure',
          'locationClosure',
          data.closureId,
        ); // 3, 4
        const locationId = target.locationId!;
        return withLocationLock(tx, locationId, async () => {
          // 5
          await lockVersionRow(tx, 'location', locationId, 'schedule_version', expected); // 6
          const stored = await readClosure(tx, target.id, locationId);
          const today = await todayVN(tx);
          checkNotEnded(stored, today); // FR-011 (4)
          await testHooks.run('betweenCheckAndWrite', tx.call);
          // 9
          await removeFromToday(tx, target.id, locationId, stored, today);
          const newVersion = await bumpVersion(
            tx,
            'location',
            locationId,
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
