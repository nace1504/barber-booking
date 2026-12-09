// T027: addLocationClosure, updateLocationClosure and deleteLocationClosure through the service
// layer on real Postgres (FR-011 (1)(2)(4), D7, G-8, G-9, GA-2, GA-6, GT-2, NFR-003 (2), B-27,
// VC-13 (b), FR-016 (1), NFR-002, R7-3, C2, C3, C4). VC-3 / VC-4 / VC-13 / FR-016 / RP-2 / VC-14
// also run on their rows of cases.ts. The effect of a closure on availability is T030.
// "Today" comes from ctx.now (NFR-003): the default puts today on 01/12/2026 in Vietnam, so the
// last day a closure may reach is 01/12/2027 (today + 365 days, B-27).
//
// C4, the two 23503 branches of deleteLocationClosure (runWriteTx(..., { operation: 'delete' })):
// no table of F1 references location_closure, so a test-only table referencing one closure with
// RESTRICT makes the DELETE fail with 23503 → "chỉ có thể ngừng hoạt động"; the very same DELETE
// run through runWriteTx without the option → NOT_FOUND.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { CLOSURE_MESSAGES } from '../../../src/server/catalog/closures';
import {
  addLocationClosure,
  deleteLocationClosure,
  updateLocationClosure,
} from '../../../src/server/catalog/index';
import {
  CLOSURE_INPUT_MESSAGES,
  DAY_RANGE_INPUT_MESSAGES,
} from '../../../src/server/catalog/schemas/closure';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { DATE_LIMIT_MESSAGES } from '../../../src/server/db/today';
import { runWriteTx } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy } from '../helpers/query-spy';
import { insertLocationFixture, locationSnapshot, TEST_OWNER } from '../write-ops/cases';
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
/** 10:00 on 10/12/2026 in Vietnam (spec FR-011 (4): "hôm nay là 10/12/2026"). */
const DEC_10 = new Date('2026-12-10T03:00:00Z');
const ctx = (now: Date = DEFAULT_NOW) => ({ db: runtime, now });
const owner = TEST_OWNER;

const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const FORBIDDEN_MESSAGE = 'Bạn không có quyền thực hiện thao tác này';
/** DATE_LIMIT_MESSAGES.tooFar for today = 01/12/2026 (ctx()), word for word. */
const TOO_FAR = 'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 01/12/2027). Hãy chọn lại ngày';

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

const triple = (e: AppError) => [e.code, e.status, e.message];

/** A location (versions 1) with no closure. */
const newLocation = () => insertLocationFixture(other);

