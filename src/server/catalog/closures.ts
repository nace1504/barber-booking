// Days off as ranges of whole days, one or more consecutive days (FR-011; D7, G-8, G-9, GA-6,
// GT-2; plan flow 4): closures of a location (T027, FR-011 (1)(2)(4)), unit
// location.schedule_version, the same unit as the opening hours (one screen); and time off of a
// barber (T028, FR-011 (3)(4)), unit barber.schedule_version, no reason (G-9). Both follow the
// 10-step protocol of the plan (see locations.ts) under the lock of the location (of the barber).
// Signature: (actor, input, ctx); `ctx` is built by server code or tests only.
//
// A range is stored as a daterange [first day, last day + 1) (location_closure.days,
// barber_time_off.days); the EXCLUDE constraints location_closure_no_overlap and
// barber_time_off_no_overlap are the last line against overlaps (23P01 →
// DB_MESSAGES.closureOverlap via mapDbError). GA-6, the same rules for both kinds:
// - a range that overlaps a stored one of the same location (barber) is refused, the message
//   names the stored ranges;
// - deleting a range not started yet removes it; deleting a range in progress keeps its past part
//   (the days before today) and removes the rest; a range that has ended cannot be deleted;
// - "update" (GT-2), under the same rules, in one transaction: keeping the stored first day updates
//   the row in place (one row, same id; owner decision 2026-12-01, option B, TĐ-4); another first
//   day is delete + add (the range is removed from today on, as by a deletion, then a new row).
// The SQL of each kind is in its RangeStore; the checks and the order of the steps are shared
// (addRange, replaceRange, deleteRange).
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
  addBarberTimeOffSchema,
  addLocationClosureSchema,
  deleteBarberTimeOffSchema,
  deleteLocationClosureSchema,
  updateBarberTimeOffSchema,
  updateLocationClosureSchema,
  type AddBarberTimeOffInput,
  type AddLocationClosureInput,
  type DeleteBarberTimeOffInput,
  type DeleteLocationClosureInput,
  type UpdateBarberTimeOffInput,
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

/**
 * Messages of the closure functions (T027), also those of the time off functions (T028): none
 * names the location, the barber or the reason.
 */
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
 * The SQL of one kind of day ranges (location closures, barber time off). `ownerId` is the
 * location (closures) or the barber (time off) the rows belong to; every statement filters on it
 * (defence in depth: the caller resolved, authorized and locked it). `E` is what a row carries
 * besides its range: the reason of a closure (G-9), nothing (null) for a time off.
 */
type RangeStore<E> = {
  /** Stored ranges of `ownerId` overlapping [from, to], except `exceptId`, in date order. */
  overlapping(
    tx: Tx,
    ownerId: string,
    from: string,
    to: string,
    exceptId: string | null,
  ): Promise<DayRange[]>;
  /** Deletes row `id`. */
  remove(tx: Tx, id: string, ownerId: string): Promise<void>;
  /** Keeps the days of row `id` before `today` only: [first, today). */
  cutAt(tx: Tx, id: string, ownerId: string, today: string): Promise<void>;
  /** Inserts [from, to] and returns the new id. */
  insert(tx: Tx, ownerId: string, from: string, to: string, extra: E): Promise<string>;
  /** Sets row `id` to [from, to] in place (same id). */
  updateInPlace(
    tx: Tx,
    id: string,
    ownerId: string,
    from: string,
    to: string,
    extra: E,
  ): Promise<void>;
};

