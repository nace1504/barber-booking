// T024: saveTemplateDay through the service layer on real Postgres (FR-009 (1), FR-010 (1)-(5)
// for the weekly template, D2, D5, D16, G-10, FR-016 (1)(4), VC-12, VC-13 (b), NFR-002, R7-3,
// C3). VC-3 / VC-4 / VC-13 / FR-016 / RP-2 / VC-14 also run on its row of cases.ts; the
// concurrency cases (NFR-007 (b)(c1)(c2), VC-5 (c), VC-8 (3), VC-9) are T025.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { createBarber, saveTemplateDay } from '../../../src/server/catalog/index';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import {
  MAX_SHIFTS_PER_DAY,
  SCHEDULE_MESSAGES,
  SHIFT_INPUT_MESSAGES,
} from '../../../src/server/catalog/schemas/schedule';
import { SHIFT_MESSAGES } from '../../../src/server/catalog/shifts';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { shiftsOutsideOpeningHours } from '../helpers/invariants';
import { querySpy } from '../helpers/query-spy';
import {
  barberSnapshot,
  insertBarberFixture,
  insertLocationFixture,
  TEST_OWNER,
} from '../write-ops/cases';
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

const ctx = () => ({ db: runtime });
const owner = TEST_OWNER;

const MONDAY = 1;
const TUESDAY = 2;
const SUNDAY = 7;

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

/**
 * A barber (versions 1) of a location open Monday to Saturday 08:00-20:00, closed on Sunday
 * (no row, FR-008 (5)).
 */
async function barberOfOpenLocation() {
  const f = await insertBarberFixture(other);
  for (let weekday = 1; weekday <= 6; weekday += 1) {
    await other.sql`
      INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
      VALUES (${f.locationId}, ${weekday}, 480, 1200)`;
  }
  return f;
}

async function insertShift(barberId: string, weekday: number, start: number, end: number) {
  await other.sql`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${barberId}, ${weekday}, ${start}, ${end})`;
}

/** Every template shift of a barber: [weekday, start_min, end_min], ordered. */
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
const input = (barberId: string, weekday: number, shifts: ShiftIn[], expectedVersion = 1) => ({
  barberId,
  weekday,
  shifts,
  expectedVersion,
});
/** Same shape with any `shifts` value (malformed inputs, NFR-002). */
const rawInput = (barberId: string, weekday: number, shifts: unknown) => ({
  barberId,
  weekday,
  shifts,
  expectedVersion: 1,
});

function managerOf(locationId: string): Actor {
  return {
    userId: '00000000-0000-4000-8000-00000000a024',
    displayName: 'Quản lý (test)',
    role: 'manager',
    locationId,
  };
}

describe('T024 messages', () => {
  it('messages, word for word (C3)', () => {
    expect(SHIFT_INPUT_MESSAGES).toEqual({
      shiftsRequired: 'Thiếu danh sách ca (gửi danh sách rỗng nếu thợ không làm ngày này)',
      shiftsInvalid:
        'Danh sách ca không hợp lệ, hãy gửi danh sách các ca, mỗi ca gồm giờ bắt đầu và giờ kết thúc',
      shiftsTooMany: 'Một ngày có tối đa 47 ca',
      shiftStartRequired: 'Thiếu giờ bắt đầu ca',
      shiftStartInvalid: 'Giờ bắt đầu ca phải có dạng HH:mm, là mốc 30 phút, từ 00:00 đến 23:30',
      shiftEndRequired: 'Thiếu giờ kết thúc ca',
      shiftEndInvalid: 'Giờ kết thúc ca phải có dạng HH:mm, là mốc 30 phút, từ 00:00 đến 23:30',
      shiftStartNotBeforeEnd: 'Giờ bắt đầu ca phải sớm hơn giờ kết thúc ca',
    });
    expect(SHIFT_MESSAGES.overlap).toBe('Ca làm việc bị trùng với ca khác');
    expect(
      SHIFT_MESSAGES.outsideHours(MONDAY, { open: 480, close: 1200 }, [
        { start: 420, end: 720 },
        { start: 1170, end: 1230 },
      ]),
    ).toBe(
      'Ca 07:00-12:00, 19:30-20:30 nằm ngoài giờ mở cửa Thứ Hai của cơ sở (08:00-20:00). ' +
        'Hãy chọn ca nằm trong giờ mở cửa',
    );
    expect(SHIFT_MESSAGES.closedDay(SUNDAY)).toBe(
      'Cơ sở đóng cửa Chủ Nhật nên không khai báo được ca vào ngày này. ' +
        'Hãy đặt giờ mở cửa Chủ Nhật trước, hoặc để trống danh sách ca',
    );
  });
});