/** Inserts a closure [first, last] by SQL (bypasses every rule: past or far ranges). */
async function insertClosure(
  locationId: string,
  first: string,
  last: string,
  reason: string | null = null,
): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO location_closure (location_id, days, reason)
    VALUES (${locationId}, daterange(${first}::date, ${last}::date, '[]'), ${reason})
    RETURNING id`;
  return row!.id;
}

/** Closures of a location: [days as stored ('[first,last+1)'), reason], in date order. */
async function closuresOf(locationId: string): Promise<[string, string | null][]> {
  const rows = await other.sql<{ days: string; reason: string | null }[]>`
    SELECT days::text AS days, reason FROM location_closure
    WHERE location_id = ${locationId} ORDER BY days`;
  return rows.map((r) => [r.days, r.reason]);
}

async function versionsOf(locationId: string) {
  const [row] = await other.sql<{ version: number; schedule_version: number }[]>`
    SELECT version, schedule_version FROM location WHERE id = ${locationId}`;
  return row ? [row.version, row.schedule_version] : undefined;
}

const addInput = (
  locationId: string,
  from: string,
  to: string,
  reason?: string | null,
  expectedVersion = 1,
) => ({
  locationId,
  from,
  to,
  ...(reason === undefined ? {} : { reason }),
  expectedVersion,
});
const updateInput = (
  closureId: string,
  from: string,
  to: string,
  reason: string | null = null,
  expectedVersion = 1,
) => ({ closureId, from, to, reason, expectedVersion });
const deleteInput = (closureId: string, expectedVersion = 1) => ({ closureId, expectedVersion });

function managerOf(locationId: string): Actor {
  return {
    userId: '00000000-0000-4000-8000-00000000a027',
    displayName: 'Quản lý (test)',
    role: 'manager',
    locationId,
  };
}

describe('T027 messages', () => {
  it('messages, word for word (C3)', () => {
    expect(CLOSURE_MESSAGES.pastStart('2026-12-09', '2026-12-10')).toBe(
      'Không thể khai báo ngày nghỉ bắt đầu từ ngày đã qua (09/12/2026). ' +
        'Hãy chọn ngày bắt đầu từ hôm nay (10/12/2026) trở đi',
    );
    expect(CLOSURE_MESSAGES.ended({ first: '2026-12-05', last: '2026-12-08' }, '2026-12-10')).toBe(
      'Ngày nghỉ từ 05/12/2026 đến 08/12/2026 đã kết thúc nên không thể sửa hoặc xóa. ' +
        'Chỉ sửa, xóa được ngày nghỉ còn kéo dài tới hôm nay (10/12/2026) trở đi',
    );
    expect(
      CLOSURE_MESSAGES.overlap([
        { first: '2026-12-07', last: '2026-12-07' },
        { first: '2026-12-09', last: '2026-12-11' },
      ]),
    ).toBe(
      'Ngày nghỉ bị trùng với ngày nghỉ đã có (ngày 07/12/2026; từ 09/12/2026 đến 11/12/2026). ' +
        'Hãy chọn khoảng ngày khác hoặc sửa ngày nghỉ đã có',
    );
    expect(CLOSURE_MESSAGES.endBeforeToday('2026-12-10')).toBe(
      'Ngày kết thúc nghỉ không thể trước hôm nay (10/12/2026). ' +
        'Muốn bỏ các ngày nghỉ từ hôm nay trở đi, hãy xóa ngày nghỉ này (các ngày đã qua được giữ lại)',
    );
    expect(DATE_LIMIT_MESSAGES.tooFar('2027-12-01')).toBe(TOO_FAR);
    expect(DAY_RANGE_INPUT_MESSAGES).toEqual({
      fromRequired: 'Thiếu ngày bắt đầu nghỉ',
      fromInvalid: 'Ngày bắt đầu nghỉ không hợp lệ, hãy chọn lại ngày trên lịch',
      toRequired: 'Thiếu ngày kết thúc nghỉ',
      toInvalid: 'Ngày kết thúc nghỉ không hợp lệ, hãy chọn lại ngày trên lịch',
      fromAfterTo: 'Ngày bắt đầu nghỉ phải trước hoặc trùng ngày kết thúc nghỉ. Hãy chọn lại ngày',
    });
    expect(CLOSURE_INPUT_MESSAGES).toEqual({
      idRequired: 'Thiếu mã ngày nghỉ',
      idInvalid: 'Mã ngày nghỉ không hợp lệ',
      reasonInvalid: 'Lý do nghỉ không hợp lệ',
      reasonRequired: 'Thiếu trường lý do nghỉ (gửi rỗng nếu không có lý do)',
      reasonTooLong: 'Lý do nghỉ dài tối đa 200 ký tự',
      reasonInvalidCharacter: 'Lý do nghỉ chứa ký tự không hợp lệ (xuống dòng, tab hoặc ký tự ẩn)',
    });
  });
});

describe('FR-011 (1)(2) add and delete', () => {
  it('FR-011 (1) closure 07/12/2026 stored for B only', async () => {
    const b = await newLocation();
    const b2 = await newLocation();
    const result = await addLocationClosure(
      owner,
      addInput(b.locationId, '2026-12-07', '2026-12-07'),
      ctx(),
    );
    expect(result).toEqual({ ok: true, id: expect.any(String), newVersion: 2 });
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-07,2026-12-08)', null]]);
    const [row] = await other.sql<{ id: string }[]>`
      SELECT id FROM location_closure WHERE location_id = ${b.locationId}`;
    expect(result.id).toBe(row!.id);
    // location.schedule_version only; the other location is untouched.
    expect(await versionsOf(b.locationId)).toEqual([1, 2]);
    expect(await closuresOf(b2.locationId)).toEqual([]);
    expect(await versionsOf(b2.locationId)).toEqual([1, 1]);
  });

  it('FR-011 (2) delete future closure removes it', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-07', '2026-12-09', 'Sửa điện');
    const keep = await insertClosure(b.locationId, '2026-12-20', '2026-12-20');
    expect(await deleteLocationClosure(owner, deleteInput(id), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-20,2026-12-21)', null]]);
    // Deleted already → 404, nothing written (C2).
    const gone = await rejected(deleteLocationClosure(owner, deleteInput(id, 2), ctx()));
    expect(triple(gone)).toEqual(['NOT_FOUND', 404, NOT_FOUND_MESSAGE]);
    expect(await versionsOf(b.locationId)).toEqual([1, 2]);
    expect(keep).toEqual(expect.any(String));
  });

  it('single-day range (from = to) accepted; from > to rejected (422), nothing written', async () => {
    const b = await newLocation();
    const before = await locationSnapshot(other, b.locationId);
    const error = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2026-12-09', '2026-12-08'), ctx()),
    );
    expect(triple(error)).toEqual(['VALIDATION_ERROR', 422, DAY_RANGE_INPUT_MESSAGES.fromAfterTo]);
    const id = await insertClosure(b.locationId, '2026-12-20', '2026-12-21');
    const onUpdate = await rejected(
      updateLocationClosure(owner, updateInput(id, '2026-12-22', '2026-12-21'), ctx()),
    );
    expect(triple(onUpdate)).toEqual([
      'VALIDATION_ERROR',
      422,
      DAY_RANGE_INPUT_MESSAGES.fromAfterTo,
    ]);
    await other.sql`DELETE FROM location_closure WHERE id = ${id}`;
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
    await addLocationClosure(owner, addInput(b.locationId, '2026-12-08', '2026-12-08'), ctx());
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-08,2026-12-09)', null]]);
  });

  it('G-8 long range (90 days) accepted', async () => {
    const b = await newLocation();
    // 01/12/2026 .. 28/02/2027 is 90 days.
    await addLocationClosure(owner, addInput(b.locationId, '2026-12-01', '2027-02-28'), ctx());
    const [row] = await other.sql<{ n: number }[]>`
      SELECT upper(days) - lower(days) AS n FROM location_closure
      WHERE location_id = ${b.locationId}`;
    expect(row!.n).toBe(90);
  });
});

describe('GA-6 overlap, ongoing and ended ranges, update (in place when the start is kept, else delete + add)', () => {
  it('GA-6 overlapping closure rejected with message naming the existing range', async () => {
    const b = await newLocation();
    await insertClosure(b.locationId, '2026-12-07', '2026-12-09');
    await insertClosure(b.locationId, '2026-12-12', '2026-12-12');
    const before = await locationSnapshot(other, b.locationId);
    const one = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2026-12-09', '2026-12-10'), ctx()),
    );
    expect(triple(one)).toEqual([
      'RULE_VIOLATION',
      409,
      'Ngày nghỉ bị trùng với ngày nghỉ đã có (từ 07/12/2026 đến 09/12/2026). ' +
        'Hãy chọn khoảng ngày khác hoặc sửa ngày nghỉ đã có',
    ]);
    // Checked by the function, before any write: not the generic text of the EXCLUDE constraint.
    expect(one.cause).toBeUndefined();
    const both = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2026-12-01', '2026-12-31'), ctx()),
    );
    expect(both.message).toBe(
      CLOSURE_MESSAGES.overlap([
        { first: '2026-12-07', last: '2026-12-09' },
        { first: '2026-12-12', last: '2026-12-12' },
      ]),
    );
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
    // Adjacent ranges do not overlap.
    await addLocationClosure(owner, addInput(b.locationId, '2026-12-10', '2026-12-11'), ctx());
    expect((await closuresOf(b.locationId)).map(([days]) => days)).toEqual([
      '[2026-12-07,2026-12-10)',
      '[2026-12-10,2026-12-12)',
      '[2026-12-12,2026-12-13)',
    ]);
  });

  it('GA-6 update overlapping another closure rejected; overlapping only itself accepted', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-07', '2026-12-09');
    await insertClosure(b.locationId, '2026-12-14', '2026-12-15');
    const before = await locationSnapshot(other, b.locationId);
    const error = await rejected(
      updateLocationClosure(owner, updateInput(id, '2026-12-08', '2026-12-14'), ctx()),
    );
    expect(error.message).toBe(
      CLOSURE_MESSAGES.overlap([{ first: '2026-12-14', last: '2026-12-15' }]),
    );
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
    const ok = await updateLocationClosure(
      owner,
      updateInput(id, '2026-12-08', '2026-12-10'),
      ctx(),
    );
    expect(ok).toEqual({ ok: true, id: expect.any(String), newVersion: 2 });
    expect((await closuresOf(b.locationId)).map(([days]) => days)).toEqual([
      '[2026-12-08,2026-12-11)',
      '[2026-12-14,2026-12-16)',
    ]);
  });

  it('GA-6 deleting an ongoing range keeps the past part, removes from today', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-08', '2026-12-12', 'Sửa điện');
    expect(await deleteLocationClosure(owner, deleteInput(id), ctx(DEC_10))).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-08,2026-12-10)', 'Sửa điện']]);
  });

  it('GA-6 deleting a range starting today removes it all (boundary)', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-10', '2026-12-12');
    await deleteLocationClosure(owner, deleteInput(id), ctx(DEC_10));
    expect(await closuresOf(b.locationId)).toEqual([]);
  });

  it('GA-6 a range ending today is ongoing: deleting it keeps the days before today', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-08', '2026-12-10');
    await deleteLocationClosure(owner, deleteInput(id), ctx(DEC_10));
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-08,2026-12-10)', null]]);
  });

  it('GA-6 ended range cannot be deleted or updated, nothing written', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-05', '2026-12-09');
    const before = await locationSnapshot(other, b.locationId);
    const ended = CLOSURE_MESSAGES.ended({ first: '2026-12-05', last: '2026-12-09' }, '2026-12-10');
    for (const call of [
      () => deleteLocationClosure(owner, deleteInput(id), ctx(DEC_10)),
      () => updateLocationClosure(owner, updateInput(id, '2026-12-10', '2026-12-11'), ctx(DEC_10)),
    ]) {
      expect(triple(await rejected(call()))).toEqual(['RULE_VIOLATION', 409, ended]);
    }
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
  });

  it('GA-6 update = delete + add: a range not started is replaced, an ongoing one keeps its past part', async () => {
    const b = await newLocation();
    const future = await insertClosure(b.locationId, '2026-12-20', '2026-12-21', 'Cũ');
    const ongoing = await insertClosure(b.locationId, '2026-12-08', '2026-12-12', 'Sửa điện');
    const moved = await updateLocationClosure(
      owner,
      updateInput(future, '2026-12-24', '2026-12-26', 'Mới'),
      ctx(DEC_10),
    );
    expect(moved).toEqual({ ok: true, id: expect.any(String), newVersion: 2 });
    expect(moved.id).not.toBe(future);
    // ctx.now = 10/12: the days 08-09/12 of the ongoing range stay as they were.
    const extended = await updateLocationClosure(
      owner,
      updateInput(ongoing, '2026-12-10', '2026-12-15', 'Sửa điện', 2),
      ctx(DEC_10),
    );
    expect(extended.newVersion).toBe(3);
    expect(await closuresOf(b.locationId)).toEqual([
      ['[2026-12-08,2026-12-10)', 'Sửa điện'],
      ['[2026-12-10,2026-12-16)', 'Sửa điện'],
      ['[2026-12-24,2026-12-27)', 'Mới'],
    ]);
    const [row] = await other.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM location_closure WHERE id = ${future}`;
    expect(row!.n).toBe(0);
  });

  describe('GA-6 updating an ongoing range (owner decision 2026-12-01, option B)', () => {
    /** Closure 08/12-12/12/2026 ("Sửa điện"), ongoing on 10/12 (ctx(DEC_10)). */
    async function ongoing() {
      const b = await newLocation();
      const id = await insertClosure(b.locationId, '2026-12-08', '2026-12-12', 'Sửa điện');
      return { ...b, id };
    }

    it('(a) open, save, no edit: the stored range sent back → ok, no-op, version and DB unchanged', async () => {
      const f = await ongoing();
      const before = await locationSnapshot(other, f.locationId);
      expect(
        await updateLocationClosure(
          owner,
          updateInput(f.id, '2026-12-08', '2026-12-12', 'Sửa điện'),
          ctx(DEC_10),
        ),
      ).toEqual({ ok: true, id: f.id, newVersion: 1 });
      expect(await locationSnapshot(other, f.locationId)).toEqual(before);
    });

    it('(b) only the reason changes → one row, same id and start, new reason', async () => {
      const f = await ongoing();
      expect(
        await updateLocationClosure(
          owner,
          updateInput(f.id, '2026-12-08', '2026-12-12', 'Mất nước'),
          ctx(DEC_10),
        ),
      ).toEqual({ ok: true, id: f.id, newVersion: 2 });
      expect(await closuresOf(f.locationId)).toEqual([['[2026-12-08,2026-12-13)', 'Mất nước']]);
      const [row] = await other.sql<{ id: string }[]>`
        SELECT id FROM location_closure WHERE location_id = ${f.locationId}`;
      expect(row!.id).toBe(f.id);
    });

    it('(c) only the last day changes (later, or today) → one row, same id and start', async () => {
      const f = await ongoing();
      await updateLocationClosure(
        owner,
        updateInput(f.id, '2026-12-08', '2026-12-20', 'Sửa điện'),
        ctx(DEC_10),
      );
      expect(await closuresOf(f.locationId)).toEqual([['[2026-12-08,2026-12-21)', 'Sửa điện']]);
      // Shortened to end today: the past days stay, still one row.
      expect(
        await updateLocationClosure(
          owner,
          updateInput(f.id, '2026-12-08', '2026-12-10', 'Sửa điện', 2),
          ctx(DEC_10),
        ),
      ).toEqual({ ok: true, id: f.id, newVersion: 3 });
      expect(await closuresOf(f.locationId)).toEqual([['[2026-12-08,2026-12-11)', 'Sửa điện']]);
    });

    it('boundary: a range starting today, start kept, last day changed → in place, same id', async () => {
      const b = await newLocation();
      const id = await insertClosure(b.locationId, '2026-12-10', '2026-12-12', 'Sửa điện');
      expect(
        await updateLocationClosure(
          owner,
          updateInput(id, '2026-12-10', '2026-12-15', 'Sửa điện'),
          ctx(DEC_10),
        ),
      ).toEqual({ ok: true, id, newVersion: 2 });
      expect(await closuresOf(b.locationId)).toEqual([['[2026-12-10,2026-12-16)', 'Sửa điện']]);
      const [row] = await other.sql<{ id: string }[]>`
        SELECT id FROM location_closure WHERE location_id = ${b.locationId}`;
      expect(row!.id).toBe(id);
    });

    it('(d) a past start other than the stored one → pastStart, unchanged', async () => {
      const f = await ongoing();
      const before = await locationSnapshot(other, f.locationId);
      for (const from of ['2026-12-07', '2026-12-09']) {
        const error = await rejected(
          updateLocationClosure(
            owner,
            updateInput(f.id, from, '2026-12-12', 'Sửa điện'),
            ctx(DEC_10),
          ),
        );
        expect(triple(error)).toEqual([
          'RULE_VIOLATION',
          409,
          CLOSURE_MESSAGES.pastStart(from, '2026-12-10'),
        ]);
      }
      expect(await locationSnapshot(other, f.locationId)).toEqual(before);
    });

    it('stored start kept with a last day before today → endBeforeToday (deleting keeps the past days), unchanged', async () => {
      const f = await ongoing();
      const before = await locationSnapshot(other, f.locationId);
      for (const to of ['2026-12-09', '2026-12-08']) {
        const error = await rejected(
          updateLocationClosure(
            owner,
            updateInput(f.id, '2026-12-08', to, 'Sửa điện'),
            ctx(DEC_10),
          ),
        );
        expect(triple(error)).toEqual([
          'RULE_VIOLATION',
          409,
          CLOSURE_MESSAGES.endBeforeToday('2026-12-10'),
        ]);
      }
      expect(await locationSnapshot(other, f.locationId)).toEqual(before);
    });

    it('order: stored start kept with a last day too far → tooFar; overlap with another closure → overlap message', async () => {
      const f = await ongoing();
      await insertClosure(f.locationId, '2026-12-14', '2026-12-15');
      const before = await locationSnapshot(other, f.locationId);
      const far = await rejected(
        updateLocationClosure(owner, updateInput(f.id, '2026-12-08', '2027-12-11'), ctx(DEC_10)),
      );
      expect(far.message).toBe(
        'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 10/12/2027). Hãy chọn lại ngày',
      );
      const overlap = await rejected(
        updateLocationClosure(owner, updateInput(f.id, '2026-12-08', '2026-12-14'), ctx(DEC_10)),
      );
      expect(overlap.message).toBe(
        CLOSURE_MESSAGES.overlap([{ first: '2026-12-14', last: '2026-12-15' }]),
      );
      expect(await locationSnapshot(other, f.locationId)).toEqual(before);
    });
  });

  it('GA-6 update in place (start kept) in one transaction: failure at the version bump leaves the row and the version', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-08', '2026-12-12', 'Sửa điện');
    // A test-only trigger fails the UPDATE of the location row (bumpVersion, after the in-place
    // UPDATE of the closure) when schedule_version is 4242; no test hook needed.
    await other.sql`UPDATE location SET schedule_version = 4242 WHERE id = ${b.locationId}`;
    await other.sql`
      CREATE FUNCTION test_fail_t027() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test: fail at the version bump'; END $$`;
    await other.sql`
      CREATE TRIGGER test_fail_t027 BEFORE UPDATE ON location FOR EACH ROW
      WHEN (OLD.schedule_version = 4242) EXECUTE FUNCTION test_fail_t027()`;
    try {
      const before = await locationSnapshot(other, b.locationId);
      const spy = querySpy(db());
      const error = await rejected(
        updateLocationClosure(
          owner,
          updateInput(id, '2026-12-08', '2026-12-20', 'Mất nước', 4242),
          { db: spy.client, now: DEC_10 },
        ),
      );
      expect(error.code).toBe('INTERNAL_ERROR');
      // The in-place UPDATE of the closure did run before the failing bump.
      const writes = spy.statements.filter((q) => /^\s*UPDATE\b/i.test(q));
      expect(writes[0]).toMatch(/^\s*UPDATE location_closure\b/);
      expect(writes[1]).toMatch(/^\s*UPDATE "location" SET "schedule_version"/);
      // On the one connection of the spy (max 1), that UPDATE ran inside the write transaction:
      // after its BEGIN and before the ROLLBACK that undid it.
      const at = (re: RegExp) => spy.statements.findIndex((q) => re.test(q));
      const closureUpdate = at(/^\s*UPDATE location_closure\b/);
      expect(at(/^begin\b/i)).toBeGreaterThanOrEqual(0);
      expect(at(/^begin\b/i)).toBeLessThan(closureUpdate);
      expect(spy.statements.slice(closureUpdate)).toContain('rollback');
      expect(spy.statements.slice(closureUpdate).some((q) => /^commit\b/i.test(q))).toBe(false);
      expect(await locationSnapshot(other, b.locationId)).toEqual(before);
    } finally {
      await other.sql`DROP TRIGGER test_fail_t027 ON location`;
      await other.sql`DROP FUNCTION test_fail_t027()`;
    }
  });

  it('GA-6 update with another start = delete + add in one transaction (failure leaves original)', async () => {
    const b = await newLocation();
    const future = await insertClosure(b.locationId, '2026-12-20', '2026-12-21', 'Cũ');
    const ongoing = await insertClosure(b.locationId, '2026-12-08', '2026-12-12', 'Sửa điện');
    const before = await locationSnapshot(other, b.locationId);
    let reached = 0;
    testHooks.register(
      'betweenDeleteAndInsert',
      () => {
        reached += 1;
        throw new Error('test: fail between the delete and the insert');
      },
      { op: 'updateLocationClosure' },
    );
    for (const id of [future, ongoing]) {
      const error = await rejected(
        updateLocationClosure(owner, updateInput(id, '2026-12-24', '2026-12-26'), ctx(DEC_10)),
      );
      expect(error.code).toBe('INTERNAL_ERROR');
    }
    expect(reached).toBe(2);
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
  });

  it('VC-13 (b) update with the same range and reason → no-op; another reason only → change', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-07', '2026-12-09', 'Sửa điện');
    const before = await locationSnapshot(other, b.locationId);
    expect(
      await updateLocationClosure(
        owner,
        updateInput(id, '2026-12-07', '2026-12-09', ` ${'Sửa điện'.normalize('NFD')} `),
        ctx(),
      ),
    ).toEqual({ ok: true, id, newVersion: 1 });
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
    const changed = await updateLocationClosure(
      owner,
      updateInput(id, '2026-12-07', '2026-12-09', null),
      ctx(),
    );
    // Same start: updated in place, same id.
    expect(changed).toEqual({ ok: true, id, newVersion: 2 });
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-07,2026-12-10)', null]]);
  });
});