/** location_closure rows of a location; `E` is the reason (G-9, GA-2). */
const closureStore: RangeStore<string | null> = {
  async overlapping(tx, locationId, from, to, exceptId) {
    return tx.sql<DayRange[]>`
      SELECT to_char(lower(days), 'YYYY-MM-DD') AS first,
             to_char(upper(days) - 1, 'YYYY-MM-DD') AS last
      FROM location_closure
      WHERE location_id = ${locationId}
        AND days && daterange(${from}::date, ${to}::date, '[]')
        AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)
      ORDER BY lower(days)`;
  },
  async remove(tx, id, locationId) {
    await tx.sql`DELETE FROM location_closure WHERE id = ${id} AND location_id = ${locationId}`;
  },
  async cutAt(tx, id, locationId, today) {
    await tx.sql`
      UPDATE location_closure SET days = daterange(lower(days), ${today}::date, '[)')
      WHERE id = ${id} AND location_id = ${locationId}`;
  },
  async insert(tx, locationId, from, to, reason) {
    const [row] = await tx.sql<{ id: string }[]>`
      INSERT INTO location_closure (location_id, days, reason)
      VALUES (${locationId}, daterange(${from}::date, ${to}::date, '[]'), ${reason})
      RETURNING id`;
    return row!.id;
  },
  async updateInPlace(tx, id, locationId, from, to, reason) {
    await tx.sql`
      UPDATE location_closure
      SET days = daterange(${from}::date, ${to}::date, '[]'), reason = ${reason}
      WHERE id = ${id} AND location_id = ${locationId}`;
  },
};

/** barber_time_off rows of a barber; no reason (G-9), so `E` is null. */
const timeOffStore: RangeStore<null> = {
  async overlapping(tx, barberId, from, to, exceptId) {
    return tx.sql<DayRange[]>`
      SELECT to_char(lower(days), 'YYYY-MM-DD') AS first,
             to_char(upper(days) - 1, 'YYYY-MM-DD') AS last
      FROM barber_time_off
      WHERE barber_id = ${barberId}
        AND days && daterange(${from}::date, ${to}::date, '[]')
        AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)
      ORDER BY lower(days)`;
  },
  async remove(tx, id, barberId) {
    await tx.sql`DELETE FROM barber_time_off WHERE id = ${id} AND barber_id = ${barberId}`;
  },
  async cutAt(tx, id, barberId, today) {
    await tx.sql`
      UPDATE barber_time_off SET days = daterange(lower(days), ${today}::date, '[)')
      WHERE id = ${id} AND barber_id = ${barberId}`;
  },
  async insert(tx, barberId, from, to) {
    const [row] = await tx.sql<{ id: string }[]>`
      INSERT INTO barber_time_off (barber_id, days)
      VALUES (${barberId}, daterange(${from}::date, ${to}::date, '[]'))
      RETURNING id`;
    return row!.id;
  },
  async updateInPlace(tx, id, barberId, from, to) {
    await tx.sql`
      UPDATE barber_time_off SET days = daterange(${from}::date, ${to}::date, '[]')
      WHERE id = ${id} AND barber_id = ${barberId}`;
  },
};

/**
 * GA-6: stored ranges of the owner overlapping [from, to], except `exceptId` (the range being
 * updated) → RULE_VIOLATION naming them. Before any write, so the message names the ranges; the
 * EXCLUDE constraint stays the last line.
 */
async function checkNoOverlap<E>(
  tx: Tx,
  store: RangeStore<E>,
  ownerId: string,
  from: string,
  to: string,
  exceptId: string | null,
): Promise<void> {
  const rows = await store.overlapping(tx, ownerId, from, to, exceptId);
  if (rows.length > 0) throw new AppError('RULE_VIOLATION', CLOSURE_MESSAGES.overlap(rows));
}

/**
 * GA-6, the "delete" half shared by update and delete: a range not started yet (first day ≥
 * today) is deleted; a range in progress keeps its days before today. The caller has checked that
 * the range has not ended.
 */
async function removeFromToday<E>(
  tx: Tx,
  store: RangeStore<E>,
  id: string,
  ownerId: string,
  stored: DayRange,
  today: string,
): Promise<void> {
  if (stored.first >= today) {
    await store.remove(tx, id, ownerId);
  } else {
    await store.cutAt(tx, id, ownerId, today);
  }
}

/** A new range and what its row carries besides (see RangeStore). */
type NewRange<E> = { from: string; to: string; extra: E };

/**
 * The steps of an addition after step 6 (plan flow 4): `from` before today → pastStart (FR-011
 * (4)); `to` after today + 365 → tooFar (B-27); 8: overlap → RULE_VIOLATION naming it (GA-6);
 * 9: INSERT. Returns the new id; the caller bumps the version.
 */
