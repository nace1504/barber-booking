// T026: saveException and deleteException through the service layer on real Postgres
// (FR-009 (2)(3)(4), FR-010 (1)-(5) for exceptions, FR-011 (4) for exceptions, D21, G-7, G-8,
// GA-7, NFR-003 (2), VC-10, VC-13 (b), FR-016 (1), NFR-002, R7-3, C2, C3, C4). VC-3 / VC-4 /
// VC-13 / FR-016 / RP-2 / VC-14 also run on their rows of cases.ts; the concurrency case
// (NFR-007, two saveException on the same date) is in concurrency/exceptions.test.ts.
// "Today" comes from ctx.now (NFR-003): the default puts today on 01/12/2026 in Vietnam, so the
// last date saveException accepts is 01/12/2027 (today + 365 days, B-27).
//
// C4, the two 23503 branches of deleteException (runWriteTx(..., { operation: 'delete' })): no
// table of F1 references shift_exception, so a test-only table referencing one exception shift
// with RESTRICT makes the DELETE fail with 23503 → "chỉ có thể ngừng hoạt động"; the very same
// DELETE run through runWriteTx without the option → NOT_FOUND.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { deleteException, saveException } from '../../../src/server/catalog/index';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import {
  EXCEPTION_INPUT_MESSAGES,
  isoWeekdayOf,
  SHIFT_INPUT_MESSAGES,
} from '../../../src/server/catalog/schemas/schedule';
import { EXCEPTION_MESSAGES, SHIFT_MESSAGES } from '../../../src/server/catalog/shifts';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { DATE_LIMIT_MESSAGES } from '../../../src/server/db/today';
import { runWriteTx } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy } from '../helpers/query-spy';
import { barberSnapshot, insertBarberFixture, TEST_OWNER } from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
});

afterEach(() => {
  testHooks.reset();
});

/** 10:00 on 01/12/2026 in Vietnam. */
const DEFAULT_NOW = new Date('2026-12-01T03:00:00Z');
const ctx = (now: Date = DEFAULT_NOW) => ({ db: runtime, now });
const owner = TEST_OWNER;

const TUESDAY = 2;
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';
const FORBIDDEN_MESSAGE = 'Bạn không có quyền thực hiện thao tác này';

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

/**
 * A barber (versions 1) of a location open Monday to Saturday 08:00-20:00, closed on Sunday
 * (no row, FR-008 (5)), with the Tuesday template 09:00-18:00 (spec FR-009 (2)).
 */
async function barberOfOpenLocation() {
  const f = await insertBarberFixture(other);
  for (let weekday = 1; weekday <= 6; weekday += 1) {
    await other.sql`
      INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
      VALUES (${f.locationId}, ${weekday}, 480, 1200)`;
  }
  await other.sql`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${f.barberId}, ${TUESDAY}, 540, 1080)`;
  return f;
}

async function insertException(barberId: string, date: string, start: number, end: number) {
  await other.sql`
    INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
    VALUES (${barberId}, ${date}, ${start}, ${end})`;
}

/** Every exception shift of a barber: [date, start_min, end_min], ordered. */
async function exceptionsOf(barberId: string): Promise<[string, number, number][]> {
  const rows = await other.sql<{ work_date: string; start_min: number; end_min: number }[]>`
    SELECT work_date::text AS work_date, start_min, end_min FROM shift_exception
    WHERE barber_id = ${barberId} ORDER BY work_date, start_min`;
  return rows.map((r) => [r.work_date, r.start_min, r.end_min]);
}

/** Exception rows with their id and updated_at (a rewrite of the same values is seen). */
async function exceptionRowsOf(barberId: string) {
  return other.sql<{ id: string; at: string }[]>`
    SELECT id, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
    FROM shift_exception WHERE barber_id = ${barberId} ORDER BY work_date, start_min`;
}

async function templateOf(barberId: string): Promise<[number, number, number][]> {
  const rows = await other.sql<{ weekday: number; start_min: number; end_min: number }[]>`
    SELECT weekday, start_min, end_min FROM shift_template
    WHERE barber_id = ${barberId} ORDER BY weekday, start_min`;
  return rows.map((r) => [r.weekday, r.start_min, r.end_min]);
}

async function scheduleVersionOf(barberId: string): Promise<number | undefined> {
  const [row] = await other.sql<{ v: number }[]>`
    SELECT schedule_version AS v FROM barber WHERE id = ${barberId}`;
  return row?.v;
}