describe('FR-011 (4) / NFR-003 (2): from today on, today computed by the database', () => {
  it('FR-011 (4) add/update/delete for a past date rejected (today = 10/12/2026)', async () => {
    const b = await newLocation();
    const future = await insertClosure(b.locationId, '2026-12-20', '2026-12-21');
    const past = await insertClosure(b.locationId, '2026-12-09', '2026-12-09');
    const before = await locationSnapshot(other, b.locationId);
    const pastStart = CLOSURE_MESSAGES.pastStart('2026-12-09', '2026-12-10');
    for (const call of [
      () =>
        addLocationClosure(owner, addInput(b.locationId, '2026-12-09', '2026-12-09'), ctx(DEC_10)),
      // A range starting in the past is refused even if it reaches today.
      () =>
        addLocationClosure(owner, addInput(b.locationId, '2026-12-09', '2026-12-11'), ctx(DEC_10)),
      () =>
        updateLocationClosure(owner, updateInput(future, '2026-12-09', '2026-12-21'), ctx(DEC_10)),
    ]) {
      expect(triple(await rejected(call()))).toEqual(['RULE_VIOLATION', 409, pastStart]);
    }
    const onDelete = await rejected(deleteLocationClosure(owner, deleteInput(past), ctx(DEC_10)));
    expect(onDelete.message).toBe(
      CLOSURE_MESSAGES.ended({ first: '2026-12-09', last: '2026-12-09' }, '2026-12-10'),
    );
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
  });

  it('FR-011 (4) boundary: closure starting today accepted', async () => {
    const b = await newLocation();
    await addLocationClosure(
      owner,
      addInput(b.locationId, '2026-12-10', '2026-12-10'),
      ctx(DEC_10),
    );
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-10,2026-12-11)', null]]);
  });

  it('NFR-003 (2) at 2026-12-09T23:30Z (ctx.now) adding a closure for 09/12 is rejected and for 10/12 accepted', async () => {
    const b = await newLocation();
    const now = new Date('2026-12-09T23:30:00Z');
    const error = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2026-12-09', '2026-12-09'), ctx(now)),
    );
    expect(triple(error)).toEqual([
      'RULE_VIOLATION',
      409,
      CLOSURE_MESSAGES.pastStart('2026-12-09', '2026-12-10'),
    ]);
    await addLocationClosure(owner, addInput(b.locationId, '2026-12-10', '2026-12-10'), ctx(now));
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-10,2026-12-11)', null]]);
  });

  it('order: a wrong expectedVersion on a past or ended range → VERSION_CONFLICT (version first)', async () => {
    const b = await newLocation();
    const ended = await insertClosure(b.locationId, '2026-12-05', '2026-12-06');
    for (const call of [
      () =>
        addLocationClosure(
          owner,
          addInput(b.locationId, '2026-12-09', '2026-12-09', null, 7),
          ctx(DEC_10),
        ),
      () =>
        updateLocationClosure(
          owner,
          updateInput(ended, '2026-12-12', '2026-12-12', null, 7),
          ctx(DEC_10),
        ),
      () => deleteLocationClosure(owner, deleteInput(ended, 7), ctx(DEC_10)),
    ]) {
      expect(triple(await rejected(call()))).toEqual([
        'VERSION_CONFLICT',
        409,
        VERSION_CONFLICT_MESSAGE,
      ]);
    }
  });
});

