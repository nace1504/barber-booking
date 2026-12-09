// T023: the D19 check of setOpeningHours on real Postgres (FR-008 (6)-(9), D19, G-6, GT-12,
// NFR-002, NFR-003 (2), NFR-005; plan flow 3 and "Giao diện"). Shifts are inserted with SQL
// (saveTemplateDay / saveException come later, T024 / T026); "today" comes from ctx.now.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setOpeningHours } from '../../../src/server/catalog/index';
import { OPENING_HOURS_MESSAGES } from '../../../src/server/catalog/opening-hours';
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { shiftsOutsideOpeningHours } from '../helpers/invariants';
import { querySpy } from '../helpers/query-spy';
import { insertLocationFixture, TEST_OWNER } from '../write-ops/cases';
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

/** 01/12/2026 10:00 in Vietnam: every exception below (from 07/12/2026) is in the future. */
const DEFAULT_NOW = new Date('2026-12-01T03:00:00Z');
const ctx = (now: Date = DEFAULT_NOW) => ({ db: runtime, now });
const owner = TEST_OWNER;

const MONDAY = 1;
const WEDNESDAY = 3;
const THURSDAY = 4;
const H = (hh: number, mm = 0) => hh * 60 + mm;

/** A location open on the given weekdays 08:00-20:00 (versions 1). */
async function locationOpen(...weekdays: number[]): Promise<string> {
  const { locationId } = await insertLocationFixture(other);
  for (const weekday of weekdays) {
    await other.sql`
      INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
      VALUES (${locationId}, ${weekday}, ${H(8)}, ${H(20)})`;
  }
  return locationId;
}

async function barber(locationId: string, name: string, active = true): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name, active)
    VALUES (${locationId}, ${name}, ${active}) RETURNING id`;
  return row!.id;
}

async function template(barberId: string, weekday: number, start: number, end: number) {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${barberId}, ${weekday}, ${start}, ${end}) RETURNING id`;
  return row!.id;
}

async function exception(barberId: string, workDate: string, start: number, end: number) {
  await other.sql`
    INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
    VALUES (${barberId}, ${workDate}, ${start}, ${end})`;
}

/** Opening hours rows and versions of a location (what a blocked change must leave untouched). */
async function stateOf(locationId: string) {
  const hours = await other.sql<{ weekday: number; open_min: number; close_min: number }[]>`
    SELECT weekday, open_min, close_min FROM opening_hours
    WHERE location_id = ${locationId} ORDER BY weekday`;
  const [versions] = await other.sql<{ version: number; schedule_version: number }[]>`
    SELECT version, schedule_version FROM location WHERE id = ${locationId}`;
  return { hours: hours.map((r) => [r.weekday, r.open_min, r.close_min]), versions };
}

const openInput = (locationId: string, weekday: number, open: string, close: string, v = 1) => ({
  locationId,
  weekday,
  closed: false as const,
  open,
  close,
  expectedVersion: v,
});
const closedInput = (locationId: string, weekday: number, v = 1) => ({
  locationId,
  weekday,
  closed: true as const,
  expectedVersion: v,
});

/** Expects 409 RULE_VIOLATION and returns its message. */
async function blockedMessage(call: Promise<unknown>): Promise<string> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  expect(result.error.code).toBe('RULE_VIOLATION');
  expect(result.error.status).toBe(409);
  return result.error.message;
}