async function addRange<E>(
  tx: Tx,
  store: RangeStore<E>,
  ownerId: string,
  next: NewRange<E>,
): Promise<string> {
  checkNewRange(await dateWindowVN(tx), next.from, next.to); // FR-011 (4), B-27
  await checkNoOverlap(tx, store, ownerId, next.from, next.to, null); // 8
  await testHooks.run('betweenCheckAndWrite', tx.call);
  return store.insert(tx, ownerId, next.from, next.to, next.extra); // 9
}

/**
 * The steps of an update after step 6 (GA-6, GT-2, owner decision 2026-12-01 option B, TĐ-4), on
 * the stored range `stored` of row `id`, in this order: the stored range has ended → ended
 * (FR-011 (4)); checkNewRange with the stored first day (pastStart, endBeforeToday, tooFar); all
 * before step 7, so that an unchanged range too far is refused too;
 * - 7: the same range and `sameExtra` → no-op, returns null (VC-13 (b)), also for an ongoing range
 *   sent back unchanged;
 * - 8: overlap with another stored range of the owner → RULE_VIOLATION naming it;
 * - 9: `from` = the stored first day: the row is updated in place (one row, same id; the days
 *   before today are unchanged since the start stays and `to` ≥ today). Another `from` (today or
 *   later): the stored range is removed from today on (deleted, or its past part kept), hook
 *   betweenDeleteAndInsert, the new range INSERTed (new id).
 * Returns the id of the row now holding [from, to]; the caller bumps the version. Any failure
 * rolls the whole transaction back: the stored range stays as it was.
 */
async function replaceRange<E>(
  tx: Tx,
  store: RangeStore<E>,
  id: string,
  ownerId: string,
  stored: DayRange,
  next: NewRange<E>,
  sameExtra: boolean,
): Promise<string | null> {
  const window = await dateWindowVN(tx);
  checkNotEnded(stored, window.today); // FR-011 (4)
  checkNewRange(window, next.from, next.to, stored.first); // FR-011 (4), GA-6, B-27
  // 7
  if (stored.first === next.from && stored.last === next.to && sameExtra) return null;
  await checkNoOverlap(tx, store, ownerId, next.from, next.to, id); // 8
  await testHooks.run('betweenCheckAndWrite', tx.call);
  // 9
  if (next.from === stored.first) {
    await store.updateInPlace(tx, id, ownerId, next.from, next.to, next.extra);
    return id;
  }
  await removeFromToday(tx, store, id, ownerId, stored, window.today);
  await testHooks.run('betweenDeleteAndInsert', tx.call);
  return store.insert(tx, ownerId, next.from, next.to, next.extra);
}

/**
 * The steps of a deletion after step 6 (GA-6): the stored range has ended → ended (FR-011 (4)); no
 * upper bound (B-27: a deletion creates no row); 9: DELETE, or keep the days before today. The
 * caller bumps the version.
 */
async function deleteRange<E>(
  tx: Tx,
  store: RangeStore<E>,
  id: string,
  ownerId: string,
  stored: DayRange,
): Promise<void> {
  const today = await todayVN(tx);
  checkNotEnded(stored, today); // FR-011 (4)
  await testHooks.run('betweenCheckAndWrite', tx.call);
  await removeFromToday(tx, store, id, ownerId, stored, today); // 9
}

// --- Location closures (T027). -----------------------------------------------------------------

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