describe('B-27 upper bound: last day ≤ today + 365 days', () => {
  it('today=01/12/2026: end 01/12/2027 (day 365) accepted; 02/12/2027 (day 366) refused naming 01/12/2027, nothing written', async () => {
    const b = await newLocation();
    const before = await locationSnapshot(other, b.locationId);
    const error = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2027-11-30', '2027-12-02'), ctx()),
    );
    expect(triple(error)).toEqual(['RULE_VIOLATION', 409, TOO_FAR]);
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
    await addLocationClosure(owner, addInput(b.locationId, '2027-11-30', '2027-12-01'), ctx());
    expect(await closuresOf(b.locationId)).toEqual([['[2027-11-30,2027-12-02)', null]]);
  });

  it('NFR-003 (2) at 23:30 UTC 09/12/2026 (today 10/12 in Vietnam): end 10/12/2027 accepted, 11/12/2027 refused naming 10/12/2027', async () => {
    const b = await newLocation();
    const now = new Date('2026-12-09T23:30:00Z');
    const error = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2027-12-11', '2027-12-11'), ctx(now)),
    );
    expect(triple(error)).toEqual([
      'RULE_VIOLATION',
      409,
      'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 10/12/2027). Hãy chọn lại ngày',
    ]);
    await addLocationClosure(owner, addInput(b.locationId, '2027-12-10', '2027-12-10'), ctx(now));
    expect(await closuresOf(b.locationId)).toEqual([['[2027-12-10,2027-12-11)', null]]);
  });

  it('update to a date too far is refused, the original range kept', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-07', '2026-12-09', 'Sửa điện');
    const before = await locationSnapshot(other, b.locationId);
    const error = await rejected(
      updateLocationClosure(owner, updateInput(id, '2026-12-07', '2027-12-02', 'Sửa điện'), ctx()),
    );
    expect(triple(error)).toEqual(['RULE_VIOLATION', 409, TOO_FAR]);
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
    // Day 365 is accepted on update too.
    await updateLocationClosure(owner, updateInput(id, '2026-12-07', '2027-12-01'), ctx());
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-07,2027-12-02)', null]]);
  });

  it('order: past start before the upper bound; the upper bound before the no-op and the overlap check', async () => {
    const b = await newLocation();
    // Stored by SQL beyond the bound: saving it again unchanged is refused, not a no-op (step 7).
    const far = await insertClosure(b.locationId, '2027-12-05', '2027-12-06');
    const before = await locationSnapshot(other, b.locationId);
    const noOp = await rejected(
      updateLocationClosure(owner, updateInput(far, '2027-12-05', '2027-12-06'), ctx()),
    );
    expect(triple(noOp)).toEqual(['RULE_VIOLATION', 409, TOO_FAR]);
    // Overlapping the far closure and too far → tooFar (before step 8), not the overlap message.
    const overlap = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2027-11-30', '2027-12-05'), ctx()),
    );
    expect(overlap.message).toBe(TOO_FAR);
    // Starting in the past and ending too far → the past-date message comes first.
    const both = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2026-11-30', '2027-12-05'), ctx()),
    );
    expect(both.message).toBe(CLOSURE_MESSAGES.pastStart('2026-11-30', '2026-12-01'));
    // A wrong version on a range too far → VERSION_CONFLICT (version first).
    const stale = await rejected(
      addLocationClosure(owner, addInput(b.locationId, '2028-01-01', '2028-01-01', null, 9), ctx()),
    );
    expect(stale.code).toBe('VERSION_CONFLICT');
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
  });

  it('deleteLocationClosure has no upper bound (a deletion creates no row)', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '9999-12-30', '9999-12-30');
    expect(await deleteLocationClosure(owner, deleteInput(id), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await closuresOf(b.locationId)).toEqual([]);
  });
});

