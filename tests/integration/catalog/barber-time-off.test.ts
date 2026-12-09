// T028: addBarberTimeOff, updateBarberTimeOff and deleteBarberTimeOff through the service layer on
// real Postgres (FR-011 (3)(4), D7, G-8, G-9, GA-6, GT-2, NFR-003 (2), B-27, TĐ-4, VC-13 (b),
// FR-016 (1), NFR-002, C2, C3, C4). VC-3 / VC-4 / VC-13 / FR-016 / RP-2 / VC-14 also run on their
// rows of cases.ts. The effect of a time off on availability is T030.
// The rules are those of the location closures (T027, same helpers and messages); these tests
// check them on the barber unit: barber.schedule_version, the ranges of one barber only, no reason.
// "Today" comes from ctx.now (NFR-003): the default puts today on 01/12/2026 in Vietnam, so the
// last day a time off may reach is 01/12/2027 (today + 365 days, B-27).
//
// The migrator client `other` (one connection) sets lock_timeout 5s first (B-38): a statement of
// the test that waits on a lock fails instead of hanging the run.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { CLOSURE_MESSAGES } from '../../../src/server/catalog/closures';
import {
  addBarberTimeOff,
  deleteBarberTimeOff,
  updateBarberTimeOff,
} from '../../../src/server/catalog/index';
import { BARBER_MESSAGES } from '../../../src/server/catalog/schemas/barber';
import {
  CLOSURE_INPUT_MESSAGES,
  DAY_RANGE_INPUT_MESSAGES,
} from '../../../src/server/catalog/schemas/closure';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { runWriteTx } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy } from '../helpers/query-spy';
import { barberSnapshot, insertBarberFixture, TEST_OWNER, uniqueName } from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(async () => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
  await other.sql`SET lock_timeout = '5s'`;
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

/** An active barber (versions 1) in a new location, with no time off. */
const newBarber = () => insertBarberFixture(other);

/** A second barber in the location of `locationId`. */
async function barberIn(locationId: string): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name)
    VALUES (${locationId}, ${uniqueName('Thợ')}) RETURNING id`;
  return row!.id;
}

/** Inserts a time off [first, last] by SQL (bypasses every rule: past or far ranges). */
async function insertTimeOff(barberId: string, first: string, last: string): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO barber_time_off (barber_id, days)
    VALUES (${barberId}, daterange(${first}::date, ${last}::date, '[]'))
    RETURNING id`;
  return row!.id;
}

/** Time off of a barber, as stored ('[first,last+1)'), in date order. */
async function timeOffOf(barberId: string): Promise<string[]> {
  const rows = await other.sql<{ days: string }[]>`
    SELECT days::text AS days FROM barber_time_off WHERE barber_id = ${barberId} ORDER BY days`;
  return rows.map((r) => r.days);
}

/** Ids of the time off rows of a barber, in date order. */
async function timeOffIdsOf(barberId: string): Promise<string[]> {
  const rows = await other.sql<{ id: string }[]>`
    SELECT id FROM barber_time_off WHERE barber_id = ${barberId} ORDER BY days`;
  return rows.map((r) => r.id);
}

/** [version, services_version, schedule_version] of a barber. */
async function versionsOf(barberId: string) {
  const [row] = await other.sql<
    { version: number; services_version: number; schedule_version: number }[]
  >`SELECT version, services_version, schedule_version FROM barber WHERE id = ${barberId}`;
  return row ? [row.version, row.services_version, row.schedule_version] : undefined;
}

async function locationVersionsOf(locationId: string) {
  const [row] = await other.sql<{ version: number; schedule_version: number }[]>`
    SELECT version, schedule_version FROM location WHERE id = ${locationId}`;
  return row ? [row.version, row.schedule_version] : undefined;
}

const addInput = (barberId: string, from: string, to: string, expectedVersion = 1) => ({
  barberId,
  from,
  to,
  expectedVersion,
});
const updateInput = (timeOffId: string, from: string, to: string, expectedVersion = 1) => ({
  timeOffId,
  from,
  to,
  expectedVersion,
});
const deleteInput = (timeOffId: string, expectedVersion = 1) => ({ timeOffId, expectedVersion });

function managerOf(locationId: string): Actor {
  return {
    userId: '00000000-0000-4000-8000-00000000a028',
    displayName: 'Quản lý (test)',
    role: 'manager',
    locationId,
  };
}