type ShiftIn = { start: string; end: string };
const s = (start: string, end: string): ShiftIn => ({ start, end });
const saveInput = (barberId: string, date: string, shifts: ShiftIn[], expectedVersion = 1) => ({
  barberId,
  date,
  shifts,
  expectedVersion,
});
const deleteInput = (barberId: string, date: string, expectedVersion = 1) => ({
  barberId,
  date,
  expectedVersion,
});

function managerOf(locationId: string): Actor {
  return {
    userId: '00000000-0000-4000-8000-00000000a026',
    displayName: 'Quản lý (test)',
    role: 'manager',
    locationId,
  };
}

describe('T026 messages', () => {
  it('messages, word for word (C3)', () => {
    expect(EXCEPTION_INPUT_MESSAGES).toEqual({
      dateRequired: 'Thiếu ngày của ngoại lệ',
      dateInvalid: 'Ngày của ngoại lệ không hợp lệ, hãy chọn lại ngày trên lịch',
      shiftsRequired: 'Thiếu danh sách ca của ngày ngoại lệ',
      shiftsEmpty:
        'Ngoại lệ phải có ít nhất một ca. Nếu thợ nghỉ cả ngày, hãy khai báo ngày nghỉ cho thợ',
    });
    expect(EXCEPTION_MESSAGES.pastDate('2026-12-09', '2026-12-10')).toBe(
      'Không thể thay đổi ngoại lệ của ngày đã qua (09/12/2026). ' +
        'Hãy chọn ngày từ hôm nay (10/12/2026) trở đi',
    );
    expect(DATE_LIMIT_MESSAGES.tooFar('2027-12-01')).toBe(
      'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 01/12/2027). Hãy chọn lại ngày',
    );
    expect(EXCEPTION_MESSAGES.closedDay('2026-12-13', 7)).toBe(
      'Cơ sở đóng cửa Chủ Nhật nên không khai báo được ca ngoại lệ ngày 13/12/2026. ' +
        'Hãy đặt giờ mở cửa Chủ Nhật trước',
    );
  });

  it('isoWeekdayOf: 2026-12-07 is a Monday, 2026-12-13 a Sunday, 2028-02-29 a Tuesday, year 0001', () => {
    expect(isoWeekdayOf('2026-12-07')).toBe(1);
    expect(isoWeekdayOf('2026-12-08')).toBe(2);
    expect(isoWeekdayOf('2026-12-13')).toBe(7);
    expect(isoWeekdayOf('2028-02-29')).toBe(2);
    // 0001-01-01 is a Monday in the proleptic Gregorian calendar (as in Postgres).
    expect(isoWeekdayOf('0001-01-01')).toBe(1);
  });
});