describe('G-9, GA-2 reason', () => {
  it('GA-2 reason 200 chars accepted, 201 rejected', async () => {
    const b = await newLocation();
    const before = await locationSnapshot(other, b.locationId);
    // Vietnamese letters: 200 code points (characters), more UTF-16 units in NFD.
    const r200 = 'ữ'.repeat(200);
    const error = await rejected(
      addLocationClosure(
        owner,
        addInput(b.locationId, '2026-12-07', '2026-12-07', `${r200}a`),
        ctx(),
      ),
    );
    expect(triple(error)).toEqual(['VALIDATION_ERROR', 422, CLOSURE_INPUT_MESSAGES.reasonTooLong]);
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
    await addLocationClosure(
      owner,
      addInput(b.locationId, '2026-12-07', '2026-12-07', r200.normalize('NFD')),
      ctx(),
    );
    expect(await closuresOf(b.locationId)).toEqual([['[2026-12-07,2026-12-08)', r200]]);
  });

  it('G-9 reason optional, trimmed, empty → NULL', async () => {
    const b = await newLocation();
    await addLocationClosure(owner, addInput(b.locationId, '2026-12-07', '2026-12-07'), ctx());
    await addLocationClosure(
      owner,
      addInput(b.locationId, '2026-12-08', '2026-12-08', '  Sửa điện ', 2),
      ctx(),
    );
    await addLocationClosure(
      owner,
      addInput(b.locationId, '2026-12-09', '2026-12-09', '   ', 3),
      ctx(),
    );
    await addLocationClosure(
      owner,
      addInput(b.locationId, '2026-12-10', '2026-12-10', null, 4),
      ctx(),
    );
    expect(await closuresOf(b.locationId)).toEqual([
      ['[2026-12-07,2026-12-08)', null],
      ['[2026-12-08,2026-12-09)', 'Sửa điện'],
      ['[2026-12-09,2026-12-10)', null],
      ['[2026-12-10,2026-12-11)', null],
    ]);
    // Update: "" clears the reason.
    const [row] = await other.sql<{ id: string }[]>`
      SELECT id FROM location_closure
      WHERE location_id = ${b.locationId} AND reason IS NOT NULL`;
    await updateLocationClosure(
      owner,
      updateInput(row!.id, '2026-12-08', '2026-12-08', '', 5),
      ctx(),
    );
    expect((await closuresOf(b.locationId)).every(([, reason]) => reason === null)).toBe(true);
  });
});