describe('FR-011 (3) add and delete', () => {
  it('FR-011 (3) time off 08/12-09/12/2026 stored for T only', async () => {
    const t = await newBarber();
    const t2 = await barberIn(t.locationId);
    const result = await addBarberTimeOff(
      owner,
      addInput(t.barberId, '2026-12-08', '2026-12-09'),
      ctx(),
    );
    expect(result).toEqual({ ok: true, id: expect.any(String), newVersion: 2 });
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-08,2026-12-10)']);
    expect(await timeOffIdsOf(t.barberId)).toEqual([result.id]);
    // barber.schedule_version only; the other barber of the location and the location untouched.
    expect(await versionsOf(t.barberId)).toEqual([1, 1, 2]);
    expect(await timeOffOf(t2)).toEqual([]);
    expect(await versionsOf(t2)).toEqual([1, 1, 1]);
    expect(await locationVersionsOf(t.locationId)).toEqual([1, 1]);
    const [closures] = await other.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM location_closure WHERE location_id = ${t.locationId}`;
    expect(closures!.n).toBe(0);
  });

  it('FR-011 (3) delete a future time off removes it; deleting again → 404', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
    await insertTimeOff(t.barberId, '2026-12-20', '2026-12-20');
    expect(await deleteBarberTimeOff(owner, deleteInput(id), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-20,2026-12-21)']);
    const gone = await rejected(deleteBarberTimeOff(owner, deleteInput(id, 2), ctx()));
    expect(triple(gone)).toEqual(['NOT_FOUND', 404, NOT_FOUND_MESSAGE]);
    const update = await rejected(
      updateBarberTimeOff(owner, updateInput(id, '2026-12-07', '2026-12-09', 2), ctx()),
    );
    expect(triple(update)).toEqual(['NOT_FOUND', 404, NOT_FOUND_MESSAGE]);
    expect(await versionsOf(t.barberId)).toEqual([1, 1, 2]);
  });

  it('a time off deleted after the lookup (another tab, hook afterResolveBeforeLock), then update or delete with the old version → 404 NOT_FOUND, not 409', async () => {
    // The version row is the barber's, known only from the time off row, so the row is read
    // under the location lock before step 6: once it is gone, even a stale version gets 404
    // (a location closure in the same case gets 409: lockVersionRow comes first there).
    const t = await newBarber();
    const calls = [
      (id: string, tag: string) =>
        deleteBarberTimeOff(owner, deleteInput(id, 1), { ...ctx(), callTag: tag }),
      (id: string, tag: string) =>
        updateBarberTimeOff(owner, updateInput(id, '2026-12-07', '2026-12-10', 1), {
          ...ctx(),
          callTag: tag,
        }),
    ];
    for (const [i, call] of calls.entries()) {
      const id = await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
      await other.sql`UPDATE barber SET schedule_version = 1 WHERE id = ${t.barberId}`;
      const tag = `deleted-midway-${i}`;
      // What a committed deleteBarberTimeOff of another tab leaves: no row, version bumped.
      testHooks.register(
        'afterResolveBeforeLock',
        async () => {
          await other.sql`DELETE FROM barber_time_off WHERE id = ${id}`;
          await other.sql`UPDATE barber SET schedule_version = 2 WHERE id = ${t.barberId}`;
        },
        { callTag: tag },
      );
      const error = await rejected(call(id, tag));
      expect(triple(error)).toEqual(['NOT_FOUND', 404, NOT_FOUND_MESSAGE]);
      expect(await timeOffOf(t.barberId)).toEqual([]);
      expect(await versionsOf(t.barberId)).toEqual([1, 1, 2]);
    }
  });

  it('single-day range (from = to) accepted; from > to rejected (422), nothing written', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-20', '2026-12-21');
    const before = await barberSnapshot(other, t.barberId);
    for (const call of [
      () => addBarberTimeOff(owner, addInput(t.barberId, '2026-12-09', '2026-12-08'), ctx()),
      () => updateBarberTimeOff(owner, updateInput(id, '2026-12-22', '2026-12-21'), ctx()),
    ]) {
      expect(triple(await rejected(call()))).toEqual([
        'VALIDATION_ERROR',
        422,
        DAY_RANGE_INPUT_MESSAGES.fromAfterTo,
      ]);
    }
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    await addBarberTimeOff(owner, addInput(t.barberId, '2026-12-08', '2026-12-08'), ctx());
    expect(await timeOffOf(t.barberId)).toEqual([
      '[2026-12-08,2026-12-09)',
      '[2026-12-20,2026-12-22)',
    ]);
  });

  it('G-8 long range (90 days) accepted; an inactive barber can get time off', async () => {
    const t = await newBarber();
    await other.sql`UPDATE barber SET active = false WHERE id = ${t.barberId}`;
    // 01/12/2026 .. 28/02/2027 is 90 days.
    await addBarberTimeOff(owner, addInput(t.barberId, '2026-12-01', '2027-02-28'), ctx());
    const [row] = await other.sql<{ n: number }[]>`
      SELECT upper(days) - lower(days) AS n FROM barber_time_off WHERE barber_id = ${t.barberId}`;
    expect(row!.n).toBe(90);
  });
});

describe('GA-6 overlap, ongoing and ended ranges', () => {
  it('GA-6 overlap rejected with the message naming the existing ranges; other barbers and closures do not count', async () => {
    const t = await newBarber();
    const t2 = await barberIn(t.locationId);
    await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
    await insertTimeOff(t.barberId, '2026-12-12', '2026-12-12');
    const before = await barberSnapshot(other, t.barberId);
    const one = await rejected(
      addBarberTimeOff(owner, addInput(t.barberId, '2026-12-09', '2026-12-10'), ctx()),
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
      addBarberTimeOff(owner, addInput(t.barberId, '2026-12-01', '2026-12-31'), ctx()),
    );
    expect(both.message).toBe(
      CLOSURE_MESSAGES.overlap([
        { first: '2026-12-07', last: '2026-12-09' },
        { first: '2026-12-12', last: '2026-12-12' },
      ]),
    );
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    // The same days for another barber of the location, or as a closure of the location: no overlap.
    await other.sql`
      INSERT INTO location_closure (location_id, days)
      VALUES (${t.locationId}, '[2026-12-10,2026-12-11]')`;
    await addBarberTimeOff(owner, addInput(t2, '2026-12-07', '2026-12-09'), ctx());
    // Adjacent ranges do not overlap.
    await addBarberTimeOff(owner, addInput(t.barberId, '2026-12-10', '2026-12-11'), ctx());
    expect(await timeOffOf(t.barberId)).toEqual([
      '[2026-12-07,2026-12-10)',
      '[2026-12-10,2026-12-12)',
      '[2026-12-12,2026-12-13)',
    ]);
    expect(await timeOffOf(t2)).toEqual(['[2026-12-07,2026-12-10)']);
  });

  it('GA-6 update overlapping another time off rejected; overlapping only itself accepted', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
    await insertTimeOff(t.barberId, '2026-12-14', '2026-12-15');
    const before = await barberSnapshot(other, t.barberId);
    const error = await rejected(
      updateBarberTimeOff(owner, updateInput(id, '2026-12-08', '2026-12-14'), ctx()),
    );
    expect(error.message).toBe(
      CLOSURE_MESSAGES.overlap([{ first: '2026-12-14', last: '2026-12-15' }]),
    );
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    expect(
      await updateBarberTimeOff(owner, updateInput(id, '2026-12-08', '2026-12-10'), ctx()),
    ).toEqual({ ok: true, id: expect.any(String), newVersion: 2 });
    expect(await timeOffOf(t.barberId)).toEqual([
      '[2026-12-08,2026-12-11)',
      '[2026-12-14,2026-12-16)',
    ]);
  });

  it('GA-6 deleting an ongoing range keeps the past part, removes from today', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-08', '2026-12-12');
    expect(await deleteBarberTimeOff(owner, deleteInput(id), ctx(DEC_10))).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-08,2026-12-10)']);
    expect(await timeOffIdsOf(t.barberId)).toEqual([id]);
  });

  it('GA-6 deleting a range starting today removes it all; a range ending today is ongoing (boundaries)', async () => {
    const t = await newBarber();
    const startsToday = await insertTimeOff(t.barberId, '2026-12-10', '2026-12-12');
    const endsToday = await insertTimeOff(t.barberId, '2026-12-05', '2026-12-08');
    await deleteBarberTimeOff(owner, deleteInput(startsToday), ctx(DEC_10));
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-05,2026-12-09)']);
    // ctx.now 08/12: 05-07/12 are past, 08/12 is today.
    await deleteBarberTimeOff(
      owner,
      deleteInput(endsToday, 2),
      ctx(new Date('2026-12-08T03:00:00Z')),
    );
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-05,2026-12-08)']);
  });

  it('GA-6 ended range cannot be deleted or updated, nothing written', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-05', '2026-12-09');
    const before = await barberSnapshot(other, t.barberId);
    const ended = CLOSURE_MESSAGES.ended({ first: '2026-12-05', last: '2026-12-09' }, '2026-12-10');
    for (const call of [
      () => deleteBarberTimeOff(owner, deleteInput(id), ctx(DEC_10)),
      () => updateBarberTimeOff(owner, updateInput(id, '2026-12-10', '2026-12-11'), ctx(DEC_10)),
      // The stored start sent back with a last day from today on: still ended (not extended).
      () => updateBarberTimeOff(owner, updateInput(id, '2026-12-05', '2026-12-12'), ctx(DEC_10)),
    ]) {
      expect(triple(await rejected(call()))).toEqual(['RULE_VIOLATION', 409, ended]);
    }
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
  });
});

describe('update (TĐ-4, option B: in place when the start is kept, else delete + add)', () => {
  /** Time off 08/12-12/12/2026, ongoing on 10/12 (ctx(DEC_10)). */
  async function ongoing() {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-08', '2026-12-12');
    return { ...t, id };
  }

  it('VC-13 (b) an ongoing range sent back unchanged → ok, no-op, same id, version and DB unchanged', async () => {
    const f = await ongoing();
    const before = await barberSnapshot(other, f.barberId);
    expect(
      await updateBarberTimeOff(owner, updateInput(f.id, '2026-12-08', '2026-12-12'), ctx(DEC_10)),
    ).toEqual({ ok: true, id: f.id, newVersion: 1 });
    // A range not started yet, sent back unchanged: no-op too.
    expect(
      await updateBarberTimeOff(owner, updateInput(f.id, '2026-12-08', '2026-12-12'), ctx()),
    ).toEqual({ ok: true, id: f.id, newVersion: 1 });
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('update keeping the stored start updates in place (same id, one row): ongoing, last day later or today', async () => {
    const f = await ongoing();
    expect(
      await updateBarberTimeOff(owner, updateInput(f.id, '2026-12-08', '2026-12-20'), ctx(DEC_10)),
    ).toEqual({ ok: true, id: f.id, newVersion: 2 });
    expect(await timeOffOf(f.barberId)).toEqual(['[2026-12-08,2026-12-21)']);
    // Shortened to end today: the past days stay, still one row with the same id.
    expect(
      await updateBarberTimeOff(
        owner,
        updateInput(f.id, '2026-12-08', '2026-12-10', 2),
        ctx(DEC_10),
      ),
    ).toEqual({ ok: true, id: f.id, newVersion: 3 });
    expect(await timeOffOf(f.barberId)).toEqual(['[2026-12-08,2026-12-11)']);
    expect(await timeOffIdsOf(f.barberId)).toEqual([f.id]);
  });

  it('boundary: a range starting today, start kept, last day changed → in place, same id', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-10', '2026-12-12');
    expect(
      await updateBarberTimeOff(owner, updateInput(id, '2026-12-10', '2026-12-15'), ctx(DEC_10)),
    ).toEqual({ ok: true, id, newVersion: 2 });
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-10,2026-12-16)']);
    expect(await timeOffIdsOf(t.barberId)).toEqual([id]);
  });

  it('a past start other than the stored one → pastStart, unchanged', async () => {
    const f = await ongoing();
    const before = await barberSnapshot(other, f.barberId);
    for (const from of ['2026-12-07', '2026-12-09']) {
      const error = await rejected(
        updateBarberTimeOff(owner, updateInput(f.id, from, '2026-12-12'), ctx(DEC_10)),
      );
      expect(triple(error)).toEqual([
        'RULE_VIOLATION',
        409,
        CLOSURE_MESSAGES.pastStart(from, '2026-12-10'),
      ]);
    }
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('stored past start kept with a last day before today → endBeforeToday, unchanged', async () => {
    const f = await ongoing();
    const before = await barberSnapshot(other, f.barberId);
    for (const to of ['2026-12-09', '2026-12-08']) {
      const error = await rejected(
        updateBarberTimeOff(owner, updateInput(f.id, '2026-12-08', to), ctx(DEC_10)),
      );
      expect(triple(error)).toEqual([
        'RULE_VIOLATION',
        409,
        CLOSURE_MESSAGES.endBeforeToday('2026-12-10'),
      ]);
    }
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('order: stored start kept with a last day too far → tooFar; overlap with another time off → overlap message', async () => {
    const f = await ongoing();
    await insertTimeOff(f.barberId, '2026-12-14', '2026-12-15');
    const before = await barberSnapshot(other, f.barberId);
    const far = await rejected(
      updateBarberTimeOff(owner, updateInput(f.id, '2026-12-08', '2027-12-11'), ctx(DEC_10)),
    );
    expect(far.message).toBe(
      'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 10/12/2027). Hãy chọn lại ngày',
    );
    const overlap = await rejected(
      updateBarberTimeOff(owner, updateInput(f.id, '2026-12-08', '2026-12-14'), ctx(DEC_10)),
    );
    expect(overlap.message).toBe(
      CLOSURE_MESSAGES.overlap([{ first: '2026-12-14', last: '2026-12-15' }]),
    );
    expect(await barberSnapshot(other, f.barberId)).toEqual(before);
  });

  it('update changing the start = delete + add: new id; a range not started is replaced, an ongoing one keeps its past part', async () => {
    const t = await newBarber();
    const future = await insertTimeOff(t.barberId, '2026-12-20', '2026-12-21');
    const ongoingId = await insertTimeOff(t.barberId, '2026-12-08', '2026-12-12');
    const moved = await updateBarberTimeOff(
      owner,
      updateInput(future, '2026-12-24', '2026-12-26'),
      ctx(DEC_10),
    );
    expect(moved).toEqual({ ok: true, id: expect.any(String), newVersion: 2 });
    expect(moved.id).not.toBe(future);
    const extended = await updateBarberTimeOff(
      owner,
      updateInput(ongoingId, '2026-12-10', '2026-12-15', 2),
      ctx(DEC_10),
    );
    expect(extended).toEqual({ ok: true, id: expect.any(String), newVersion: 3 });
    expect(extended.id).not.toBe(ongoingId);
    // ctx.now = 10/12: the days 08-09/12 of the ongoing range stay in its row.
    expect(await timeOffOf(t.barberId)).toEqual([
      '[2026-12-08,2026-12-10)',
      '[2026-12-10,2026-12-16)',
      '[2026-12-24,2026-12-27)',
    ]);
    expect(await timeOffIdsOf(t.barberId)).toEqual([ongoingId, extended.id, moved.id]);
  });

  it('update changing the start in one transaction: failure between delete and insert leaves the original', async () => {
    const t = await newBarber();
    const future = await insertTimeOff(t.barberId, '2026-12-20', '2026-12-21');
    const ongoingId = await insertTimeOff(t.barberId, '2026-12-08', '2026-12-12');
    const before = await barberSnapshot(other, t.barberId);
    let reached = 0;
    testHooks.register(
      'betweenDeleteAndInsert',
      () => {
        reached += 1;
        throw new Error('test: fail between the delete and the insert');
      },
      { op: 'updateBarberTimeOff' },
    );
    for (const id of [future, ongoingId]) {
      const error = await rejected(
        updateBarberTimeOff(owner, updateInput(id, '2026-12-24', '2026-12-26'), ctx(DEC_10)),
      );
      expect(error.code).toBe('INTERNAL_ERROR');
    }
    expect(reached).toBe(2);
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
  });

  it('update in place (start kept) in one transaction: failure at the version bump leaves the row and the version', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-08', '2026-12-12');
    // A test-only trigger fails the UPDATE of the barber row (bumpVersion, after the in-place
    // UPDATE of the time off) when schedule_version is 4242; no test hook needed.
    await other.sql`UPDATE barber SET schedule_version = 4242 WHERE id = ${t.barberId}`;
    await other.sql`
      CREATE FUNCTION test_fail_t028() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test: fail at the version bump'; END $$`;
    await other.sql`
      CREATE TRIGGER test_fail_t028 BEFORE UPDATE ON barber FOR EACH ROW
      WHEN (OLD.schedule_version = 4242) EXECUTE FUNCTION test_fail_t028()`;
    try {
      const before = await barberSnapshot(other, t.barberId);
      const spy = querySpy(db());
      const error = await rejected(
        updateBarberTimeOff(owner, updateInput(id, '2026-12-08', '2026-12-20', 4242), {
          db: spy.client,
          now: DEC_10,
        }),
      );
      expect(error.code).toBe('INTERNAL_ERROR');
      // The in-place UPDATE of the time off did run before the failing bump.
      const writes = spy.statements.filter((q) => /^\s*UPDATE\b/i.test(q));
      expect(writes[0]).toMatch(/^\s*UPDATE barber_time_off\b/);
      expect(writes[1]).toMatch(/^\s*UPDATE "barber" SET "schedule_version"/);
      // On the one connection of the spy (max 1), that UPDATE ran inside the write transaction:
      // after its BEGIN and before the ROLLBACK that undid it.
      const at = (re: RegExp) => spy.statements.findIndex((q) => re.test(q));
      const inPlace = at(/^\s*UPDATE barber_time_off\b/);
      expect(at(/^begin\b/i)).toBeGreaterThanOrEqual(0);
      expect(at(/^begin\b/i)).toBeLessThan(inPlace);
      expect(spy.statements.slice(inPlace)).toContain('rollback');
      expect(spy.statements.slice(inPlace).some((q) => /^commit\b/i.test(q))).toBe(false);
      expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    } finally {
      await other.sql`DROP TRIGGER test_fail_t028 ON barber`;
      await other.sql`DROP FUNCTION test_fail_t028()`;
    }
  });
});

