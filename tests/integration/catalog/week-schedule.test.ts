// T032: getWeekSchedule, the week schedule of a location or of one barber (FR-012 (1)(2),
// FR-009 (1)(2)(3) display, FR-008 (1), FR-011, D21, G-7, G-10, FR-016 matrix D1, QĐ-G2-1, QĐ-G2-2,
// TM-03, TM-17, B-39, B-42, B-50). FR-016 / VC-14 also run on the two rows of read-cases.ts.
// Most data is inserted directly (migrator client) to set up exact rows; the cases about writes
// (exceptions saved and deleted, versions) go through the service layer.
// "Today" of the writes is 01/12/2026 (Tuesday) in Vietnam; the current week starts 30/11/2026.
//
// The migrator client `other` (one connection) sets lock_timeout 5s first (B-38).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import {
  deleteException,
  getWeekSchedule,
  saveException,
  saveTemplateDay,
  setOpeningHours,
  type WeekBarberDay,
  type WeekSchedule,
} from '../../../src/server/catalog/index';
import { BARBER_MESSAGES } from '../../../src/server/catalog/schemas/barber';
import { LOCATION_MESSAGES } from '../../../src/server/catalog/schemas/location';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import { WEEK_SCHEDULE_MESSAGES } from '../../../src/server/catalog/schemas/schedule';
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy, type QuerySpy } from '../helpers/query-spy';
import { insertLocationFixture, MISSING_ROW_ID, TEST_OWNER } from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;
/** One statement recorder for the whole file (each client counts against the worker budget). */
let spy: QuerySpy;

beforeAll(async () => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
  spy = querySpy(db());
  await spy.client.sql`SELECT 1`; // postgres.js may look up types on a new connection
  await other.sql`SET lock_timeout = '5s'`;
});

afterEach(() => {
  testHooks.reset();
});

/** 10:00 on 01/12/2026 (Tuesday) in Vietnam. */
const NOW = new Date('2026-12-01T03:00:00Z');
const ctx = () => ({ db: runtime, now: NOW });
const read = () => ({ db: runtime });
const owner = TEST_OWNER;

const FORBIDDEN_MESSAGE = 'Bạn không có quyền thực hiện thao tác này';

function manager(locationId: string): Actor {
  return {
    userId: `00000000-0000-4000-8000-${locationId.slice(-12)}`,
    displayName: 'Quản lý (test)',
    role: 'manager',
    locationId,
  };
}

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

const hhmm = (value: string): number => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

// --- direct inserts (exact rows, no business rule in the way) ---

/** A location open Monday to Saturday 08:00-20:00, closed on Sunday (no row, FR-008 (5)). */
async function openLocation(): Promise<string> {
  const { locationId } = await insertLocationFixture(other);
  for (let weekday = 1; weekday <= 6; weekday += 1) {
    await other.sql`
      INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
      VALUES (${locationId}, ${weekday}, 480, 1200)`;
  }
  return locationId;
}