describe('FR-016 (1) permissions', () => {
  it('FR-016 (1) manager of B1 cannot add/update/delete closure of B2, B2 unchanged', async () => {
    const b1 = await newLocation();
    const b2 = await newLocation();
    const id = await insertClosure(b2.locationId, '2026-12-07', '2026-12-09');
    const before = await locationSnapshot(other, b2.locationId);
    const manager = managerOf(b1.locationId);
    // Thunks: each call starts only when its turn comes (backlog B-14).
    for (const call of [
      () => addLocationClosure(manager, addInput(b2.locationId, '2026-12-20', '2026-12-20'), ctx()),
      // 403 before 409: a wrong version does not change the answer.
      () =>
        addLocationClosure(
          manager,
          addInput(b2.locationId, '2026-12-20', '2026-12-20', null, 9),
          ctx(),
        ),
      () => updateLocationClosure(manager, updateInput(id, '2026-12-20', '2026-12-20'), ctx()),
      () => deleteLocationClosure(manager, deleteInput(id), ctx()),
    ]) {
      expect(triple(await rejected(call()))).toEqual(['FORBIDDEN', 403, FORBIDDEN_MESSAGE]);
    }
    expect(await locationSnapshot(other, b2.locationId)).toEqual(before);
    // Own location: allowed.
    const own = managerOf(b2.locationId);
    await addLocationClosure(own, addInput(b2.locationId, '2026-12-20', '2026-12-20'), ctx());
    await deleteLocationClosure(own, deleteInput(id, 2), ctx());
    expect(await closuresOf(b2.locationId)).toEqual([['[2026-12-20,2026-12-21)', null]]);
  });
});