/**
 * FR-011 (1), D7, G-8, G-9, plan flow 4: closes the location every day from `from` to `to`
 * (included; one day when equal), with an optional internal reason (never public, FR-016 (5)).
 * Owner on any location, a manager on their own; the location may be inactive.
 * location.schedule_version. Returns the id of the new closure and the new version.
 * - 2: version (400), then the schema (422): dates that exist, from ≤ to, reason ≤ 200;
 * - 3, 4: location found (404), permission (403);
 * - 5: withLocationLock; 6: lockVersionRow(location, schedule_version) → 404 / 409;
 * - then addRange: `from` before today → RULE_VIOLATION (FR-011 (4)); `to` after today + 365 →
 *   RULE_VIOLATION DATE_LIMIT_MESSAGES.tooFar (B-27). An addition is always a change (no step 7);
 *   8: overlap with a stored closure → RULE_VIOLATION naming it (GA-6); 9: INSERT;
 * - then bump schedule_version.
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
        const id = await addRange(tx, closureStore, target.id, {
          from: data.from,
          to: data.to,
          extra: data.reason,
        });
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
 * another first day → delete (from today on) + add (new id). Same permissions as
 * addLocationClosure (the location is the closure's, read from the database).
 * location.schedule_version. Returns the id of the closure now holding [from, to] and the new
 * version.
 * - 2: as addLocationClosure; the reason key is required (R7-3 (a));
 * - 3-6: closure found (404), permission on its location (403), location lock, version;
 * - then replaceRange (ended → pastStart / endBeforeToday → tooFar → 7 no-op → 8 overlap → 9);
 *   step 7 compares the range and the reason (after normalization);
 * - then bump schedule_version (not on a no-op).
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
        const id = await replaceRange(
          tx,
          closureStore,
          target.id,
          locationId,
          stored,
          { from: data.from, to: data.to, extra: data.reason },
          stored.reason === data.reason,
        );
        if (id === null) return { ok: true as const, id: target.id, newVersion: current }; // 7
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
 * - then deleteRange: the stored range has ended → RULE_VIOLATION (FR-011 (4)). No upper bound
 *   (B-27): a deletion creates no row; 9: DELETE (or shorten the range);
 * - then bump schedule_version.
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
          await deleteRange(tx, closureStore, target.id, locationId, stored);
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

// --- Barber time off (T028). --------------------------------------------------------------------

type StoredTimeOff = DayRange & { barberId: string };

/**
 * The stored time off `id` and its barber, of a barber of location `locationId`, under the
 * location lock (a plain read: every write of these rows takes that lock). Read before step 6
 * because the version row is the barber's, known from this row. Gone since step 3 → NOT_FOUND
 * (C2). The location filter is defence in depth: `locationId` is the one resolved, authorized and
 * locked for this time off.
 */
async function readTimeOff(tx: Tx, id: string, locationId: string): Promise<StoredTimeOff> {
  const [row] = await tx.sql<{ barber_id: string; first: string; last: string }[]>`
    SELECT t.barber_id,
           to_char(lower(t.days), 'YYYY-MM-DD') AS first,
           to_char(upper(t.days) - 1, 'YYYY-MM-DD') AS last
    FROM barber_time_off t JOIN barber b ON b.id = t.barber_id
    WHERE t.id = ${id} AND b.location_id = ${locationId}`;
  if (!row) throw new AppError('NOT_FOUND');
  return { barberId: row.barber_id, first: row.first, last: row.last };
}

/**
 * FR-011 (3), D7, G-8, G-9, plan flow 4: the barber is off every day from `from` to `to`
 * (included; one day when equal). No reason (G-9: the strict schema refuses a `reason` key).
 * Owner on any barber, a manager on the barbers of their location; the barber may be inactive.
 * barber.schedule_version. Returns the id of the new time off and the new version.
 * - 2: version (400), then the schema (422): dates that exist, from ≤ to;
 * - 3, 4: barber found (404), permission on its location (403);
 * - 5: withLocationLock (the barber's location); 6: lockVersionRow(barber, schedule_version);
 * - then addRange (pastStart → tooFar → 8 overlap with another time off of the barber → 9 INSERT);
 * - then bump schedule_version.
 */
export const addBarberTimeOff = defineWriteOp(
  {
    name: 'addBarberTimeOff',
    action: 'addBarberTimeOff',
    versionUnit: 'barber.schedule_version',
    kind: 'add',
  },
  async (
    actor: Actor | null,
    input: AddBarberTimeOffInput,
    ctx: WriteContext = {},
  ): Promise<CreateResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(addBarberTimeOffSchema, input);
    return runWriteTx(ctx, 'addBarberTimeOff', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'addBarberTimeOff',
        'barber',
        data.barberId,
      ); // 3, 4
      return withLocationLock(tx, target.locationId!, async () => {
        // 5
        await lockVersionRow(tx, 'barber', target.id, 'schedule_version', expected); // 6
        const id = await addRange(tx, timeOffStore, target.id, {
          from: data.from,
          to: data.to,
          extra: null,
        });
        const newVersion = await bumpVersion(tx, 'barber', target.id, 'schedule_version', expected);
        return { ok: true as const, id, newVersion };
      });
    });
  },
);