describe('FR-011 (4) / NFR-003 (2): from today on, today computed by the database', () => {
  it('FR-011 (4) add, update and delete for a past date rejected (today = 10/12/2026)', async () => {
    const t = await newBarber();
    const future = await insertTimeOff(t.barberId, '2026-12-20', '2026-12-21');
    const past = await insertTimeOff(t.barberId, '2026-12-09', '2026-12-09');
    const before = await barberSnapshot(other, t.barberId);
    const pastStart = CLOSURE_MESSAGES.pastStart('2026-12-09', '2026-12-10');
    for (const call of [
      () => addBarberTimeOff(owner, addInput(t.barberId, '2026-12-09', '2026-12-09'), ctx(DEC_10)),
      // A range starting in the past is refused even if it reaches today.
      () => addBarberTimeOff(owner, addInput(t.barberId, '2026-12-09', '2026-12-11'), ctx(DEC_10)),
      () =>
        updateBarberTimeOff(owner, updateInput(future, '2026-12-09', '2026-12-21'), ctx(DEC_10)),
    ]) {
      expect(triple(await rejected(call()))).toEqual(['RULE_VIOLATION', 409, pastStart]);
    }
    const onDelete = await rejected(deleteBarberTimeOff(owner, deleteInput(past), ctx(DEC_10)));
    expect(triple(onDelete)).toEqual([
      'RULE_VIOLATION',
      409,
      CLOSURE_MESSAGES.ended({ first: '2026-12-09', last: '2026-12-09' }, '2026-12-10'),
    ]);
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
  });

  it('FR-011 (4) boundary: time off starting today accepted', async () => {
    const t = await newBarber();
    await addBarberTimeOff(owner, addInput(t.barberId, '2026-12-10', '2026-12-10'), ctx(DEC_10));
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-10,2026-12-11)']);
  });

  it('NFR-003 (2) at 2026-12-09T23:30Z (ctx.now) a time off for 09/12 is rejected and for 10/12 accepted', async () => {
    const t = await newBarber();
    const now = new Date('2026-12-09T23:30:00Z');
    const error = await rejected(
      addBarberTimeOff(owner, addInput(t.barberId, '2026-12-09', '2026-12-09'), ctx(now)),
    );
    expect(triple(error)).toEqual([
      'RULE_VIOLATION',
      409,
      CLOSURE_MESSAGES.pastStart('2026-12-09', '2026-12-10'),
    ]);
    await addBarberTimeOff(owner, addInput(t.barberId, '2026-12-10', '2026-12-10'), ctx(now));
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-10,2026-12-11)']);
  });

  it('order: a wrong expectedVersion on a past or ended range → VERSION_CONFLICT (version first)', async () => {
    const t = await newBarber();
    const ended = await insertTimeOff(t.barberId, '2026-12-05', '2026-12-06');
    for (const call of [
      () =>
        addBarberTimeOff(owner, addInput(t.barberId, '2026-12-09', '2026-12-09', 7), ctx(DEC_10)),
      () =>
        updateBarberTimeOff(owner, updateInput(ended, '2026-12-12', '2026-12-12', 7), ctx(DEC_10)),
      () => deleteBarberTimeOff(owner, deleteInput(ended, 7), ctx(DEC_10)),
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
    const t = await newBarber();
    const before = await barberSnapshot(other, t.barberId);
    const error = await rejected(
      addBarberTimeOff(owner, addInput(t.barberId, '2027-11-30', '2027-12-02'), ctx()),
    );
    expect(triple(error)).toEqual(['RULE_VIOLATION', 409, TOO_FAR]);
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    await addBarberTimeOff(owner, addInput(t.barberId, '2027-11-30', '2027-12-01'), ctx());
    expect(await timeOffOf(t.barberId)).toEqual(['[2027-11-30,2027-12-02)']);
  });

  it('NFR-003 (2) at 23:30 UTC 09/12/2026 (today 10/12 in Vietnam): end 10/12/2027 accepted, 11/12/2027 refused naming 10/12/2027', async () => {
    const t = await newBarber();
    const now = new Date('2026-12-09T23:30:00Z');
    const error = await rejected(
      addBarberTimeOff(owner, addInput(t.barberId, '2027-12-11', '2027-12-11'), ctx(now)),
    );
    expect(triple(error)).toEqual([
      'RULE_VIOLATION',
      409,
      'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 10/12/2027). Hãy chọn lại ngày',
    ]);
    await addBarberTimeOff(owner, addInput(t.barberId, '2027-12-10', '2027-12-10'), ctx(now));
    expect(await timeOffOf(t.barberId)).toEqual(['[2027-12-10,2027-12-11)']);
  });

  it('update to a date too far is refused, the original range kept; day 365 accepted on update', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
    const before = await barberSnapshot(other, t.barberId);
    const error = await rejected(
      updateBarberTimeOff(owner, updateInput(id, '2026-12-07', '2027-12-02'), ctx()),
    );
    expect(triple(error)).toEqual(['RULE_VIOLATION', 409, TOO_FAR]);
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    await updateBarberTimeOff(owner, updateInput(id, '2026-12-07', '2027-12-01'), ctx());
    expect(await timeOffOf(t.barberId)).toEqual(['[2026-12-07,2027-12-02)']);
  });

  it('order: past start before the upper bound; the upper bound before the no-op and the overlap check', async () => {
    const t = await newBarber();
    // Stored by SQL beyond the bound: saving it again unchanged is refused, not a no-op (step 7).
    const far = await insertTimeOff(t.barberId, '2027-12-05', '2027-12-06');
    const before = await barberSnapshot(other, t.barberId);
    const noOp = await rejected(
      updateBarberTimeOff(owner, updateInput(far, '2027-12-05', '2027-12-06'), ctx()),
    );
    expect(triple(noOp)).toEqual(['RULE_VIOLATION', 409, TOO_FAR]);
    // Overlapping the far time off and too far → tooFar (before step 8), not the overlap message.
    const overlap = await rejected(
      addBarberTimeOff(owner, addInput(t.barberId, '2027-11-30', '2027-12-05'), ctx()),
    );
    expect(overlap.message).toBe(TOO_FAR);
    // Starting in the past and ending too far → the past-date message comes first.
    const both = await rejected(
      addBarberTimeOff(owner, addInput(t.barberId, '2026-11-30', '2027-12-05'), ctx()),
    );
    expect(both.message).toBe(CLOSURE_MESSAGES.pastStart('2026-11-30', '2026-12-01'));
    // A wrong version on a range too far → VERSION_CONFLICT (version first).
    const stale = await rejected(
      addBarberTimeOff(owner, addInput(t.barberId, '2028-01-01', '2028-01-01', 9), ctx()),
    );
    expect(stale.code).toBe('VERSION_CONFLICT');
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
  });

  it('deleteBarberTimeOff has no upper bound (a deletion creates no row)', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '9999-12-30', '9999-12-30');
    expect(await deleteBarberTimeOff(owner, deleteInput(id), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await timeOffOf(t.barberId)).toEqual([]);
  });
});