describe('NFR-002 / R7-3 malformed input → 422, nothing written', () => {
  it('addLocationClosure: dates, reason and unknown keys', async () => {
    const b = await newLocation();
    const before = await locationSnapshot(other, b.locationId);
    const ok = addInput(b.locationId, '2026-12-07', '2026-12-08');
    const cases: [string, unknown, string][] = [
      [
        'missing from',
        { locationId: b.locationId, to: '2026-12-08', expectedVersion: 1 },
        DAY_RANGE_INPUT_MESSAGES.fromRequired,
      ],
      [
        'missing to',
        { locationId: b.locationId, from: '2026-12-08', expectedVersion: 1 },
        DAY_RANGE_INPUT_MESSAGES.toRequired,
      ],
      [
        'from not a calendar day',
        { ...ok, from: '2026-02-30' },
        DAY_RANGE_INPUT_MESSAGES.fromInvalid,
      ],
      ['to dd/mm/yyyy', { ...ok, to: '08/12/2026' }, DAY_RANGE_INPUT_MESSAGES.toInvalid],
      ['from as a number', { ...ok, from: 20261207 }, DAY_RANGE_INPUT_MESSAGES.fromInvalid],
      ['to too long', { ...ok, to: '2'.repeat(65) }, DAY_RANGE_INPUT_MESSAGES.toInvalid],
      ['reason as a number', { ...ok, reason: 5 }, CLOSURE_INPUT_MESSAGES.reasonInvalid],
      [
        'reason with a tab inside',
        { ...ok, reason: 'Sửa\tđiện' },
        CLOSURE_INPUT_MESSAGES.reasonInvalidCharacter,
      ],
      [
        'reason with a line break inside',
        { ...ok, reason: 'Sửa\nđiện' },
        CLOSURE_INPUT_MESSAGES.reasonInvalidCharacter,
      ],
      [
        'reason raw length over 800',
        { ...ok, reason: 'a'.repeat(801) },
        CLOSURE_INPUT_MESSAGES.reasonTooLong,
      ],
      ['unknown key days', { ...ok, days: '[2026-12-07,2026-12-09)' }, INPUT_MESSAGES.unknownField],
      ['unknown key closureId', { ...ok, closureId: b.locationId }, INPUT_MESSAGES.unknownField],
    ];
    for (const [label, input, message] of cases) {
      const error = await rejected(addLocationClosure(owner, input as never, ctx()));
      expect(triple(error), label).toEqual(['VALIDATION_ERROR', 422, message]);
    }
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
  });

  it('updateLocationClosure and deleteLocationClosure: ids, reason key and unknown keys', async () => {
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-07', '2026-12-09', 'Sửa điện');
    const before = await locationSnapshot(other, b.locationId);
    const update: [string, unknown, string][] = [
      [
        'missing reason key (R7-3 (a))',
        { closureId: id, from: '2026-12-07', to: '2026-12-08', expectedVersion: 1 },
        CLOSURE_INPUT_MESSAGES.reasonRequired,
      ],
      [
        'missing closureId',
        { from: '2026-12-07', to: '2026-12-08', reason: null, expectedVersion: 1 },
        CLOSURE_INPUT_MESSAGES.idRequired,
      ],
      [
        'closureId as a number',
        { ...updateInput(id, '2026-12-07', '2026-12-08'), closureId: 7 },
        CLOSURE_INPUT_MESSAGES.idInvalid,
      ],
      [
        'unknown key locationId',
        { ...updateInput(id, '2026-12-07', '2026-12-08'), locationId: b.locationId },
        INPUT_MESSAGES.unknownField,
      ],
    ];
    for (const [label, input, message] of update) {
      const error = await rejected(updateLocationClosure(owner, input as never, ctx()));
      expect(triple(error), label).toEqual(['VALIDATION_ERROR', 422, message]);
    }
    const del: [string, unknown, string][] = [
      ['missing closureId', { expectedVersion: 1 }, CLOSURE_INPUT_MESSAGES.idRequired],
      ['unknown key from', { ...deleteInput(id), from: '2026-12-07' }, INPUT_MESSAGES.unknownField],
    ];
    for (const [label, input, message] of del) {
      const error = await rejected(deleteLocationClosure(owner, input as never, ctx()));
      expect(triple(error), label).toEqual(['VALIDATION_ERROR', 422, message]);
    }
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
  });
});