describe('D19 message text (C3)', () => {
  it('lists shifts as "<name>, <weekday>, HH:mm-HH:mm (mẫu tuần)" / "<name>, dd/mm/yyyy, HH:mm-HH:mm"', () => {
    const shifts = [
      { barberName: 'T', barberId: 'a', workDate: null, startMin: H(8), endMin: H(12) },
      { barberName: 'T', barberId: 'a', workDate: '2026-12-14', startMin: H(19), endMin: H(20) },
    ];
    expect(
      OPENING_HOURS_MESSAGES.shiftsOutsideHours(MONDAY, { open: H(9), close: H(19) }, shifts),
    ).toBe(
      'Không thể đổi giờ mở cửa Thứ Hai thành 09:00-19:00 vì các ca sau đây nằm ngoài giờ mới: ' +
        'T, Thứ Hai, 08:00-12:00 (mẫu tuần); T, 14/12/2026, 19:00-20:00. ' +
        'Hãy sửa hoặc xóa các ca này trước rồi lưu lại',
    );
    expect(OPENING_HOURS_MESSAGES.shiftsOutsideHours(7, null, shifts.slice(0, 1))).toBe(
      'Không thể đóng cửa Chủ Nhật vì còn các ca sau đây vào ngày này: ' +
        'T, Chủ Nhật, 08:00-12:00 (mẫu tuần). Hãy sửa hoặc xóa các ca này trước rồi lưu lại',
    );
  });
});