describe('G-9 no reason', () => {
  it('G-9 input with reason rejected (strict schema), even empty or null; nothing written', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
    const before = await barberSnapshot(other, t.barberId);
    for (const reason of ['Ốm', '', null]) {
      for (const call of [
        () =>
          addBarberTimeOff(
            owner,
            { ...addInput(t.barberId, '2026-12-20', '2026-12-20'), reason } as never,
            ctx(),
          ),
        () =>
          updateBarberTimeOff(
            owner,
            { ...updateInput(id, '2026-12-07', '2026-12-10'), reason } as never,
            ctx(),
          ),
      ]) {
        expect(triple(await rejected(call())), String(reason)).toEqual([
          'VALIDATION_ERROR',
          422,
          INPUT_MESSAGES.unknownField,
        ]);
      }
    }
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
  });
});

describe('FR-016 (1) permissions', () => {
  it('FR-016 (1) manager of B1 cannot add, update or delete time off of a barber of B2, B2 unchanged', async () => {
    const t1 = await newBarber();
    const t2 = await newBarber();
    const id = await insertTimeOff(t2.barberId, '2026-12-07', '2026-12-09');
    const before = await barberSnapshot(other, t2.barberId);
    const manager = managerOf(t1.locationId);
    // Thunks: each call starts only when its turn comes (backlog B-14).
    for (const call of [
      () => addBarberTimeOff(manager, addInput(t2.barberId, '2026-12-20', '2026-12-20'), ctx()),
      // 403 before 409: a wrong version does not change the answer.
      () => addBarberTimeOff(manager, addInput(t2.barberId, '2026-12-20', '2026-12-20', 9), ctx()),
      () => updateBarberTimeOff(manager, updateInput(id, '2026-12-20', '2026-12-20'), ctx()),
      () => deleteBarberTimeOff(manager, deleteInput(id), ctx()),
    ]) {
      expect(triple(await rejected(call()))).toEqual(['FORBIDDEN', 403, FORBIDDEN_MESSAGE]);
    }
    expect(await barberSnapshot(other, t2.barberId)).toEqual(before);
    // Manager of the barber's location: allowed.
    const own = managerOf(t2.locationId);
    await addBarberTimeOff(own, addInput(t2.barberId, '2026-12-20', '2026-12-20'), ctx());
    await deleteBarberTimeOff(own, deleteInput(id, 2), ctx());
    expect(await timeOffOf(t2.barberId)).toEqual(['[2026-12-20,2026-12-21)']);
  });
});