describe('FR-009 save the template of one weekday', () => {
  it('FR-009 (1) Tuesday 09:00-12:00 and 13:00-18:00 stored as exactly two rows', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, MONDAY, 600, 660);
    expect(
      await saveTemplateDay(
        owner,
        input(f.barberId, TUESDAY, [s('09:00', '12:00'), s('13:00', '18:00')]),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    // Monday untouched: only the saved weekday is replaced.
    expect(await templateOf(f.barberId)).toEqual([
      [MONDAY, 600, 660],
      [TUESDAY, 540, 720],
      [TUESDAY, 780, 1080],
    ]);
    // Only schedule_version moves (plan "Kiểm phiên bản").
    const after = await barberSnapshot(other, f.barberId);
    expect(after.versions).toEqual({
      'barber.version': 1,
      'barber.services_version': 1,
      'barber.schedule_version': 2,
    });
  });

  it('FR-009 empty list clears the weekday', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, TUESDAY, 540, 720);
    await insertShift(f.barberId, TUESDAY, 780, 1080);
    await insertShift(f.barberId, MONDAY, 600, 660);
    expect(await saveTemplateDay(owner, input(f.barberId, TUESDAY, []), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await templateOf(f.barberId)).toEqual([[MONDAY, 600, 660]]);
  });

  it('FR-009 empty list on a closed weekday with no shift is a no-op (no D5 check on an empty list)', async () => {
    const f = await barberOfOpenLocation();
    expect(await saveTemplateDay(owner, input(f.barberId, SUNDAY, []), ctx())).toEqual({
      ok: true,
      newVersion: 1,
    });
  });

  it('FR-009 empty list clears a closed weekday that still has shifts (inserted directly)', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, SUNDAY, 540, 720);
    expect(await saveTemplateDay(owner, input(f.barberId, SUNDAY, []), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await templateOf(f.barberId)).toEqual([]);
  });

  it('VC-12 two saves chained by newVersion → version +2, rows = second list', async () => {
    const f = await barberOfOpenLocation();
    const first = await saveTemplateDay(
      owner,
      input(f.barberId, MONDAY, [s('09:00', '12:00')]),
      ctx(),
    );
    expect(first).toEqual({ ok: true, newVersion: 2 });
    const second = await saveTemplateDay(
      owner,
      input(f.barberId, MONDAY, [s('10:00', '11:00'), s('14:00', '16:00')], first.newVersion),
      ctx(),
    );
    expect(second).toEqual({ ok: true, newVersion: 3 });
    expect(await scheduleVersionOf(f.barberId)).toBe(3);
    expect(await templateOf(f.barberId)).toEqual([
      [MONDAY, 600, 660],
      [MONDAY, 840, 960],
    ]);
  });

  it('VC-13 same set different order → no-op (rows not rewritten, version unchanged)', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, MONDAY, 540, 720);
    await insertShift(f.barberId, MONDAY, 780, 900);
    const idsBefore = await other.sql`
      SELECT id, updated_at FROM shift_template WHERE barber_id = ${f.barberId} ORDER BY id`;
    const before = await barberSnapshot(other, f.barberId);
    expect(
      await saveTemplateDay(
        owner,
        input(f.barberId, MONDAY, [s('13:00', '15:00'), s('09:00', '12:00')]),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 1 });
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
    // Same row ids: nothing was deleted and inserted again.
    expect(
      await other.sql`
        SELECT id, updated_at FROM shift_template WHERE barber_id = ${f.barberId} ORDER BY id`,
    ).toEqual(idsBefore);
  });

  it('G-10 barber of an inactive location (and an inactive barber) can save a template', async () => {
    const f = await barberOfOpenLocation();
    await other.sql`UPDATE location SET active = false WHERE id = ${f.locationId}`;
    expect(
      await saveTemplateDay(owner, input(f.barberId, MONDAY, [s('09:00', '12:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    await other.sql`UPDATE barber SET active = false WHERE id = ${f.barberId}`;
    expect(
      await saveTemplateDay(owner, input(f.barberId, TUESDAY, [s('09:00', '12:00')], 2), ctx()),
    ).toEqual({ ok: true, newVersion: 3 });
    expect(await templateOf(f.barberId)).toEqual([
      [MONDAY, 540, 720],
      [TUESDAY, 540, 720],
    ]);
  });
});

describe('FR-010 shift rules (each rejection leaves the barber unchanged, NFR-002)', () => {
  /** Rejected with code/status/message; the barber's rows and versions are unchanged. */
  async function expectRejected(
    barberId: string,
    payload: unknown,
    code: string,
    status: number,
    message: string,
  ) {
    const before = await barberSnapshot(other, barberId);
    const error = await rejected(saveTemplateDay(owner, payload as never, ctx()));
    expect([error.code, error.status, error.message]).toEqual([code, status, message]);
    expect(await barberSnapshot(other, barberId)).toEqual(before);
  }

  it('FR-010 (1) 17:00-09:00 / 09:15-12:00 rejected', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, MONDAY, 540, 720);
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('17:00', '09:00')]),
      'VALIDATION_ERROR',
      422,
      SHIFT_INPUT_MESSAGES.shiftStartNotBeforeEnd,
    );
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('09:15', '12:00')]),
      'VALIDATION_ERROR',
      422,
      SHIFT_INPUT_MESSAGES.shiftStartInvalid,
    );
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('09:00', '12:45')]),
      'VALIDATION_ERROR',
      422,
      SHIFT_INPUT_MESSAGES.shiftEndInvalid,
    );
  });

  it('FR-010 (1) boundary: a zero-length shift 09:00-09:00 and 24:00 are rejected', async () => {
    const f = await barberOfOpenLocation();
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('09:00', '09:00')]),
      'VALIDATION_ERROR',
      422,
      SHIFT_INPUT_MESSAGES.shiftStartNotBeforeEnd,
    );
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('19:00', '24:00')]),
      'VALIDATION_ERROR',
      422,
      SHIFT_INPUT_MESSAGES.shiftEndInvalid,
    );
  });

  it('FR-010 (2) adding 11:00-15:00 next to 09:00-12:00 → "trùng ca"', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, MONDAY, 540, 720);
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('09:00', '12:00'), s('11:00', '15:00')]),
      'RULE_VIOLATION',
      409,
      DB_MESSAGES.shiftOverlap,
    );
    expect(await templateOf(f.barberId)).toEqual([[MONDAY, 540, 720]]);
  });

  it('FR-010 (3) 09:00-12:00 + 12:00-15:00 accepted', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, MONDAY, 540, 720);
    expect(
      await saveTemplateDay(
        owner,
        input(f.barberId, MONDAY, [s('09:00', '12:00'), s('12:00', '15:00')]),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await templateOf(f.barberId)).toEqual([
      [MONDAY, 540, 720],
      [MONDAY, 720, 900],
    ]);
  });

  it('FR-010 (4) 07:00-12:00 when open 08:00-20:00 → rejected, message contains "08:00-20:00"', async () => {
    const f = await barberOfOpenLocation();
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveTemplateDay(owner, input(f.barberId, MONDAY, [s('07:00', '12:00')]), ctx()),
    );
    expect([error.code, error.status]).toEqual(['RULE_VIOLATION', 409]);
    expect(error.message).toContain('08:00-20:00');
    expect(error.message).toBe(
      SHIFT_MESSAGES.outsideHours(MONDAY, { open: 480, close: 1200 }, [{ start: 420, end: 720 }]),
    );
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('FR-010 (4) only the shifts outside the hours are named', async () => {
    const f = await barberOfOpenLocation();
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('19:30', '20:30'), s('09:00', '12:00'), s('07:00', '08:00')]),
      'RULE_VIOLATION',
      409,
      'Ca 07:00-08:00, 19:30-20:30 nằm ngoài giờ mở cửa Thứ Hai của cơ sở (08:00-20:00). ' +
        'Hãy chọn ca nằm trong giờ mở cửa',
    );
  });

  it('FR-010 (5) Sunday closed → rejected', async () => {
    const f = await barberOfOpenLocation();
    await expectRejected(
      f.barberId,
      input(f.barberId, SUNDAY, [s('09:00', '12:00')]),
      'RULE_VIOLATION',
      409,
      SHIFT_MESSAGES.closedDay(SUNDAY),
    );
    expect(await templateOf(f.barberId)).toEqual([]);
  });

  it('FR-010 (4) boundary: shift exactly equal to opening hours 08:00-20:00 accepted', async () => {
    const f = await barberOfOpenLocation();
    expect(
      await saveTemplateDay(owner, input(f.barberId, MONDAY, [s('08:00', '20:00')]), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await templateOf(f.barberId)).toEqual([[MONDAY, 480, 1200]]);
    expect(
      (await shiftsOutsideOpeningHours(other.sql)).filter((r) => r.barber_id === f.barberId),
    ).toEqual([]);
  });

  it('FR-010 (4) boundary: shift 19:30-20:30 when close 20:00 rejected', async () => {
    const f = await barberOfOpenLocation();
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('19:30', '20:30')]),
      'RULE_VIOLATION',
      409,
      SHIFT_MESSAGES.outsideHours(MONDAY, { open: 480, close: 1200 }, [{ start: 1170, end: 1230 }]),
    );
  });

  it('FR-010 (2) two overlapping shifts inside the same input list rejected before any DB write ("trùng ca"), rows unchanged', async () => {
    const f = await barberOfOpenLocation();
    // Nothing stored on Tuesday: the overlap is inside the input, not with a stored row.
    await insertShift(f.barberId, MONDAY, 540, 720);
    const spy = querySpy(db());
    const before = await barberSnapshot(other, f.barberId);
    const error = await rejected(
      saveTemplateDay(
        owner,
        input(f.barberId, TUESDAY, [s('13:00', '18:00'), s('09:00', '12:00'), s('11:30', '13:30')]),
        { db: spy.client },
      ),
    );
    expect([error.code, error.status, error.message]).toEqual([
      'RULE_VIOLATION',
      409,
      DB_MESSAGES.shiftOverlap,
    ]);
    // Rejected by the check, not by the EXCLUDE constraint: no write statement was ever sent.
    expect(error.cause).toBeUndefined();
    expect(spy.statements.filter((q) => /^(insert|delete|update)\b/i.test(q))).toEqual([]);
    // Control: the spy did record this call, up to the step-6 row lock (so an empty filter above
    // is not an empty recording).
    expect(spy.statements.some((q) => /^select\b[\s\S]*\bfor update$/i.test(q))).toBe(true);
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('FR-010 (2) a shift both overlapping and outside the hours → "trùng ca" (overlap checked before D5)', async () => {
    const f = await barberOfOpenLocation();
    // 07:00-09:00 is outside 08:00-20:00 and overlaps 08:30-12:00.
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('07:00', '09:00'), s('08:30', '12:00')]),
      'RULE_VIOLATION',
      409,
      DB_MESSAGES.shiftOverlap,
    );
  });

  it('FR-010 (2) a duplicated shift in the input is an overlap', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, MONDAY, 540, 720);
    await expectRejected(
      f.barberId,
      input(f.barberId, MONDAY, [s('09:00', '12:00'), s('09:00', '12:00')]),
      'RULE_VIOLATION',
      409,
      DB_MESSAGES.shiftOverlap,
    );
  });

  it('NFR-002 / R7-3 malformed inputs → 422 naming the problem, nothing written', async () => {
    const f = await barberOfOpenLocation();
    await insertShift(f.barberId, MONDAY, 540, 720);
    const noShifts = { barberId: f.barberId, weekday: MONDAY, expectedVersion: 1 };
    const cases: [unknown, string][] = [
      [noShifts, SHIFT_INPUT_MESSAGES.shiftsRequired],
      [rawInput(f.barberId, MONDAY, null), SHIFT_INPUT_MESSAGES.shiftsInvalid],
      [rawInput(f.barberId, MONDAY, '09:00-12:00'), SHIFT_INPUT_MESSAGES.shiftsInvalid],
      [rawInput(f.barberId, MONDAY, ['09:00-12:00']), SHIFT_INPUT_MESSAGES.shiftsInvalid],
      [rawInput(f.barberId, MONDAY, [{ start: '09:00' }]), SHIFT_INPUT_MESSAGES.shiftEndRequired],
      [rawInput(f.barberId, MONDAY, [{ end: '12:00' }]), SHIFT_INPUT_MESSAGES.shiftStartRequired],
      [
        rawInput(f.barberId, MONDAY, [{ start: 540, end: 720 }]),
        SHIFT_INPUT_MESSAGES.shiftStartInvalid,
      ],
      [
        rawInput(f.barberId, MONDAY, [{ start: '09:00', end: '12:00', weekday: 2 }]),
        INPUT_MESSAGES.unknownField,
      ],
      [
        rawInput(f.barberId, MONDAY, [s('09:00', `12:00${' '.repeat(100)}`)]),
        SHIFT_INPUT_MESSAGES.shiftEndInvalid,
      ],
      [
        input(
          f.barberId,
          MONDAY,
          Array.from({ length: MAX_SHIFTS_PER_DAY + 1 }, () => s('09:00', '09:30')),
        ),
        SHIFT_INPUT_MESSAGES.shiftsTooMany,
      ],
      [rawInput(f.barberId, 0, [s('09:00', '12:00')]), SCHEDULE_MESSAGES.weekdayInvalid],
      [rawInput(f.barberId, 8, [s('09:00', '12:00')]), SCHEDULE_MESSAGES.weekdayInvalid],
      [
        { ...rawInput(f.barberId, MONDAY, []), locationId: f.locationId },
        INPUT_MESSAGES.unknownField,
      ],
    ];
    for (const [payload, message] of cases) {
      await expectRejected(f.barberId, payload, 'VALIDATION_ERROR', 422, message);
    }
    expect(await templateOf(f.barberId)).toEqual([[MONDAY, 540, 720]]);
  });

  it(`D4 boundary: ${MAX_SHIFTS_PER_DAY} half-hour shifts 00:00-23:30 fill a day open 00:00-23:30`, async () => {
    const f = await insertBarberFixture(other);
    await other.sql`
      INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
      VALUES (${f.locationId}, ${MONDAY}, 0, 1410)`;
    const all = Array.from({ length: MAX_SHIFTS_PER_DAY }, (_, i) => ({
      start: `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`,
      end: `${String(Math.floor((i + 1) / 2)).padStart(2, '0')}:${(i + 1) % 2 ? '30' : '00'}`,
    }));
    expect(await saveTemplateDay(owner, input(f.barberId, MONDAY, all), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect((await templateOf(f.barberId)).length).toBe(MAX_SHIFTS_PER_DAY);
  });
});