async function barber(locationId: string, displayName: string, active = true): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name, active)
    VALUES (${locationId}, ${displayName}, ${active}) RETURNING id`;
  return row!.id;
}

async function template(barberId: string, weekday: number, start: string, end: string) {
  await other.sql`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${barberId}, ${weekday}, ${hhmm(start)}, ${hhmm(end)})`;
}

async function exception(barberId: string, date: string, start: string, end: string) {
  await other.sql`
    INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
    VALUES (${barberId}, ${date}, ${hhmm(start)}, ${hhmm(end)})`;
}

async function closure(locationId: string, first: string, last: string, reason: string | null) {
  await other.sql`
    INSERT INTO location_closure (location_id, days, reason)
    VALUES (${locationId}, daterange(${first}::date, ${last}::date, '[]'), ${reason})`;
}

async function timeOff(barberId: string, first: string, last: string) {
  await other.sql`
    INSERT INTO barber_time_off (barber_id, days)
    VALUES (${barberId}, daterange(${first}::date, ${last}::date, '[]'))`;
}

async function scheduleVersionOf(table: 'location' | 'barber', id: string): Promise<number> {
  const [row] = await other.sql<{ v: number }[]>`
    SELECT schedule_version AS v FROM ${other.sql(table)} WHERE id = ${id}`;
  return row!.v;
}

// --- reading the result ---

const week = (locationId: string, weekStart: string) =>
  getWeekSchedule(owner, { locationId, weekStart }, read());

const barberWeek = (barberId: string, weekStart: string) =>
  getWeekSchedule(owner, { barberId, weekStart }, read());

/** The day `date` of the barber `barberId` in `w`. */
function dayOf(w: WeekSchedule, barberId: string, date: string) {
  const day = w.barbers.find((b) => b.id === barberId)?.days.find((d) => d.date === date);
  if (!day) throw new Error(`no day ${date} for barber ${barberId}`);
  return day;
}

const shift = (start: string, end: string) => ({ start, end });
const withoutDate = (day: WeekBarberDay) => ({
  shifts: day.shifts,
  exception: day.exception,
  timeOff: day.timeOff,
  off: day.off,
});
const plain = (...shifts: { start: string; end: string }[]) => ({
  shifts,
  exception: false,
  timeOff: null,
  off: null,
});
/** A day of the location closure (12/12 in the FR-012 (1) case): raw data kept, off = closure. */
const closedDay = (...shifts: { start: string; end: string }[]) => ({
  ...plain(...shifts),
  off: 'closure',
});

/** Week of Monday 07/12/2026. */
const WEEK_07_12 = [
  '2026-12-07',
  '2026-12-08',
  '2026-12-09',
  '2026-12-10',
  '2026-12-11',
  '2026-12-12',
  '2026-12-13',
];

describe('T032 getWeekSchedule content (FR-012, FR-009, FR-008, FR-011, D21, G-7)', () => {
  it('FR-012 (1) location with 3 barbers: each day/barber shows entered shifts, exceptions (flagged), time off, closures', async () => {
    const b = await openLocation();
    const an = await barber(b, 'An');
    const binh = await barber(b, 'Bình');
    const chau = await barber(b, 'Châu');
    // An: Monday to Saturday 09:00-12:00 and 13:00-18:00; exception on Tuesday 08/12.
    for (let weekday = 1; weekday <= 6; weekday += 1) {
      await template(an, weekday, '09:00', '12:00');
      await template(an, weekday, '13:00', '18:00');
    }
    await exception(an, '2026-12-08', '13:00', '18:00');
    // Bình: Tuesday 08:00-20:00, Wednesday 10:00-14:00; time off 09/12-10/12.
    await template(binh, 2, '08:00', '20:00');
    await template(binh, 3, '10:00', '14:00');
    await timeOff(binh, '2026-12-09', '2026-12-10');
    // Châu: no template; one exception on Friday 11/12 (two shifts).
    await exception(chau, '2026-12-11', '09:00', '11:00');
    await exception(chau, '2026-12-11', '14:00', '16:00');
    // The location is closed on Saturday 12/12.
    await closure(b, '2026-12-12', '2026-12-12', 'sửa điện');

    const w = await week(b, '2026-12-07');
    expect(w.weekStart).toBe('2026-12-07');
    expect(w.weekEnd).toBe('2026-12-13');
    expect(w.days.map((d) => d.date)).toEqual(WEEK_07_12);
    expect(w.barbers.map((x) => x.displayName)).toEqual(['An', 'Bình', 'Châu']);
    expect(w.days.map((d) => d.closure)).toEqual([
      null,
      null,
      null,
      null,
      null,
      { first: '2026-12-12', last: '2026-12-12', reason: 'sửa điện' },
      null,
    ]);
    const [anWeek, binhWeek, chauWeek] = w.barbers;
    const anTemplate = [shift('09:00', '12:00'), shift('13:00', '18:00')];
    expect(anWeek!.days.map(withoutDate)).toEqual([
      plain(...anTemplate),
      { shifts: [shift('13:00', '18:00')], exception: true, timeOff: null, off: null },
      plain(...anTemplate),
      plain(...anTemplate),
      plain(...anTemplate),
      closedDay(...anTemplate), // template kept on the closure day; off says closure
      plain(),
    ]);
    const off = { first: '2026-12-09', last: '2026-12-10' };
    expect(binhWeek!.days.map(withoutDate)).toEqual([
      plain(),
      plain(shift('08:00', '20:00')),
      { shifts: [shift('10:00', '14:00')], exception: false, timeOff: off, off: 'timeOff' },
      { shifts: [], exception: false, timeOff: off, off: 'timeOff' },
      plain(),
      closedDay(),
      plain(),
    ]);
    expect(chauWeek!.days.map(withoutDate)).toEqual([
      plain(),
      plain(),
      plain(),
      plain(),
      {
        shifts: [shift('09:00', '11:00'), shift('14:00', '16:00')],
        exception: true,
        timeOff: null,
        off: null,
      },
      closedDay(),
      plain(),
    ]);
    for (const x of w.barbers) expect(x.days.map((d) => d.date)).toEqual(WEEK_07_12);
  });

  it('FR-012 (2) weeks up to and including day 30 from today are readable', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await template(t, 3, '09:00', '17:00');
    // Today 01/12/2026; day 30 after today is 31/12/2026 (week of 28/12).
    const seen: string[] = [];
    for (const monday of ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']) {
      const w = await week(b, monday);
      expect(w.days).toHaveLength(7);
      expect(w.barbers[0]!.days).toHaveLength(7);
      seen.push(...w.days.map((d) => d.date));
    }
    for (let day = 1; day <= 31; day += 1) {
      expect(seen).toContain(`2026-12-${String(day).padStart(2, '0')}`);
    }
    // Further weeks too (no upper bound but the calendar): the template applies (D2).
    const far = await week(b, '2027-11-29');
    expect(dayOf(far, t, '2027-12-01').shifts).toEqual([shift('09:00', '17:00')]);
  });

  it('FR-009 (1) four next Tuesdays show template shifts', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await template(t, 2, '09:00', '12:00');
    await template(t, 2, '13:00', '18:00');
    const tuesdays = [
      ['2026-12-07', '2026-12-08'],
      ['2026-12-14', '2026-12-15'],
      ['2026-12-21', '2026-12-22'],
      ['2026-12-28', '2026-12-29'],
    ] as const;
    for (const [monday, tuesday] of tuesdays) {
      const w = await barberWeek(t, monday);
      expect(dayOf(w, t, tuesday)).toEqual({
        date: tuesday,
        ...plain(shift('09:00', '12:00'), shift('13:00', '18:00')),
      });
      // The other days of the week have no shift.
      expect(w.barbers[0]!.days.filter((d) => d.shifts.length > 0).map((d) => d.date)).toEqual([
        tuesday,
      ]);
    }
  });

  it('FR-008 (1) consecutive weeks show Monday 08:00-20:00 and Sunday closed; a Monday with a location closure shows the closure instead', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await template(t, 1, '08:00', '20:00');
    await closure(b, '2026-12-14', '2026-12-14', null);
    for (const monday of ['2026-12-07', '2026-12-14', '2026-12-21']) {
      const w = await week(b, monday);
      // The barber's Monday: the closure instead of the shifts (derived `off`); the template
      // shifts stay in the raw data.
      expect(dayOf(w, t, monday)).toEqual({
        date: monday,
        shifts: [shift('08:00', '20:00')],
        exception: false,
        timeOff: null,
        off: monday === '2026-12-14' ? 'closure' : null,
      });
      const [mon, sun] = [w.days[0]!, w.days[6]!];
      expect(mon.weekday).toBe(1);
      expect(mon.openingHours).toEqual({ open: '08:00', close: '20:00' });
      expect(sun.weekday).toBe(7);
      expect(sun.openingHours).toBeNull();
      // The closure wins (FR-011 (1)); the weekday's hours are kept for the screen.
      expect(mon.closure).toEqual(
        monday === '2026-12-14' ? { first: '2026-12-14', last: '2026-12-14', reason: null } : null,
      );
      for (const d of w.days.slice(1, 6)) {
        expect(d.openingHours).toEqual({ open: '08:00', close: '20:00' });
      }
    }
  });

  it('FR-009 (2)(3) exception day shows exception shifts flagged, after deleteException shows template', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await template(t, 2, '09:00', '18:00');
    const { newVersion } = await saveException(
      owner,
      {
        barberId: t,
        date: '2026-12-08',
        shifts: [shift('13:00', '18:00')],
        expectedVersion: await scheduleVersionOf('barber', t),
      },
      ctx(),
    );
    const before = await barberWeek(t, '2026-12-07');
    expect(dayOf(before, t, '2026-12-08')).toMatchObject({
      shifts: [shift('13:00', '18:00')],
      exception: true,
    });
    expect(before.barbers[0]!.scheduleVersion).toBe(newVersion);
    // Next Tuesday keeps the template.
    expect(dayOf(await barberWeek(t, '2026-12-14'), t, '2026-12-15')).toMatchObject(
      plain(shift('09:00', '18:00')),
    );
    await deleteException(
      owner,
      { barberId: t, date: '2026-12-08', expectedVersion: newVersion },
      ctx(),
    );
    const after = await barberWeek(t, '2026-12-07');
    expect(dayOf(after, t, '2026-12-08')).toMatchObject(plain(shift('09:00', '18:00')));
    expect(after.barbers[0]!.scheduleVersion).toBe(newVersion + 1);
  });

  it('B-42 shifts are shown as entered: not clipped to opening hours, adjacent shifts not joined', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    // 07:00-12:00 starts before the opening (08:00); rows inserted directly (D5 is a write rule).
    await template(t, 1, '07:00', '12:00');
    await template(t, 1, '12:00', '15:00');
    // A shift on Sunday (closed) is still shown.
    await template(t, 7, '09:00', '11:00');
    const w = await barberWeek(t, '2026-12-07');
    expect(dayOf(w, t, '2026-12-07').shifts).toEqual([
      shift('07:00', '12:00'),
      shift('12:00', '15:00'),
    ]);
    expect(dayOf(w, t, '2026-12-13').shifts).toEqual([shift('09:00', '11:00')]);
  });

  it('G-7 B-39 an exception on a closure day and on a time off day is shown with the closure / time off; ranges overlapping the week are shown whole', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await exception(t, '2026-12-08', '09:00', '12:00');
    await exception(t, '2026-12-10', '13:00', '15:00');
    // Location closed from 05/12 to 08/12 (starts before the week); barber off 10/12 to 20/12
    // (ends after the week) and also on the closure day (B-39: both kinds may overlap).
    await closure(b, '2026-12-05', '2026-12-08', 'nghỉ lễ');
    await timeOff(t, '2026-12-08', '2026-12-08');
    await timeOff(t, '2026-12-10', '2026-12-20');
    const w = await week(b, '2026-12-07');
    const closed = { first: '2026-12-05', last: '2026-12-08', reason: 'nghỉ lễ' };
    expect(w.days.map((d) => d.closure)).toEqual([closed, closed, null, null, null, null, null]);
    expect(dayOf(w, t, '2026-12-08')).toEqual({
      date: '2026-12-08',
      shifts: [shift('09:00', '12:00')],
      exception: true,
      timeOff: { first: '2026-12-08', last: '2026-12-08' },
      off: 'closure', // closure and time off on the same day: the closure wins
    });
    const longOff = { first: '2026-12-10', last: '2026-12-20' };
    expect(dayOf(w, t, '2026-12-10')).toEqual({
      date: '2026-12-10',
      shifts: [shift('13:00', '15:00')],
      exception: true,
      timeOff: longOff,
      off: 'timeOff',
    });
    for (const date of ['2026-12-11', '2026-12-12', '2026-12-13']) {
      expect(dayOf(w, t, date).timeOff).toEqual(longOff);
      expect(dayOf(w, t, date).off).toBe('timeOff');
    }
    expect(dayOf(w, t, '2026-12-07').off).toBe('closure');
    expect(dayOf(w, t, '2026-12-09')).toMatchObject({ timeOff: null, off: null });
  });

  it('exceptions, closures and time off outside the week are not shown', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await exception(t, '2026-12-06', '09:00', '12:00'); // Sunday before
    await exception(t, '2026-12-14', '09:00', '12:00'); // Monday after
    await closure(b, '2026-12-01', '2026-12-06', null);
    await timeOff(t, '2026-12-14', '2026-12-15');
    const w = await week(b, '2026-12-07');
    expect(w.days.every((d) => d.closure === null)).toBe(true);
    expect(w.barbers[0]!.days.every((d) => !d.exception && d.timeOff === null)).toBe(true);
  });

  it('inactive barbers are listed with active false; an inactive location is readable (G-10)', async () => {
    const b = await openLocation();
    const on = await barber(b, 'An');
    const off = await barber(b, 'Bảo', false);
    await template(off, 1, '09:00', '12:00');
    await other.sql`UPDATE location SET active = false WHERE id = ${b}`;
    const w = await week(b, '2026-12-07');
    expect(w.location.active).toBe(false);
    expect(w.barbers.map((x) => [x.id, x.active])).toEqual([
      [on, true],
      [off, false],
    ]);
    expect(dayOf(w, off, '2026-12-07').shifts).toEqual([shift('09:00', '12:00')]);
  });

  it('the barber form returns only that barber, with the location hours and closures', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await barber(b, 'An');
    await closure(b, '2026-12-09', '2026-12-09', 'kiểm kê');
    const w = await barberWeek(t, '2026-12-07');
    expect(w.location.id).toBe(b);
    expect(w.barbers.map((x) => x.id)).toEqual([t]);
    expect(w.days[2]!.closure).toEqual({
      first: '2026-12-09',
      last: '2026-12-09',
      reason: 'kiểm kê',
    });
    expect(w.days[0]!.openingHours).toEqual({ open: '08:00', close: '20:00' });
  });

  it('a location without barbers has 7 days and no barber', async () => {
    const b = await openLocation();
    const w = await week(b, '2026-12-07');
    expect(w.days).toHaveLength(7);
    expect(w.barbers).toEqual([]);
  });

  it('GA-10 barbers are sorted by name in Vietnamese order', async () => {
    const b = await openLocation();
    for (const name of ['Đức', 'Dũng', 'Ánh', 'an', 'Bảo', 'Ăn']) await barber(b, name);
    const w = await week(b, '2026-12-07');
    expect(w.barbers.map((x) => x.displayName)).toEqual(['an', 'Ánh', 'Ăn', 'Bảo', 'Dũng', 'Đức']);
  });

  it('week crossing a month/year boundary (28/12/2026 → 03/01/2027) has 7 days with correct weekdays', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await template(t, 5, '09:00', '12:00'); // Friday
    await exception(t, '2027-01-02', '10:00', '11:00');
    // Upper edge of the week: rows on Sunday 03/01/2027 only are shown; rows on the next Monday
    // 04/01 are not.
    await exception(t, '2027-01-03', '14:00', '15:00');
    await closure(b, '2027-01-03', '2027-01-03', 'Chủ Nhật');
    await timeOff(t, '2027-01-03', '2027-01-03');
    await exception(t, '2027-01-04', '16:00', '17:00');
    await closure(b, '2027-01-04', '2027-01-04', 'Thứ Hai sau');
    await timeOff(t, '2027-01-04', '2027-01-04');
    const w = await week(b, '2026-12-28');
    expect(w.weekEnd).toBe('2027-01-03');
    expect(w.days.map((d) => [d.date, d.weekday])).toEqual([
      ['2026-12-28', 1],
      ['2026-12-29', 2],
      ['2026-12-30', 3],
      ['2026-12-31', 4],
      ['2027-01-01', 5],
      ['2027-01-02', 6],
      ['2027-01-03', 7],
    ]);
    expect(dayOf(w, t, '2027-01-01').shifts).toEqual([shift('09:00', '12:00')]);
    expect(dayOf(w, t, '2027-01-02')).toMatchObject({
      shifts: [shift('10:00', '11:00')],
      exception: true,
    });
    expect(w.days[6]!.closure).toEqual({
      first: '2027-01-03',
      last: '2027-01-03',
      reason: 'Chủ Nhật',
    });
    expect(dayOf(w, t, '2027-01-03')).toEqual({
      date: '2027-01-03',
      shifts: [shift('14:00', '15:00')],
      exception: true,
      timeOff: { first: '2027-01-03', last: '2027-01-03' },
      off: 'closure',
    });
    expect(w.barbers[0]!.days.map((d) => d.date)).not.toContain('2027-01-04');
    expect(JSON.stringify(w)).not.toContain('2027-01-04');
    expect(JSON.stringify(w)).not.toContain('Thứ Hai sau');
    // Leap day: the week of 28/02/2028 holds 29/02.
    const leap = await week(b, '2028-02-28');
    expect(leap.days.map((d) => d.date)).toEqual([
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
      '2028-03-02',
      '2028-03-03',
      '2028-03-04',
      '2028-03-05',
    ]);
  });
});

describe('T032 versions (QĐ-G2-1)', () => {
  it('returns location.schedule_version and barber.schedule_version', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    const u = await barber(b, 'An');
    const first = await week(b, '2026-12-07');
    expect(first.location.scheduleVersion).toBe(await scheduleVersionOf('location', b));
    const { newVersion: locationVersion } = await setOpeningHours(
      owner,
      {
        locationId: b,
        weekday: 1,
        closed: false,
        open: '08:00',
        close: '21:00',
        expectedVersion: first.location.scheduleVersion,
      },
      ctx(),
    );
    const tWeek = first.barbers.find((x) => x.id === t)!;
    const { newVersion: barberVersion } = await saveTemplateDay(
      owner,
      {
        barberId: t,
        weekday: 1,
        shifts: [shift('09:00', '12:00')],
        expectedVersion: tWeek.scheduleVersion,
      },
      ctx(),
    );
    const w = await week(b, '2026-12-07');
    expect(w.location.scheduleVersion).toBe(locationVersion);
    expect(w.location.scheduleVersion).toBe(first.location.scheduleVersion + 1);
    expect(w.days[0]!.openingHours).toEqual({ open: '08:00', close: '21:00' });
    expect(w.barbers.find((x) => x.id === t)!.scheduleVersion).toBe(barberVersion);
    expect(w.barbers.find((x) => x.id === u)!.scheduleVersion).toBe(
      await scheduleVersionOf('barber', u),
    );
    // The versions read can be sent back as they are.
    await expect(
      saveTemplateDay(
        owner,
        {
          barberId: t,
          weekday: 2,
          shifts: [],
          expectedVersion: w.barbers.find((x) => x.id === t)!.scheduleVersion,
        },
        ctx(),
      ),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe('T032 permissions (FR-016, QĐ-G2-2, TM-03)', () => {
  it('manager of B1 reading B2 or a barber of B2 → 403; their own location and barber → ok', async () => {
    const b1 = await openLocation();
    const b2 = await openLocation();
    const t1 = await barber(b1, 'Minh');
    const t2 = await barber(b2, 'Minh');
    const m1 = manager(b1);
    for (const input of [
      { locationId: b2, weekStart: '2026-12-07' },
      { barberId: t2, weekStart: '2026-12-07' },
    ]) {
      const error = await rejected(getWeekSchedule(m1, input, read()));
      expect([error.code, error.status, error.message]).toEqual([
        'FORBIDDEN',
        403,
        FORBIDDEN_MESSAGE,
      ]);
    }
    expect(
      (await getWeekSchedule(m1, { locationId: b1, weekStart: '2026-12-07' }, read())).location.id,
    ).toBe(b1);
    expect(
      (await getWeekSchedule(m1, { barberId: t1, weekStart: '2026-12-07' }, read())).barbers.map(
        (x) => x.id,
      ),
    ).toEqual([t1]);
    // The owner reads both.
    expect((await week(b2, '2026-12-07')).location.id).toBe(b2);
  });

  it('null actor → 401, before validation and without any query', async () => {
    const b = await openLocation();
    spy.clear();
    for (const input of [
      { locationId: b, weekStart: '2026-12-07' },
      { locationId: MISSING_ROW_ID, weekStart: '2026-12-07' },
      { locationId: b, weekStart: '2026-12-08' },
    ]) {
      const error = await rejected(getWeekSchedule(null, input, { db: spy.client }));
      expect([error.code, error.status]).toEqual(['UNAUTHENTICATED', 401]);
    }
    expect(spy.statements).toEqual([]);
  });

  it('unknown location/barber id → 404 (also for a manager, before 403); not a UUID → 404', async () => {
    const b = await openLocation();
    for (const actor of [owner, manager(b)]) {
      for (const input of [
        { locationId: MISSING_ROW_ID, weekStart: '2026-12-07' },
        { barberId: MISSING_ROW_ID, weekStart: '2026-12-07' },
        { locationId: 'not-a-uuid', weekStart: '2026-12-07' },
        { barberId: "x' OR '1'='1", weekStart: '2026-12-07' },
        // A barber id given as a location id and the other way round.
        { locationId: await barber(b, `Thợ ${actor.role}`), weekStart: '2026-12-07' },
        { barberId: b, weekStart: '2026-12-07' },
      ]) {
        const error = await rejected(getWeekSchedule(actor, input, read()));
        expect([error.code, error.status], JSON.stringify(input)).toEqual(['NOT_FOUND', 404]);
      }
    }
  });

  it('C2 a barber deleted after the lookup (data read finds no row) → 404', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    // A client that answers the lookup with the barber's location and the data read with a
    // location without that barber (as after a concurrent deleteBarber).
    const empty = {
      location: { id: b, name: 'x', active: true, scheduleVersion: 1 },
      openingHours: [],
      locationClosures: [],
      barbers: [],
      shiftTemplates: [],
      shiftExceptions: [],
      barberTimeOff: [],
    };
    const fake = (dataRows: unknown[]) =>
      ({
        sql: {
          begin: async (_mode: string, fn: (sql: unknown) => Promise<unknown>) => {
            let n = 0;
            const sql = async () => {
              n += 1;
              if (n === 1) return []; // set_config
              if (n === 2) return [{ location_id: b }]; // lookup
              return dataRows;
            };
            return fn(sql);
          },
        },
      }) as unknown as DbClient;
    for (const [input, rows] of [
      [{ barberId: t, weekStart: '2026-12-07' }, [{ data: empty }]],
      [{ locationId: b, weekStart: '2026-12-07' }, []],
    ] as const) {
      const error = await rejected(getWeekSchedule(owner, input, { db: fake([...rows]) }));
      expect(error.code, JSON.stringify(input)).toBe('NOT_FOUND');
    }
    // Control: the same fake with a location row answers for the location form.
    const ok = await getWeekSchedule(
      owner,
      { locationId: b, weekStart: '2026-12-07' },
      {
        db: fake([{ data: empty }]),
      },
    );
    expect(ok.barbers).toEqual([]);
  });
});

describe('T032 input (VALIDATION_ERROR, no query)', () => {
  it('weekStart not a Monday → VALIDATION_ERROR "Ngày đầu tuần phải là Thứ Hai" (not normalized)', async () => {
    const b = await openLocation();
    spy.clear();
    for (const weekStart of ['2026-12-08', '2026-12-13', '2026-12-01', '2027-01-01']) {
      const error = await rejected(
        getWeekSchedule(owner, { locationId: b, weekStart }, { db: spy.client }),
      );
      expect([error.code, error.status, error.message], weekStart).toEqual([
        'VALIDATION_ERROR',
        422,
        WEEK_SCHEDULE_MESSAGES.weekStartNotMonday,
      ]);
    }
    expect(spy.statements).toEqual([]);
  });

  it('weekStart missing / not a real date / week past year 9999 → its message, no query', async () => {
    const b = await openLocation();
    spy.clear();
    const cases: [unknown, string][] = [
      [undefined, 'Thiếu ngày đầu tuần, hãy chọn tuần trên lịch'],
      [null, WEEK_SCHEDULE_MESSAGES.weekStartInvalid],
      ['', WEEK_SCHEDULE_MESSAGES.weekStartInvalid],
      ['2026-02-30', WEEK_SCHEDULE_MESSAGES.weekStartInvalid],
      ['07/12/2026', WEEK_SCHEDULE_MESSAGES.weekStartInvalid],
      ['2026-12-07T00:00', WEEK_SCHEDULE_MESSAGES.weekStartInvalid],
      [20261207, WEEK_SCHEDULE_MESSAGES.weekStartInvalid],
      ['9999-12-27', WEEK_SCHEDULE_MESSAGES.weekStartInvalid], // a Monday; Sunday would be 10000
    ];
    for (const [weekStart, message] of cases) {
      const input = weekStart === undefined ? { locationId: b } : { locationId: b, weekStart };
      const error = await rejected(getWeekSchedule(owner, input as never, { db: spy.client }));
      expect([error.code, error.message], String(weekStart)).toEqual(['VALIDATION_ERROR', message]);
    }
    expect(spy.statements).toEqual([]);
  });

  it('first and last Mondays of the calendar are read (0001-01-01, 9999-12-20)', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    await template(t, 7, '09:00', '12:00');
    const first = await week(b, '0001-01-01');
    expect(first.weekEnd).toBe('0001-01-07');
    const last = await week(b, '9999-12-20');
    expect(last.weekEnd).toBe('9999-12-26');
    expect(dayOf(last, t, '9999-12-26').shifts).toEqual([shift('09:00', '12:00')]);
  });

  it('form: neither id, both ids, an unknown key, a non-object → VALIDATION_ERROR, no query', async () => {
    const b = await openLocation();
    const t = await barber(b, 'Minh');
    spy.clear();
    const cases: [unknown, string][] = [
      [{ weekStart: '2026-12-07' }, LOCATION_MESSAGES.idRequired],
      [{ locationId: b, barberId: t, weekStart: '2026-12-07' }, INPUT_MESSAGES.unknownField],
      [
        { locationId: b, weekStart: '2026-12-07', weekEnd: '2026-12-13' },
        INPUT_MESSAGES.unknownField,
      ],
      [{ barberId: t, weekStart: '2026-12-07', days: 31 }, INPUT_MESSAGES.unknownField],
      [{ barberId: 42, weekStart: '2026-12-07' }, BARBER_MESSAGES.idInvalid],
      [{ locationId: [b], weekStart: '2026-12-07' }, LOCATION_MESSAGES.idInvalid],
      [null, INPUT_MESSAGES.invalidInput],
      ['x', INPUT_MESSAGES.invalidInput],
    ];
    for (const [input, message] of cases) {
      const error = await rejected(getWeekSchedule(owner, input as never, { db: spy.client }));
      expect([error.code, error.message], JSON.stringify(input)).toEqual([
        'VALIDATION_ERROR',
        message,
      ]);
    }
    expect(spy.statements).toEqual([]);
  });
});

describe('T032 queries and B-50 statement_timeout', () => {
  for (const size of [1, 4]) {
    it(`NFR-005 one data SELECT per call in a READ ONLY transaction with statement_timeout (${size} barber(s))`, async () => {
      const b = await openLocation();
      const ids: string[] = [];
      for (let i = 0; i < size; i += 1) {
        const t = await barber(b, `Thợ ${i}`);
        await template(t, 1, '09:00', '12:00');
        await exception(t, '2026-12-08', '09:00', '10:00');
        await timeOff(t, '2026-12-10', '2026-12-10');
        ids.push(t);
      }
      await closure(b, '2026-12-12', '2026-12-12', null);
      spy.clear();
      const w = await getWeekSchedule(
        owner,
        { locationId: b, weekStart: '2026-12-07' },
        { db: spy.client },
      );
      expect(w.barbers).toHaveLength(size);
      await getWeekSchedule(
        owner,
        { barberId: ids[0]!, weekStart: '2026-12-07' },
        { db: spy.client },
      );
      // Two calls: each is BEGIN, the timeout, the target lookup, one SELECT of the week, COMMIT.
      expect(spy.statements).toHaveLength(10);
      expect(spy.begins()).toBe(2);
      const [byLocation, byBarber] = [spy.statements.slice(0, 5), spy.statements.slice(5)];
      for (const call of [byLocation, byBarber]) {
        expect(call[0]).toMatch(/^begin read only$/i);
        expect(call[1]).toMatch(/^SELECT set_config\('statement_timeout', \$1, true\)$/);
        expect(call[3]).toMatch(/^SELECT json_build_object\(/);
        expect(call[4]).toMatch(/^commit$/i);
      }
      expect(byLocation[2]).toMatch(/^SELECT id AS location_id FROM location WHERE id = \$1$/);
      expect(byBarber[2]).toMatch(/^SELECT location_id FROM barber WHERE id = \$1$/);
      // SET LOCAL: the timeout does not stay on the pooled connection after the call.
      const [setting] = await spy.client.sql<{ statement_timeout: string }[]>`
        SHOW statement_timeout`;
      expect(setting?.statement_timeout).toBe('0');
    });
  }

  it('404 and 403 stop after the lookup (no data read, transaction rolled back)', async () => {
    const b1 = await openLocation();
    const b2 = await openLocation();
    spy.clear();
    await rejected(
      getWeekSchedule(
        owner,
        { locationId: MISSING_ROW_ID, weekStart: '2026-12-07' },
        { db: spy.client },
      ),
    );
    await rejected(
      getWeekSchedule(manager(b1), { locationId: b2, weekStart: '2026-12-07' }, { db: spy.client }),
    );
    expect(spy.statements).toHaveLength(8);
    for (const call of [spy.statements.slice(0, 4), spy.statements.slice(4)]) {
      expect(call[0]).toMatch(/^begin read only$/i);
      expect(call[2]).toMatch(/^SELECT id AS location_id FROM location/);
      expect(call[3]).toMatch(/^rollback$/i);
    }
    expect(spy.statements.some((s) => s.startsWith('SELECT json_build_object'))).toBe(false);
  });

  it('B-50 the timeout sent is STATEMENT_TIMEOUT_MS (5000 ms) by default, ctx.statementTimeoutMs in tests', async () => {
    const b = await openLocation();
    const sent: unknown[] = [];
    const client = db().client('runtime', {
      max: 1,
      debug: (_connection, query, parameters) => {
        if (query.includes("set_config('statement_timeout'")) sent.push(...parameters);
      },
    });
    const input = { locationId: b, weekStart: '2026-12-07' };
    await getWeekSchedule(owner, input, { db: client });
    await getWeekSchedule(owner, input, { db: client, statementTimeoutMs: 300 });
    expect(sent).toEqual(['5000ms', '300ms']);
  });

  it('B-50 statementTimeoutMs outside 1..5000 is refused before any query', async () => {
    const b = await openLocation();
    spy.clear();
    for (const value of [0, -1, 5001, 1.5, Number.NaN]) {
      await expect(
        getWeekSchedule(
          owner,
          { locationId: b, weekStart: '2026-12-07' },
          {
            db: spy.client,
            statementTimeoutMs: value,
          },
        ),
        String(value),
      ).rejects.toThrow(/statementTimeoutMs must be an integer from 1 to 5000/);
    }
    expect(spy.statements).toEqual([]);
  });

  it('B-50 a read blocked longer than statement_timeout → BUSY; the connection is left clean', async () => {
    const b = await openLocation();
    const one = db().client('runtime', { max: 1 });
    const input = { locationId: b, weekStart: '2026-12-07' };
    const started = Date.now();
    const got = await other.sql.begin(async (sql) => {
      // ACCESS EXCLUSIVE blocks even plain reads of shift_template until this transaction ends.
      await sql`LOCK TABLE shift_template IN ACCESS EXCLUSIVE MODE`;
      return outcomeOf(getWeekSchedule(owner, input, { db: one, statementTimeoutMs: 300 }));
    });
    const elapsed = Date.now() - started;
    expect(got.code).toBe('BUSY');
    expect(got.status).toBe(503);
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(3000);
    await expect(one.sql`SAVEPOINT left_open`).rejects.toMatchObject({ code: '25P01' });
    const [setting] = await one.sql<{ statement_timeout: string }[]>`SHOW statement_timeout`;
    expect(setting?.statement_timeout).toBe('0');
    await expect(getWeekSchedule(owner, input, { db: one })).resolves.toMatchObject({
      weekStart: '2026-12-07',
    });
  });
});