describe('FR-009 exceptions replace the template of one date', () => {
  it('FR-009 (2) exception 08/12/2026 13:00-18:00 replaces only that date', async () => {
    const f = await barberOfOpenLocation();
    expect(
      await saveException(owner, saveInput(f.barberId, '2026-12-08', [s('13:00', '18:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    // Only 08/12 has an exception; 15/12 (no row) keeps the template 09:00-18:00.
    expect(await exceptionsOf(f.barberId)).toEqual([['2026-12-08', 780, 1080]]);
    expect(await templateOf(f.barberId)).toEqual([[TUESDAY, 540, 1080]]);
    const after = await barberSnapshot(other, f.barberId);
    expect(after.versions).toEqual({
      'barber.version': 1,
      'barber.services_version': 1,
      'barber.schedule_version': 2,
    });
  });

  it('GA-7 saving again replaces the whole list of that date, other dates unchanged', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-08', 540, 720);
    await insertException(f.barberId, '2026-12-08', 780, 900);
    await insertException(f.barberId, '2026-12-15', 600, 660);
    expect(
      await saveException(owner, saveInput(f.barberId, '2026-12-08', [s('14:00', '16:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([
      ['2026-12-08', 840, 960],
      ['2026-12-15', 600, 660],
    ]);
  });

  it('FR-009 (2) two barbers with an exception on the same date: saving or deleting one leaves the other', async () => {
    const f = await barberOfOpenLocation();
    const [second] = await other.sql<{ id: string }[]>`
      INSERT INTO barber (location_id, display_name) VALUES (${f.locationId}, 'Thợ thứ hai')
      RETURNING id`;
    const otherBarber = second!.id;
    await insertException(f.barberId, '2026-12-08', 540, 720);
    await insertException(otherBarber, '2026-12-08', 780, 1080);
    const otherBefore = await barberSnapshot(other, otherBarber);
    expect(
      await saveException(owner, saveInput(f.barberId, '2026-12-08', [s('14:00', '16:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([['2026-12-08', 840, 960]]);
    expect(await barberSnapshot(other, otherBarber), 'after save').toEqual(otherBefore);
    expect(await deleteException(owner, deleteInput(f.barberId, '2026-12-08', 2), ctx())).toEqual({
      ok: true,
      newVersion: 3,
    });
    expect(await exceptionsOf(f.barberId)).toEqual([]);
    expect(await barberSnapshot(other, otherBarber), 'after delete').toEqual(otherBefore);
    expect(await exceptionsOf(otherBarber)).toEqual([['2026-12-08', 780, 1080]]);
  });

  it('FR-009 (3) deleteException returns the date to template', async () => {
    const f = await barberOfOpenLocation();
    await saveException(owner, saveInput(f.barberId, '2026-12-08', [s('13:00', '18:00')]), ctx());
    await insertException(f.barberId, '2026-12-15', 600, 660);
    expect(await deleteException(owner, deleteInput(f.barberId, '2026-12-08', 2), ctx())).toEqual({
      ok: true,
      newVersion: 3,
    });
    // 08/12 has no exception row any more: the Tuesday template 09:00-18:00 applies again.
    expect(await exceptionsOf(f.barberId)).toEqual([['2026-12-15', 600, 660]]);
    expect(await templateOf(f.barberId)).toEqual([[TUESDAY, 540, 1080]]);
  });

  it('FR-009 (4) empty list → rejected (D21), nothing written', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-08', 780, 1080);
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2026-12-08', []), ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'VALIDATION_ERROR',
      422,
      EXCEPTION_INPUT_MESSAGES.shiftsEmpty,
    ]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('deleteException on date without exception → 404, version unchanged', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-15', 600, 660);
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      deleteException(owner, deleteInput(f.barberId, '2026-12-08'), ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'NOT_FOUND',
      404,
      NOT_FOUND_MESSAGE,
    ]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });
});

describe('FR-010 shift rules for exceptions', () => {
  it('FR-010 (1) exception 17:00-09:00 / 09:15-12:00 rejected', async () => {
    const f = await barberOfOpenLocation();
    const before = await barberSnapshot(other, f.barberId);
    const reversed = await rejected(
      saveException(owner, saveInput(f.barberId, '2026-12-08', [s('17:00', '09:00')]), ctx()),
    );
    expect([reversed.code, reversed.message]).toEqual([
      'VALIDATION_ERROR',
      SHIFT_INPUT_MESSAGES.shiftStartNotBeforeEnd,
    ]);
    const offMark = await rejected(
      saveException(owner, saveInput(f.barberId, '2026-12-08', [s('09:15', '12:00')]), ctx()),
    );
    expect([offMark.code, offMark.message]).toEqual([
      'VALIDATION_ERROR',
      SHIFT_INPUT_MESSAGES.shiftStartInvalid,
    ]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('FR-010 (2) overlapping shifts in an exception → "trùng ca", rejected before any DB write', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-07', 540, 720);
    const before = await barberSnapshot(other, f.barberId);
    const spy = querySpy(db());
    spy.clear();
    const error = await rejected(
      saveException(
        owner,
        saveInput(f.barberId, '2026-12-07', [s('09:00', '12:00'), s('11:00', '15:00')]),
        { db: spy.client, now: DEFAULT_NOW },
      ),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'RULE_VIOLATION',
      409,
      DB_MESSAGES.shiftOverlap,
    ]);
    expect(SHIFT_MESSAGES.overlap).toBe(DB_MESSAGES.shiftOverlap);
    // From the check of the application, not from the EXCLUDE constraint.
    expect(error.cause).toBeUndefined();
    expect(spy.statements.filter((q) => /^\s*(insert|delete|update)\b/i.test(q))).toEqual([]);
    // Control: the spy did record the statements of the call (step 6 included).
    expect(spy.statements.some((q) => /FOR UPDATE/.test(q))).toBe(true);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('FR-010 (3) adjacent 09:00-12:00 + 12:00-15:00 in an exception accepted', async () => {
    const f = await barberOfOpenLocation();
    expect(
      await saveException(
        owner,
        saveInput(f.barberId, '2026-12-07', [s('12:00', '15:00'), s('09:00', '12:00')]),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([
      ['2026-12-07', 540, 720],
      ['2026-12-07', 720, 900],
    ]);
  });

  it('FR-010 (4) exception 07:00-12:00 on a Monday when open 08:00-20:00 → rejected, message contains "08:00-20:00"', async () => {
    const f = await barberOfOpenLocation();
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2026-12-07', [s('07:00', '12:00')]), ctx()),
    );
    expect([error.code, error.status]).toEqual(['RULE_VIOLATION', 409]);
    expect(error.message).toBe(
      'Ca 07:00-12:00 nằm ngoài giờ mở cửa Thứ Hai của cơ sở (08:00-20:00). ' +
        'Hãy chọn ca nằm trong giờ mở cửa',
    );
    expect(error.message).toContain('08:00-20:00');
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('FR-010 (4) the hours are those of the weekday of the date (Saturday 19:30-20:30 rejected, 08:00-20:00 accepted)', async () => {
    const f = await barberOfOpenLocation();
    // Saturday 12/12/2026: open 08:00-20:00 like the other days, so only the end is outside.
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2026-12-12', [s('19:30', '20:30')]), ctx()),
    );
    expect(error.message).toBe(
      SHIFT_MESSAGES.outsideHours(6, { open: 480, close: 1200 }, [{ start: 1170, end: 1230 }]),
    );
    expect(
      await saveException(owner, saveInput(f.barberId, '2026-12-12', [s('08:00', '20:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
  });

  it('FR-010 (5) exception on a Sunday when closed Sundays → rejected', async () => {
    const f = await barberOfOpenLocation();
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2026-12-13', [s('09:00', '12:00')]), ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'RULE_VIOLATION',
      409,
      EXCEPTION_MESSAGES.closedDay('2026-12-13', 7),
    ]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });
});

describe('FR-011 (4) / NFR-003 (2): from today on, today computed by the database', () => {
  const TEN_DEC = new Date('2026-12-10T03:00:00Z');

  it('FR-011 (4) today=10/12/2026: save/delete exception for 09/12/2026 → rejected', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-09', 540, 720);
    const before = await barberSnapshot(other, f.barberId);
    const message = EXCEPTION_MESSAGES.pastDate('2026-12-09', '2026-12-10');
    const save = await rejected(
      saveException(
        owner,
        saveInput(f.barberId, '2026-12-09', [s('13:00', '15:00')]),
        ctx(TEN_DEC),
      ),
    );
    expect([save.code, save.status, save.message]).toEqual(['RULE_VIOLATION', 409, message]);
    // Even the stored list again (a no-op otherwise) is refused for a past date.
    const same = await rejected(
      saveException(
        owner,
        saveInput(f.barberId, '2026-12-09', [s('09:00', '12:00')]),
        ctx(TEN_DEC),
      ),
    );
    expect([same.code, same.message]).toEqual(['RULE_VIOLATION', message]);
    const del = await rejected(
      deleteException(owner, deleteInput(f.barberId, '2026-12-09'), ctx(TEN_DEC)),
    );
    expect([del.code, del.status, del.message]).toEqual(['RULE_VIOLATION', 409, message]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('FR-011 (4) order: a wrong expectedVersion on a past date → VERSION_CONFLICT (version checked before the date)', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-09', 540, 720);
    const before = await barberSnapshot(other, f.barberId);
    const save = await rejected(
      saveException(
        owner,
        saveInput(f.barberId, '2026-12-09', [s('13:00', '15:00')], 7),
        ctx(TEN_DEC),
      ),
    );
    expect([save.code, save.status, save.message]).toEqual([
      'VERSION_CONFLICT',
      409,
      VERSION_CONFLICT_MESSAGE,
    ]);
    const del = await rejected(
      deleteException(owner, deleteInput(f.barberId, '2026-12-09', 7), ctx(TEN_DEC)),
    );
    expect([del.code, del.status, del.message]).toEqual([
      'VERSION_CONFLICT',
      409,
      VERSION_CONFLICT_MESSAGE,
    ]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('FR-011 (4) boundary: exception dated today accepted (save, then delete)', async () => {
    const f = await barberOfOpenLocation();
    expect(
      await saveException(
        owner,
        saveInput(f.barberId, '2026-12-10', [s('09:00', '12:00')]),
        ctx(TEN_DEC),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(
      await deleteException(owner, deleteInput(f.barberId, '2026-12-10', 2), ctx(TEN_DEC)),
    ).toEqual({ ok: true, newVersion: 3 });
    expect(await exceptionsOf(f.barberId)).toEqual([]);
  });

  it('NFR-003 (2) at 23:30 UTC 09/12 (06:30 VN 10/12), 09/12 counts as past', async () => {
    const f = await barberOfOpenLocation();
    const now = new Date('2026-12-09T23:30:00Z');
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2026-12-09', [s('09:00', '12:00')]), ctx(now)),
    );
    expect([error.code, error.message]).toEqual([
      'RULE_VIOLATION',
      EXCEPTION_MESSAGES.pastDate('2026-12-09', '2026-12-10'),
    ]);
    expect(await exceptionsOf(f.barberId)).toEqual([]);
    expect(
      await saveException(
        owner,
        saveInput(f.barberId, '2026-12-10', [s('09:00', '12:00')]),
        ctx(now),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
  });
});

describe('G-7, G-8', () => {
  it('G-7 exception allowed on a closure day (location closure and barber time off rows inserted by SQL)', async () => {
    // T027/T028 (closure functions) come later: the closure rows are inserted directly.
    const f = await barberOfOpenLocation();
    await other.sql`
      INSERT INTO location_closure (location_id, days) VALUES (${f.locationId}, '[2026-12-08,2026-12-09)')`;
    await other.sql`
      INSERT INTO barber_time_off (barber_id, days) VALUES (${f.barberId}, '[2026-12-07,2026-12-10)')`;
    expect(
      await saveException(owner, saveInput(f.barberId, '2026-12-08', [s('13:00', '18:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([['2026-12-08', 780, 1080]]);
  });

  it('G-8 exception 60 days ahead accepted (no 30-day limit)', async () => {
    const f = await barberOfOpenLocation();
    // 01/12/2026 + 60 days = 30/01/2027, a Saturday (open 08:00-20:00).
    expect(isoWeekdayOf('2027-01-30')).toBe(6);
    expect(
      await saveException(owner, saveInput(f.barberId, '2027-01-30', [s('09:00', '12:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([['2027-01-30', 540, 720]]);
  });
});

describe('VC-10, VC-13', () => {
  it('VC-10 U1 saves 08/12 with 7 → 8; U2 saves 15/12 with 7 → 409; 15/12 not created; retry with 8 → ok', async () => {
    const f = await barberOfOpenLocation();
    await other.sql`UPDATE barber SET schedule_version = 7 WHERE id = ${f.barberId}`;
    expect(
      await saveException(
        owner,
        saveInput(f.barberId, '2026-12-08', [s('13:00', '18:00')], 7),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 8 });
    const u2 = managerOf(f.locationId);
    const error = await rejected(
      saveException(u2, saveInput(f.barberId, '2026-12-15', [s('09:00', '12:00')], 7), ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'VERSION_CONFLICT',
      409,
      VERSION_CONFLICT_MESSAGE,
    ]);
    expect(await exceptionsOf(f.barberId)).toEqual([['2026-12-08', 780, 1080]]);
    expect(await scheduleVersionOf(f.barberId)).toBe(8);
    expect(
      await saveException(u2, saveInput(f.barberId, '2026-12-15', [s('09:00', '12:00')], 8), ctx()),
    ).toEqual({ ok: true, newVersion: 9 });
    expect(await exceptionsOf(f.barberId)).toEqual([
      ['2026-12-08', 780, 1080],
      ['2026-12-15', 540, 720],
    ]);
  });

  it('VC-13 saving identical list on existing exception → no-op; on new date → change', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-08', 540, 720);
    await insertException(f.barberId, '2026-12-08', 780, 900);
    const rows = await exceptionRowsOf(f.barberId);
    const before = await barberSnapshot(other, f.barberId);
    // The same set in another order: nothing written.
    expect(
      await saveException(
        owner,
        saveInput(f.barberId, '2026-12-08', [s('13:00', '15:00'), s('09:00', '12:00')]),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 1 });
    expect(await exceptionRowsOf(f.barberId)).toEqual(rows);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
    // A date without an exception, with the very shifts of the template of that weekday
    // (Tuesday 09:00-18:00): still a change (plan: "ngày chưa có ngoại lệ luôn là thay đổi").
    expect(
      await saveException(owner, saveInput(f.barberId, '2026-12-15', [s('09:00', '18:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([
      ['2026-12-08', 540, 720],
      ['2026-12-08', 780, 900],
      ['2026-12-15', 540, 1080],
    ]);
  });
});

describe('FR-016 (1) permissions', () => {
  it('FR-016 (1) manager of B1 on barber of B2 → 403, unchanged (both functions)', async () => {
    const b1 = await barberOfOpenLocation();
    const b2 = await barberOfOpenLocation();
    await insertException(b2.barberId, '2026-12-08', 540, 720);
    const before = await barberSnapshot(other, b2.barberId);
    const manager = managerOf(b1.locationId);
    // Thunks: each call starts only when its turn comes (backlog B-14).
    for (const call of [
      () =>
        saveException(manager, saveInput(b2.barberId, '2026-12-08', [s('13:00', '18:00')]), ctx()),
      // 403 before 409: a wrong version does not change the answer.
      () =>
        saveException(
          manager,
          saveInput(b2.barberId, '2026-12-08', [s('13:00', '18:00')], 9),
          ctx(),
        ),
      () => deleteException(manager, deleteInput(b2.barberId, '2026-12-08'), ctx()),
    ]) {
      const error = await rejected(call());
      expect([error.code, error.status, error.message]).toEqual([
        'FORBIDDEN',
        403,
        FORBIDDEN_MESSAGE,
      ]);
    }
    expect(await barberSnapshot(other, b2.barberId)).toEqual(before);
    // Own location: allowed.
    expect(
      await saveException(
        managerOf(b2.locationId),
        saveInput(b2.barberId, '2026-12-08', [s('13:00', '18:00')]),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
  });
});

describe('NFR-002 / R7-3 malformed input → 422, nothing written', () => {
  it('saveException: date, shifts and unknown keys', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-08', 540, 720);
    const before = await barberSnapshot(other, f.barberId);
    const one = [s('13:00', '15:00')];
    const cases: [string, unknown, string][] = [
      [
        'missing date',
        { barberId: f.barberId, shifts: one, expectedVersion: 1 },
        EXCEPTION_INPUT_MESSAGES.dateRequired,
      ],
      [
        'date not a calendar day',
        saveInput(f.barberId, '2026-02-30', one),
        EXCEPTION_INPUT_MESSAGES.dateInvalid,
      ],
      [
        'date 2027-02-29 (not a leap year)',
        saveInput(f.barberId, '2027-02-29', one),
        EXCEPTION_INPUT_MESSAGES.dateInvalid,
      ],
      ['month 13', saveInput(f.barberId, '2026-13-01', one), EXCEPTION_INPUT_MESSAGES.dateInvalid],
      ['year 0000', saveInput(f.barberId, '0000-12-08', one), EXCEPTION_INPUT_MESSAGES.dateInvalid],
      [
        'dd/mm/yyyy',
        saveInput(f.barberId, '08/12/2026', one),
        EXCEPTION_INPUT_MESSAGES.dateInvalid,
      ],
      [
        'no zero padding',
        saveInput(f.barberId, '2026-12-8', one),
        EXCEPTION_INPUT_MESSAGES.dateInvalid,
      ],
      [
        'with a time',
        saveInput(f.barberId, '2026-12-08T00:00:00Z', one),
        EXCEPTION_INPUT_MESSAGES.dateInvalid,
      ],
      [
        'date as a number',
        { ...saveInput(f.barberId, '', one), date: 20261208 },
        EXCEPTION_INPUT_MESSAGES.dateInvalid,
      ],
      [
        'date too long',
        saveInput(f.barberId, '2'.repeat(65), one),
        EXCEPTION_INPUT_MESSAGES.dateInvalid,
      ],
      [
        'missing shifts',
        { barberId: f.barberId, date: '2026-12-08', expectedVersion: 1 },
        EXCEPTION_INPUT_MESSAGES.shiftsRequired,
      ],
      [
        'shifts null',
        { ...saveInput(f.barberId, '2026-12-08', one), shifts: null },
        SHIFT_INPUT_MESSAGES.shiftsInvalid,
      ],
      [
        '48 shifts',
        {
          ...saveInput(f.barberId, '2026-12-08', one),
          shifts: Array.from({ length: 48 }, () => s('09:00', '09:30')),
        },
        SHIFT_INPUT_MESSAGES.shiftsTooMany,
      ],
      [
        'unknown key weekday',
        { ...saveInput(f.barberId, '2026-12-08', one), weekday: 2 },
        INPUT_MESSAGES.unknownField,
      ],
    ];
    for (const [label, input, message] of cases) {
      const error = await rejected(saveException(owner, input as never, ctx()));
      expect([error.code, error.status, error.message], label).toEqual([
        'VALIDATION_ERROR',
        422,
        message,
      ]);
    }
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('deleteException: date and unknown keys (a shifts key is refused)', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-08', 540, 720);
    const before = await barberSnapshot(other, f.barberId);
    const cases: [string, unknown, string][] = [
      [
        'missing date',
        { barberId: f.barberId, expectedVersion: 1 },
        EXCEPTION_INPUT_MESSAGES.dateRequired,
      ],
      [
        'date not a calendar day',
        deleteInput(f.barberId, '2026-11-31'),
        EXCEPTION_INPUT_MESSAGES.dateInvalid,
      ],
      [
        'unknown key shifts',
        { ...deleteInput(f.barberId, '2026-12-08'), shifts: [] },
        INPUT_MESSAGES.unknownField,
      ],
    ];
    for (const [label, input, message] of cases) {
      const error = await rejected(deleteException(owner, input as never, ctx()));
      expect([error.code, error.status, error.message], label).toEqual([
        'VALIDATION_ERROR',
        422,
        message,
      ]);
    }
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('boundary: 31/12/9999 (last day of the date type) → refused by the upper bound (B-27), nothing written; deleteException has no upper bound', async () => {
    const f = await barberOfOpenLocation();
    // A Friday (open 08:00-20:00): only the upper bound can refuse it.
    expect(isoWeekdayOf('9999-12-31')).toBe(5);
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '9999-12-31', [s('09:00', '12:00')]), ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'RULE_VIOLATION',
      409,
      'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 01/12/2027). Hãy chọn lại ngày',
    ]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
    // A deletion creates no row (B-27): a far exception (inserted by SQL) can still be deleted.
    await insertException(f.barberId, '9999-12-31', 540, 720);
    expect(await deleteException(owner, deleteInput(f.barberId, '9999-12-31', 1), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await exceptionsOf(f.barberId)).toEqual([]);
  });
});

describe('B-27 upper bound: today + 365 days', () => {
  /** The message for today = 01/12/2026 (ctx()), word for word. */
  const TOO_FAR = 'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 01/12/2027). Hãy chọn lại ngày';

  it('today=01/12/2026: 01/12/2027 (day 365) accepted; 02/12/2027 (day 366) refused naming 01/12/2027, nothing written', async () => {
    const f = await barberOfOpenLocation();
    // Wednesday and Thursday (open 08:00-20:00).
    expect([isoWeekdayOf('2027-12-01'), isoWeekdayOf('2027-12-02')]).toEqual([3, 4]);
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2027-12-02', [s('09:00', '12:00')]), ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual(['RULE_VIOLATION', 409, TOO_FAR]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
    expect(
      await saveException(owner, saveInput(f.barberId, '2027-12-01', [s('09:00', '12:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([['2027-12-01', 540, 720]]);
  });

  it('leap year: today=01/03/2027, 29/02/2028 (day 365) accepted; 01/03/2028 refused naming 29/02/2028', async () => {
    const f = await barberOfOpenLocation();
    /** 10:00 on 01/03/2027 in Vietnam; 2028 is a leap year, so day 365 is 29/02/2028. */
    const now = new Date('2027-03-01T03:00:00Z');
    expect([isoWeekdayOf('2028-02-29'), isoWeekdayOf('2028-03-01')]).toEqual([2, 3]);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2028-03-01', [s('09:00', '12:00')]), ctx(now)),
    );
    expect([error.code, error.message]).toEqual([
      'RULE_VIOLATION',
      'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 29/02/2028). Hãy chọn lại ngày',
    ]);
    expect(
      await saveException(
        owner,
        saveInput(f.barberId, '2028-02-29', [s('09:00', '12:00')]),
        ctx(now),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([['2028-02-29', 540, 720]]);
  });

  it('regression: a past date still gets the past-date message', async () => {
    const f = await barberOfOpenLocation();
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2026-11-30', [s('09:00', '12:00')]), ctx()),
    );
    expect([error.code, error.message]).toEqual([
      'RULE_VIOLATION',
      EXCEPTION_MESSAGES.pastDate('2026-11-30', '2026-12-01'),
    ]);
  });

  it('order: a wrong expectedVersion on a date too far → VERSION_CONFLICT (version checked first)', async () => {
    const f = await barberOfOpenLocation();
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2027-12-02', [s('09:00', '12:00')], 7), ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'VERSION_CONFLICT',
      409,
      VERSION_CONFLICT_MESSAGE,
    ]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('NFR-003 (2) at 17:30 UTC 01/12 (00:30 VN 02/12/2026): 02/12/2027 accepted, 03/12/2027 refused naming 02/12/2027', async () => {
    const f = await barberOfOpenLocation();
    const now = new Date('2026-12-01T17:30:00Z');
    // Thursday and Friday (open 08:00-20:00).
    expect([isoWeekdayOf('2027-12-02'), isoWeekdayOf('2027-12-03')]).toEqual([4, 5]);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2027-12-03', [s('09:00', '12:00')]), ctx(now)),
    );
    expect([error.code, error.message]).toEqual([
      'RULE_VIOLATION',
      'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 02/12/2027). Hãy chọn lại ngày',
    ]);
    expect(
      await saveException(
        owner,
        saveInput(f.barberId, '2027-12-02', [s('09:00', '12:00')]),
        ctx(now),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await exceptionsOf(f.barberId)).toEqual([['2027-12-02', 540, 720]]);
  });

  it('order: the upper bound comes before step 8 (a closed Sunday or overlapping shifts too far → tooFar)', async () => {
    const f = await barberOfOpenLocation();
    // 05/12/2027 is a Sunday (closed) after the last day 01/12/2027.
    expect(isoWeekdayOf('2027-12-05')).toBe(7);
    const before = await barberSnapshot(other, f.barberId);
    const closed = await rejected(
      saveException(owner, saveInput(f.barberId, '2027-12-05', [s('09:00', '12:00')]), ctx()),
    );
    expect([closed.code, closed.message]).toEqual(['RULE_VIOLATION', TOO_FAR]);
    const overlap = await rejected(
      saveException(
        owner,
        saveInput(f.barberId, '2027-12-02', [s('09:00', '12:00'), s('11:00', '13:00')]),
        ctx(),
      ),
    );
    expect([overlap.code, overlap.message]).toEqual(['RULE_VIOLATION', TOO_FAR]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('order: saving the stored list again on a date too far is refused, not a no-op (checked before step 7)', async () => {
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2027-12-02', 540, 720);
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveException(owner, saveInput(f.barberId, '2027-12-02', [s('09:00', '12:00')]), ctx()),
    );
    expect([error.code, error.status, error.message]).toEqual(['RULE_VIOLATION', 409, TOO_FAR]);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });
});

describe('C4 the two 23503 branches of deleteException', () => {
  // A table referencing shift_exception with RESTRICT, created only in this test database.
  async function withReference<T>(
    fn: (f: Awaited<ReturnType<typeof barberOfOpenLocation>>) => Promise<T>,
  ): Promise<T> {
    await other.sql`
      CREATE TABLE test_ref_shift_exception (
        id serial PRIMARY KEY,
        shift_exception_id uuid NOT NULL REFERENCES shift_exception (id) ON DELETE RESTRICT)`;
    try {
      const f = await barberOfOpenLocation();
      await insertException(f.barberId, '2026-12-08', 540, 720);
      await other.sql`
        INSERT INTO test_ref_shift_exception (shift_exception_id)
        SELECT id FROM shift_exception WHERE barber_id = ${f.barberId}`;
      return await fn(f);
    } finally {
      await other.sql`DROP TABLE test_ref_shift_exception`;
    }
  }

  it('C4 delete branch: blocked by a test-only reference table → RULE_VIOLATION "chỉ có thể ngừng hoạt động", unchanged', async () => {
    await withReference(async (f) => {
      const before = await barberSnapshot(other, f.barberId);
      const error = await rejected(
        deleteException(owner, deleteInput(f.barberId, '2026-12-08'), ctx()),
      );
      expect([error.code, error.status, error.message]).toEqual([
        'RULE_VIOLATION',
        409,
        DB_MESSAGES.deactivateOnly,
      ]);
      expect(await barberSnapshot(other, f.barberId)).toEqual(before);
    });
  });

  it('C4 non-delete branch: the same 23503 outside { operation: "delete" } → NOT_FOUND', async () => {
    await withReference(async (f) => {
      // Same DELETE statement as deleteException step 9, run through runWriteTx without the option.
      const error = await rejected(
        runWriteTx(ctx(), 'probeDeleteWithoutOption', async (tx) => {
          await tx.sql`
            DELETE FROM shift_exception
            WHERE barber_id = ${f.barberId} AND work_date = ${'2026-12-08'}::date`;
        }),
      );
      expect([error.code, error.message]).toEqual(['NOT_FOUND', NOT_FOUND_MESSAGE]);
      const viaOp = await rejected(
        deleteException(owner, deleteInput(f.barberId, '2026-12-08'), ctx()),
      );
      expect(viaOp.code).toBe('RULE_VIOLATION');
      expect(await exceptionsOf(f.barberId)).toEqual([['2026-12-08', 540, 720]]);
    });
  });

  it('deleteException sends exactly two write statements: the DELETE and the version bump', async () => {
    const spy = querySpy(db());
    const f = await barberOfOpenLocation();
    await insertException(f.barberId, '2026-12-08', 540, 720);
    spy.clear();
    expect(
      await deleteException(owner, deleteInput(f.barberId, '2026-12-08'), {
        db: spy.client,
        now: DEFAULT_NOW,
      }),
    ).toEqual({ ok: true, newVersion: 2 });
    const writes = spy.statements.filter((q) => !/^\s*(begin|commit|select|set)\b/i.test(q));
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatch(/^\s*DELETE FROM shift_exception\b/);
    expect(writes[1]).toMatch(/^\s*UPDATE "barber" SET "schedule_version"/);
  });
});