describe('FR-009 (5) a new barber', () => {
  it('FR-009 (5) a barber just created has no shift_template row', async () => {
    const b = await insertLocationFixture(other);
    const created = await createBarber(
      owner,
      { locationId: b.locationId, displayName: 'Minh' },
      ctx(),
    );
    expect(created.ok).toBe(true);
    expect(await templateOf(created.id)).toEqual([]);
  });
});

describe('FR-016 permissions', () => {
  it('FR-016 (4) owner saves for barbers of B1 and B2', async () => {
    const t1 = await barberOfOpenLocation();
    const t2 = await barberOfOpenLocation();
    for (const f of [t1, t2]) {
      expect(
        await saveTemplateDay(owner, input(f.barberId, MONDAY, [s('09:00', '12:00')]), ctx()),
      ).toEqual({ ok: true, newVersion: 2 });
      expect(await templateOf(f.barberId)).toEqual([[MONDAY, 540, 720]]);
    }
  });

  it('FR-016 (1) manager of B1 on barber of B2 → 403, rows unchanged; manager of B2 → ok', async () => {
    const t1 = await barberOfOpenLocation();
    const t2 = await barberOfOpenLocation();
    await insertShift(t2.barberId, MONDAY, 540, 720);
    const before = await barberSnapshot(other, t2.barberId);
    const forbidden = await rejected(
      saveTemplateDay(
        managerOf(t1.locationId),
        input(t2.barberId, MONDAY, [s('13:00', '15:00')]),
        ctx(),
      ),
    );
    expect([forbidden.code, forbidden.status]).toEqual(['FORBIDDEN', 403]);
    // Also with a version that would be stale: 403 before 409 (VC-8 (1)).
    const forbiddenStale = await rejected(
      saveTemplateDay(
        managerOf(t1.locationId),
        input(t2.barberId, MONDAY, [s('13:00', '15:00')], 9),
        ctx(),
      ),
    );
    expect(forbiddenStale.code).toBe('FORBIDDEN');
    expect(await barberSnapshot(other, t2.barberId)).toEqual(before);
    expect(
      await saveTemplateDay(
        managerOf(t2.locationId),
        input(t2.barberId, MONDAY, [s('13:00', '15:00')]),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await templateOf(t2.barberId)).toEqual([[MONDAY, 780, 900]]);
  });
});