describe('NFR-002 malformed input → 422, nothing written', () => {
  it('addBarberTimeOff, updateBarberTimeOff, deleteBarberTimeOff: ids, dates and unknown keys', async () => {
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
    const before = await barberSnapshot(other, t.barberId);
    const ok = addInput(t.barberId, '2026-12-20', '2026-12-21');
    const add: [string, unknown, string][] = [
      [
        'missing barberId',
        { from: '2026-12-20', to: '2026-12-21', expectedVersion: 1 },
        BARBER_MESSAGES.idRequired,
      ],
      ['barberId as a number', { ...ok, barberId: 7 }, BARBER_MESSAGES.idInvalid],
      [
        'missing from',
        { barberId: t.barberId, to: '2026-12-21', expectedVersion: 1 },
        DAY_RANGE_INPUT_MESSAGES.fromRequired,
      ],
      [
        'from not a calendar day',
        { ...ok, from: '2026-02-30' },
        DAY_RANGE_INPUT_MESSAGES.fromInvalid,
      ],
      ['to dd/mm/yyyy', { ...ok, to: '21/12/2026' }, DAY_RANGE_INPUT_MESSAGES.toInvalid],
      ['unknown key locationId', { ...ok, locationId: t.locationId }, INPUT_MESSAGES.unknownField],
    ];
    for (const [label, input, message] of add) {
      const error = await rejected(addBarberTimeOff(owner, input as never, ctx()));
      expect(triple(error), label).toEqual(['VALIDATION_ERROR', 422, message]);
    }
    const update: [string, unknown, string][] = [
      [
        'missing timeOffId',
        { from: '2026-12-07', to: '2026-12-08', expectedVersion: 1 },
        CLOSURE_INPUT_MESSAGES.idRequired,
      ],
      [
        'timeOffId as a number',
        { ...updateInput(id, '2026-12-07', '2026-12-08'), timeOffId: 7 },
        CLOSURE_INPUT_MESSAGES.idInvalid,
      ],
      [
        'missing to',
        { timeOffId: id, from: '2026-12-07', expectedVersion: 1 },
        DAY_RANGE_INPUT_MESSAGES.toRequired,
      ],
      [
        'unknown key barberId',
        { ...updateInput(id, '2026-12-07', '2026-12-08'), barberId: t.barberId },
        INPUT_MESSAGES.unknownField,
      ],
    ];
    for (const [label, input, message] of update) {
      const error = await rejected(updateBarberTimeOff(owner, input as never, ctx()));
      expect(triple(error), label).toEqual(['VALIDATION_ERROR', 422, message]);
    }
    const del: [string, unknown, string][] = [
      ['missing timeOffId', { expectedVersion: 1 }, CLOSURE_INPUT_MESSAGES.idRequired],
      ['unknown key from', { ...deleteInput(id), from: '2026-12-07' }, INPUT_MESSAGES.unknownField],
    ];
    for (const [label, input, message] of del) {
      const error = await rejected(deleteBarberTimeOff(owner, input as never, ctx()));
      expect(triple(error), label).toEqual(['VALIDATION_ERROR', 422, message]);
    }
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
  });
});