describe('C4 the two 23503 branches of deleteLocationClosure', () => {
  // A table referencing location_closure with RESTRICT, created only in this test database.
  async function withReference<T>(
    fn: (f: { locationId: string; closureId: string }) => Promise<T>,
  ): Promise<T> {
    await other.sql`
      CREATE TABLE test_ref_location_closure (
        id serial PRIMARY KEY,
        location_closure_id uuid NOT NULL REFERENCES location_closure (id) ON DELETE RESTRICT)`;
    try {
      const b = await newLocation();
      const closureId = await insertClosure(b.locationId, '2026-12-07', '2026-12-09');
      await other.sql`
        INSERT INTO test_ref_location_closure (location_closure_id) VALUES (${closureId})`;
      return await fn({ locationId: b.locationId, closureId });
    } finally {
      await other.sql`DROP TABLE test_ref_location_closure`;
    }
  }

  it('C4 delete branch: blocked by a test-only reference table → RULE_VIOLATION "chỉ có thể ngừng hoạt động", unchanged', async () => {
    await withReference(async (f) => {
      const before = await locationSnapshot(other, f.locationId);
      const error = await rejected(deleteLocationClosure(owner, deleteInput(f.closureId), ctx()));
      expect(triple(error)).toEqual(['RULE_VIOLATION', 409, DB_MESSAGES.deactivateOnly]);
      expect(await locationSnapshot(other, f.locationId)).toEqual(before);
    });
  });

  it('C4 non-delete branch: the same 23503 outside { operation: "delete" } → NOT_FOUND', async () => {
    await withReference(async (f) => {
      // Same DELETE statement as deleteLocationClosure step 9, run through runWriteTx without the option.
      const error = await rejected(
        runWriteTx(ctx(), 'probeDeleteWithoutOption', async (tx) => {
          await tx.sql`DELETE FROM location_closure WHERE id = ${f.closureId}`;
        }),
      );
      expect([error.code, error.message]).toEqual(['NOT_FOUND', NOT_FOUND_MESSAGE]);
      const viaOp = await rejected(deleteLocationClosure(owner, deleteInput(f.closureId), ctx()));
      expect(viaOp.code).toBe('RULE_VIOLATION');
      expect(await closuresOf(f.locationId)).toEqual([['[2026-12-07,2026-12-10)', null]]);
    });
  });

  it('deleteLocationClosure sends exactly two write statements: the DELETE and the version bump', async () => {
    const spy = querySpy(db());
    const b = await newLocation();
    const id = await insertClosure(b.locationId, '2026-12-07', '2026-12-09');
    spy.clear();
    expect(
      await deleteLocationClosure(owner, deleteInput(id), { db: spy.client, now: DEFAULT_NOW }),
    ).toEqual({ ok: true, newVersion: 2 });
    const writes = spy.statements.filter((q) => !/^\s*(begin|commit|select|set)\b/i.test(q));
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatch(/^\s*DELETE FROM location_closure\b/);
    expect(writes[1]).toMatch(/^\s*UPDATE "location" SET "schedule_version"/);
  });
});