describe('FR-008 (6)-(9) D19: shifts outside the new hours block the change', () => {
  it('FR-008 (6) narrowing Monday to 09:00-20:00 blocked, lists "T, Thứ Hai, 08:00-12:00 (mẫu tuần)", hours unchanged, version unchanged', async () => {
    const locationId = await locationOpen(MONDAY);
    await template(await barber(locationId, 'T'), MONDAY, H(8), H(12));
    const before = await stateOf(locationId);
    const message = await blockedMessage(
      setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '20:00'), ctx()),
    );
    expect(message).toBe(
      'Không thể đổi giờ mở cửa Thứ Hai thành 09:00-20:00 vì các ca sau đây nằm ngoài giờ mới: ' +
        'T, Thứ Hai, 08:00-12:00 (mẫu tuần). Hãy sửa hoặc xóa các ca này trước rồi lưu lại',
    );
    expect(await stateOf(locationId)).toEqual(before);
    expect(before.versions).toEqual({ version: 1, schedule_version: 1 });
  });

  it('FR-008 (7) after shift moved to 09:00-12:00 the change saves', async () => {
    const locationId = await locationOpen(MONDAY);
    const shiftId = await template(await barber(locationId, 'T'), MONDAY, H(8), H(12));
    await blockedMessage(
      setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '20:00'), ctx()),
    );
    await other.sql`UPDATE shift_template SET start_min = ${H(9)} WHERE id = ${shiftId}`;
    expect(
      await setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '20:00'), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect((await stateOf(locationId)).hours).toEqual([[MONDAY, H(9), H(20)]]);
  });

  it('FR-008 (8) exception on 14/12/2026 19:00-20:00 blocks closing at 19:00', async () => {
    const locationId = await locationOpen(MONDAY);
    await exception(await barber(locationId, 'T'), '2026-12-14', H(19), H(20));
    const before = await stateOf(locationId);
    const message = await blockedMessage(
      setOpeningHours(owner, openInput(locationId, MONDAY, '08:00', '19:00'), ctx()),
    );
    expect(message).toBe(
      'Không thể đổi giờ mở cửa Thứ Hai thành 08:00-19:00 vì các ca sau đây nằm ngoài giờ mới: ' +
        'T, 14/12/2026, 19:00-20:00. Hãy sửa hoặc xóa các ca này trước rồi lưu lại',
    );
    expect(await stateOf(locationId)).toEqual(before);
  });

  it('FR-008 (9) one message lists shifts of T1 and T2, sorted by barber name then date/time', async () => {
    const locationId = await locationOpen(MONDAY);
    // Inserted out of order; "Dũng" sorts before "Đức" in Vietnamese (GA-10).
    const duc = await barber(locationId, 'Đức');
    const dung = await barber(locationId, 'Dũng');
    await exception(duc, '2026-12-21', H(8), H(9));
    await exception(duc, '2026-12-14', H(19), H(20));
    await exception(duc, '2026-12-14', H(8), H(10));
    await template(duc, MONDAY, H(17), H(20));
    await template(duc, MONDAY, H(8), H(12));
    await template(dung, MONDAY, H(8), H(9));
    await template(dung, MONDAY, H(12), H(14)); // inside the new hours: not listed
    const before = await stateOf(locationId);
    const message = await blockedMessage(
      setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '19:00'), ctx()),
    );
    expect(message).toBe(
      'Không thể đổi giờ mở cửa Thứ Hai thành 09:00-19:00 vì các ca sau đây nằm ngoài giờ mới: ' +
        'Dũng, Thứ Hai, 08:00-09:00 (mẫu tuần); ' +
        'Đức, Thứ Hai, 08:00-12:00 (mẫu tuần); ' +
        'Đức, Thứ Hai, 17:00-20:00 (mẫu tuần); ' +
        'Đức, 14/12/2026, 08:00-10:00; ' +
        'Đức, 14/12/2026, 19:00-20:00; ' +
        'Đức, 21/12/2026, 08:00-09:00. ' +
        'Hãy sửa hoặc xóa các ca này trước rồi lưu lại',
    );
    expect(await stateOf(locationId)).toEqual(before);
  });

  it('past exceptions are ignored', async () => {
    const locationId = await locationOpen(MONDAY);
    await exception(await barber(locationId, 'T'), '2026-12-07', H(8), H(12));
    // Today is 15/12/2026 in Vietnam: 07/12 is past.
    expect(
      await setOpeningHours(
        owner,
        openInput(locationId, MONDAY, '09:00', '20:00'),
        ctx(new Date('2026-12-15T03:00:00Z')),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
  });

  it('boundary: exception dated today (ctx.now) still blocks', async () => {
    const locationId = await locationOpen(MONDAY);
    await exception(await barber(locationId, 'T'), '2026-12-14', H(8), H(12));
    // 14/12/2026 23:00 in Vietnam (16:00Z): still today.
    const message = await blockedMessage(
      setOpeningHours(
        owner,
        openInput(locationId, MONDAY, '09:00', '20:00'),
        ctx(new Date('2026-12-14T16:00:00Z')),
      ),
    );
    expect(message).toContain(': T, 14/12/2026, 08:00-12:00.');
    expect((await stateOf(locationId)).versions).toEqual({ version: 1, schedule_version: 1 });
  });

  it('boundary: NFR-003 (2) at 2026-12-09T23:30Z an exception on 10/12 blocks, one on 09/12 does not', async () => {
    // 23:30 UTC on 09/12 is 06:30 on 10/12 in Vietnam: 09/12 is already past.
    const now = new Date('2026-12-09T23:30:00Z');
    const locationId = await locationOpen(WEDNESDAY, THURSDAY);
    const t = await barber(locationId, 'T');
    await exception(t, '2026-12-09', H(8), H(12)); // Wednesday
    await exception(t, '2026-12-10', H(8), H(12)); // Thursday
    const message = await blockedMessage(
      setOpeningHours(owner, openInput(locationId, THURSDAY, '09:00', '20:00'), ctx(now)),
    );
    expect(message).toContain(': T, 10/12/2026, 08:00-12:00.');
    expect(
      await setOpeningHours(owner, openInput(locationId, WEDNESDAY, '09:00', '20:00'), ctx(now)),
    ).toEqual({ ok: true, newVersion: 2 });
    expect((await stateOf(locationId)).hours).toEqual([
      [WEDNESDAY, H(9), H(20)],
      [THURSDAY, H(8), H(20)],
    ]);
  });

  it('exception on another weekday is not listed', async () => {
    const locationId = await locationOpen(MONDAY);
    const t = await barber(locationId, 'T');
    await exception(t, '2026-12-08', H(8), H(12)); // Tuesday
    await template(t, 2, H(8), H(12)); // Tuesday template
    expect(
      await setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '20:00'), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
  });

  it('shifts of barbers of another location are not listed', async () => {
    const locationId = await locationOpen(MONDAY);
    const elsewhere = await locationOpen(MONDAY);
    const t = await barber(elsewhere, 'T');
    await template(t, MONDAY, H(8), H(12));
    await exception(t, '2026-12-14', H(8), H(12));
    await template(await barber(locationId, 'Ở đây'), MONDAY, H(8), H(12));
    const message = await blockedMessage(
      setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '20:00'), ctx()),
    );
    expect(message).toContain(': Ở đây, Thứ Hai, 08:00-12:00 (mẫu tuần).');
    expect(message).not.toContain('T,');
  });

  it("GT-12 inactive barber's shifts are still listed", async () => {
    const locationId = await locationOpen(MONDAY);
    const t = await barber(locationId, 'T', false);
    await template(t, MONDAY, H(8), H(12));
    await exception(t, '2026-12-14', H(19), H(20));
    const before = await stateOf(locationId);
    const message = await blockedMessage(
      setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '19:00'), ctx()),
    );
    expect(message).toContain(': T, Thứ Hai, 08:00-12:00 (mẫu tuần); T, 14/12/2026, 19:00-20:00.');
    expect(await stateOf(locationId)).toEqual(before);
  });

  it('switching weekday to closed lists every shift of that weekday', async () => {
    const locationId = await locationOpen(MONDAY);
    const t = await barber(locationId, 'T');
    await template(t, MONDAY, H(9), H(12));
    await template(t, MONDAY, H(13), H(18));
    await exception(t, '2026-12-14', H(10), H(11));
    await exception(t, '2026-12-07', H(10), H(11)); // past at 15/12: not listed
    await template(t, 2, H(9), H(12)); // Tuesday: not listed
    const before = await stateOf(locationId);
    const message = await blockedMessage(
      setOpeningHours(
        owner,
        closedInput(locationId, MONDAY),
        ctx(new Date('2026-12-14T03:00:00Z')),
      ),
    );
    expect(message).toBe(
      'Không thể đóng cửa Thứ Hai vì còn các ca sau đây vào ngày này: ' +
        'T, Thứ Hai, 09:00-12:00 (mẫu tuần); T, Thứ Hai, 13:00-18:00 (mẫu tuần); ' +
        'T, 14/12/2026, 10:00-11:00. Hãy sửa hoặc xóa các ca này trước rồi lưu lại',
    );
    expect(await stateOf(locationId)).toEqual(before);
  });

  it('widening hours never blocked', async () => {
    const locationId = await locationOpen(MONDAY);
    const t = await barber(locationId, 'T');
    await template(t, MONDAY, H(8), H(20));
    await exception(t, '2026-12-14', H(8), H(20));
    expect(
      await setOpeningHours(owner, openInput(locationId, MONDAY, '07:00', '22:00'), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    // A closed weekday opened for the first time: no shift can be outside it.
    expect(
      await setOpeningHours(owner, openInput(locationId, 2, '08:00', '12:00', 2), ctx()),
    ).toEqual({ ok: true, newVersion: 3 });
    const outside = await shiftsOutsideOpeningHours(other.sql, { today: '2026-12-01' });
    expect(outside.filter((row) => row.location_id === locationId)).toEqual([]);
  });

  it('boundary: shift touching the new boundary (09:00-12:00 with new open 09:00) is not blocking', async () => {
    const locationId = await locationOpen(MONDAY);
    const t = await barber(locationId, 'T');
    await template(t, MONDAY, H(9), H(12));
    await exception(t, '2026-12-14', H(17), H(19));
    expect(
      await setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '19:00'), ctx()),
    ).toEqual({ ok: true, newVersion: 2 });
    expect((await stateOf(locationId)).hours).toEqual([[MONDAY, H(9), H(19)]]);
  });

  it('NFR-005 blocking shifts of every barber are found by one query', async () => {
    const locationId = await locationOpen(MONDAY);
    for (const name of ['A', 'B', 'C']) {
      const id = await barber(locationId, name);
      await template(id, MONDAY, H(8), H(12));
      await exception(id, '2026-12-14', H(8), H(12));
    }
    const spy = querySpy(db());
    await blockedMessage(
      setOpeningHours(owner, openInput(locationId, MONDAY, '09:00', '20:00'), {
        db: spy.client,
        now: DEFAULT_NOW,
      }),
    );
    const shiftQueries = spy.statements.filter((s) => /shift_(template|exception)/.test(s));
    expect(shiftQueries).toHaveLength(1);
  });
});