describe('C4 the two 23503 branches of deleteBarberTimeOff', () => {
  // A table referencing barber_time_off with RESTRICT, created only in this test database.
  async function withReference<T>(
    fn: (f: { barberId: string; timeOffId: string }) => Promise<T>,
  ): Promise<T> {
    await other.sql`
      CREATE TABLE test_ref_barber_time_off (
        id serial PRIMARY KEY,
        barber_time_off_id uuid NOT NULL REFERENCES barber_time_off (id) ON DELETE RESTRICT)`;
    try {
      const t = await newBarber();
      const timeOffId = await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
      await other.sql`
        INSERT INTO test_ref_barber_time_off (barber_time_off_id) VALUES (${timeOffId})`;
      return await fn({ barberId: t.barberId, timeOffId });
    } finally {
      await other.sql`DROP TABLE test_ref_barber_time_off`;
    }
  }

  it('C4 delete branch: blocked by a test-only reference table → RULE_VIOLATION "chỉ có thể ngừng hoạt động", unchanged', async () => {
    await withReference(async (f) => {
      const before = await barberSnapshot(other, f.barberId);
      const error = await rejected(deleteBarberTimeOff(owner, deleteInput(f.timeOffId), ctx()));
      expect(triple(error)).toEqual(['RULE_VIOLATION', 409, DB_MESSAGES.deactivateOnly]);
      expect(await barberSnapshot(other, f.barberId)).toEqual(before);
    });
  });

  it('C4 non-delete branch: the same 23503 outside { operation: "delete" } → NOT_FOUND', async () => {
    await withReference(async (f) => {
      // Same DELETE statement as deleteBarberTimeOff step 9, run through runWriteTx without the option.
      const error = await rejected(
        runWriteTx(ctx(), 'probeDeleteWithoutOption', async (tx) => {
          await tx.sql`DELETE FROM barber_time_off WHERE id = ${f.timeOffId}`;
        }),
      );
      expect([error.code, error.message]).toEqual(['NOT_FOUND', NOT_FOUND_MESSAGE]);
      const viaOp = await rejected(deleteBarberTimeOff(owner, deleteInput(f.timeOffId), ctx()));
      expect(viaOp.code).toBe('RULE_VIOLATION');
      expect(await timeOffOf(f.barberId)).toEqual(['[2026-12-07,2026-12-10)']);
    });
  });

  it('deleteBarberTimeOff sends exactly two write statements: the DELETE and the version bump', async () => {
    const spy = querySpy(db());
    const t = await newBarber();
    const id = await insertTimeOff(t.barberId, '2026-12-07', '2026-12-09');
    spy.clear();
    expect(
      await deleteBarberTimeOff(owner, deleteInput(id), { db: spy.client, now: DEFAULT_NOW }),
    ).toEqual({ ok: true, newVersion: 2 });
    const writes = spy.statements.filter((q) => !/^\s*(begin|commit|select|set)\b/i.test(q));
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatch(/^\s*DELETE FROM barber_time_off\b/);
    expect(writes[1]).toMatch(/^\s*UPDATE "barber" SET "schedule_version"/);
  });
});