/**
 * GA-6, GT-2: replaces time off `timeOffId` by [from, to], in one transaction, under the rules of
 * updateLocationClosure (option B, TĐ-4): the stored first day kept → in place (same id); another
 * first day → delete (from today on) + add (new id). No reason, so step 7 (no-op) is the same
 * range. Same permissions as addBarberTimeOff (the barber is the time off's, read from the
 * database). barber.schedule_version. Returns the id of the time off now holding [from, to] and
 * the new version.
 * - 3, 4: time off found (404), permission on its barber's location (403); 5: location lock;
 *   the time off read again under the lock (gone → 404); 6: lockVersionRow(its barber);
 * - then replaceRange (ended → pastStart / endBeforeToday → tooFar → 7 no-op → 8 overlap → 9);
 * - then bump schedule_version (not on a no-op).
 */
export const updateBarberTimeOff = defineWriteOp(
  {
    name: 'updateBarberTimeOff',
    action: 'updateBarberTimeOff',
    versionUnit: 'barber.schedule_version',
    kind: 'update',
  },
  async (
    actor: Actor | null,
    input: UpdateBarberTimeOffInput,
    ctx: WriteContext = {},
  ): Promise<CreateResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const data = parseInput(updateBarberTimeOffSchema, input);
    return runWriteTx(ctx, 'updateBarberTimeOff', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'updateBarberTimeOff',
        'barberTimeOff',
        data.timeOffId,
      ); // 3, 4
      const locationId = target.locationId!;
      return withLocationLock(tx, locationId, async () => {
        // 5
        const stored = await readTimeOff(tx, target.id, locationId);
        const current = await lockVersionRow(
          tx,
          'barber',
          stored.barberId,
          'schedule_version',
          expected,
        ); // 6
        const id = await replaceRange(
          tx,
          timeOffStore,
          target.id,
          stored.barberId,
          stored,
          { from: data.from, to: data.to, extra: null },
          true, // G-9: no reason, so step 7 (no-op) is the same range
        );
        if (id === null) return { ok: true as const, id: target.id, newVersion: current }; // 7
        const newVersion = await bumpVersion(
          tx,
          'barber',
          stored.barberId,
          'schedule_version',
          expected,
        );
        return { ok: true as const, id, newVersion };
      });
    });
  },
);

/**
 * FR-011 (3), GA-6: deletes time off `timeOffId`: the whole range if it has not started, only the
 * days from today on if it is in progress (the past part stays). Always a change; the barber
 * stays, so the result carries the new schedule_version (B-29).
 * - 3-6: as updateBarberTimeOff;
 * - then deleteRange: the stored range has ended → RULE_VIOLATION (FR-011 (4)). No upper bound
 *   (B-27); 9: DELETE (or shorten the range);
 * - then bump schedule_version.
 * runWriteTx gets `operation: 'delete'` (C4): a 23503 can only come from that DELETE (a row
 * referencing a time off; no table does in F1) and then means "in use".
 */
export const deleteBarberTimeOff = defineWriteOp(
  {
    name: 'deleteBarberTimeOff',
    action: 'deleteBarberTimeOff',
    versionUnit: 'barber.schedule_version',
    kind: 'delete',
  },
  async (
    actor: Actor | null,
    input: DeleteBarberTimeOffInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(deleteBarberTimeOffSchema, input);
    return runWriteTx(
      ctx,
      'deleteBarberTimeOff',
      async (tx) => {
        const target = await resolveAndAuthorize(
          tx,
          who,
          'deleteBarberTimeOff',
          'barberTimeOff',
          data.timeOffId,
        ); // 3, 4
        const locationId = target.locationId!;
        return withLocationLock(tx, locationId, async () => {
          // 5
          const stored = await readTimeOff(tx, target.id, locationId);
          await lockVersionRow(tx, 'barber', stored.barberId, 'schedule_version', expected); // 6
          await deleteRange(tx, timeOffStore, target.id, stored.barberId, stored);
          const newVersion = await bumpVersion(
            tx,
            'barber',
            stored.barberId,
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
