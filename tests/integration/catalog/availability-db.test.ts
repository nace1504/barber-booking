// T030: loadScheduleData and eligibleBarbers on real Postgres (FR-014 through the database,
// FR-015 (1), FR-005 (1)(2)(3), FR-006 (3)-(6), FR-002 (8), FR-008 (5), FR-009 (1)(2)(3)(5),
// FR-011 (1)(2)(3), G-7, B-39, B-42, NFR-004, NFR-005, TM-17). The data is written through the
// service layer (T015-T028), as the screens will, then read back as F3/F4 will: eligibleBarbers
// first, then loadScheduleData → computeAvailability → possibleStarts (helper `startsFor`).
// "Today" of the writes is ctx.now = 01/12/2026 in Vietnam (a Tuesday); every day used is in
// December 2026: 07/12 and 14/12 are Mondays, 08/12, 15/12, 22/12 and 29/12 Tuesdays.
//
// The migrator client `other` (one connection) sets lock_timeout 5s first (B-38).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { toHHmm } from '../../../src/lib/time';
import {
  computeAvailability,
  isPreparedScheduleData,
  possibleStarts,
  prepareScheduleData,
  type ScheduleData,
} from '../../../src/server/catalog/availability';
import {
  addBarberTimeOff,
  addLocationClosure,
  createBarber,
  createLocation,
  createService,
  deleteException,
  deleteLocationClosure,
  listServices,
  saveException,
  saveTemplateDay,
  setBarberActive,
  setBarberServices,
  setLocationActive,
  setOpeningHours,
  setServiceActive,
  updateService,
} from '../../../src/server/catalog/index';
import {
  eligibleBarbers,
  loadScheduleData,
  MAX_SCHEDULE_RANGE_DAYS,
} from '../../../src/server/catalog/internal';
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy } from '../helpers/query-spy';
import { LOCATION_FIXTURE, MISSING_ROW_ID, TEST_OWNER, uniqueName } from '../write-ops/cases';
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

/** 10:00 on 01/12/2026 in Vietnam (Tuesday). */
const NOW = new Date('2026-12-01T03:00:00Z');
const ctx = () => ({ db: runtime, now: NOW });
const read = () => ({ db: runtime });
const owner = TEST_OWNER;

const DEC = (day: number) => `2026-12-${String(day).padStart(2, '0')}`;
const FIRST = DEC(1);
const LAST = DEC(31); // 31 days, the TM-17 maximum
const MON = 1;
const TUE = 2;

// --- writes through the service layer (versions read just before each write) ---

async function versionOf(table: 'location' | 'barber' | 'service', id: string, column: string) {
  const [row] = await other.sql<{ v: number }[]>`
    SELECT ${other.sql(column)} AS v FROM ${other.sql(table)} WHERE id = ${id}`;
  return row!.v;
}

/** An active location open 08:00-20:00 Monday to Saturday (Sunday closed) unless `hours` = []. */
async function newLocation(hours: readonly number[] = [1, 2, 3, 4, 5, 6]): Promise<string> {
  const { id } = await createLocation(
    owner,
    { name: uniqueName('Cơ sở'), address: LOCATION_FIXTURE.address, phone: LOCATION_FIXTURE.phone },
    ctx(),
  );
  for (const weekday of hours) {
    await setOpeningHours(
      owner,
      {
        locationId: id,
        weekday,
        closed: false,
        open: '08:00',
        close: '20:00',
        expectedVersion: await versionOf('location', id, 'schedule_version'),
      },
      ctx(),
    );
  }
  return id;
}

async function newService(durationMin = 60): Promise<string> {
  const { id } = await createService(
    owner,
    { name: uniqueName('Dịch vụ'), durationMin, priceVnd: 100_000 },
    ctx(),
  );
  return id;
}

async function newBarber(locationId: string, serviceIds: readonly string[] = []): Promise<string> {
  const { id } = await createBarber(owner, { locationId, displayName: uniqueName('Thợ') }, ctx());
  if (serviceIds.length > 0) await assign(id, serviceIds);
  return id;
}

async function assign(barberId: string, serviceIds: readonly string[]): Promise<void> {
  await setBarberServices(
    owner,
    {
      barberId,
      serviceIds: [...serviceIds],
      expectedVersion: await versionOf('barber', barberId, 'services_version'),
    },
    ctx(),
  );
}

const shifts = (...spans: string[]) =>
  spans.map((s) => {
    const [start = '', end = ''] = s.split('-');
    return { start, end };
  });

async function template(barberId: string, weekday: number, ...spans: string[]): Promise<void> {
  await saveTemplateDay(
    owner,
    {
      barberId,
      weekday,
      shifts: shifts(...spans),
      expectedVersion: await versionOf('barber', barberId, 'schedule_version'),
    },
    ctx(),
  );
}

async function exceptionOn(barberId: string, date: string, ...spans: string[]): Promise<void> {
  await saveException(
    owner,
    {
      barberId,
      date,
      shifts: shifts(...spans),
      expectedVersion: await versionOf('barber', barberId, 'schedule_version'),
    },
    ctx(),
  );
}

async function closure(locationId: string, from: string, to: string): Promise<string> {
  const { id } = await addLocationClosure(
    owner,
    {
      locationId,
      from,
      to,
      reason: 'sửa điện',
      expectedVersion: await versionOf('location', locationId, 'schedule_version'),
    },
    ctx(),
  );
  return id;
}

async function timeOff(barberId: string, from: string, to: string): Promise<void> {
  await addBarberTimeOff(
    owner,
    {
      barberId,
      from,
      to,
      expectedVersion: await versionOf('barber', barberId, 'schedule_version'),
    },
    ctx(),
  );
}

async function setActive(kind: 'location' | 'service' | 'barber', id: string, active: boolean) {
  const expectedVersion = await versionOf(kind, id, 'version');
  if (kind === 'location') {
    await setLocationActive(owner, { locationId: id, active, expectedVersion }, ctx());
  } else if (kind === 'service') {
    await setServiceActive(owner, { serviceId: id, active, expectedVersion }, ctx());
  } else {
    await setBarberActive(owner, { barberId: id, active, expectedVersion }, ctx());
  }
}

// --- reads as F3/F4 will do them ---

const show = (intervals: readonly { start: number; end: number }[]) =>
  intervals.map((i) => `${toHHmm(i.start)}-${toHHmm(i.end)}`);

async function availabilityOf(locationId: string, barberId: string, date: string) {
  const data = await loadScheduleData(locationId, FIRST, LAST, read());
  return show(computeAvailability(data, barberId, date));
}

/** Duration of a service as the database holds it now (NFR-004: no cache). */
async function durationOf(serviceId: string): Promise<number> {
  const service = (await listServices(owner, read())).find((s) => s.id === serviceId);
  return service!.durationMin;
}

/**
 * FR-014: possible starts of service S with barber T on `date`, "HH:mm". Empty when T is not
 * eligible for S (eligibleBarbers), else possibleStarts over the availability loaded from the DB.
 */
async function startsFor(
  locationId: string,
  serviceId: string,
  barberId: string,
  date: string,
): Promise<string[]> {
  if (!(await eligibleBarbers(locationId, serviceId, read())).includes(barberId)) return [];
  const data = await loadScheduleData(locationId, FIRST, LAST, read());
  return possibleStarts(computeAvailability(data, barberId, date), await durationOf(serviceId)).map(
    toHHmm,
  );
}

const sorted = (ids: readonly string[]) => [...ids].sort();

describe('T030 eligibleBarbers (FR-015 (1), FR-005, FR-006)', () => {
  it('FR-015 (1) T1 (S), T2 (S, inactive), T3 (no S), T4 in B2 (S) → {T1}', async () => {
    const s = await newService();
    const other = await newService();
    const b = await newLocation();
    const b2 = await newLocation();
    const t1 = await newBarber(b, [s]);
    const t2 = await newBarber(b, [s]);
    await setActive('barber', t2, false);
    await newBarber(b, [other]);
    await newBarber(b2, [s]);
    expect(await eligibleBarbers(b, s, read())).toEqual([t1]);
  });

  it('FR-005 (1)(2) assign/unassign changes eligibility', async () => {
    const s = await newService();
    const b = await newLocation();
    const t = await newBarber(b);
    expect(await eligibleBarbers(b, s, read())).toEqual([]);
    await assign(t, [s]);
    expect(await eligibleBarbers(b, s, read())).toEqual([t]);
    await assign(t, []);
    expect(await eligibleBarbers(b, s, read())).toEqual([]);
  });

  it('FR-005 (3) a barber with several services is eligible for each of them only', async () => {
    const s1 = await newService();
    const s2 = await newService();
    const s3 = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s1, s2]);
    expect(await eligibleBarbers(b, s1, read())).toEqual([t]);
    expect(await eligibleBarbers(b, s2, read())).toEqual([t]);
    expect(await eligibleBarbers(b, s3, read())).toEqual([]);
  });

  it('FR-006 (3)(4) deactivate S removes T from eligible, reactivate restores without reassign', async () => {
    const s = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s]);
    await setActive('service', s, false);
    expect(await eligibleBarbers(b, s, read())).toEqual([]);
    await setActive('service', s, true);
    expect(await eligibleBarbers(b, s, read())).toEqual([t]);
  });

  it('FR-006 (5)(6) deactivate/reactivate T', async () => {
    const s = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s]);
    const t2 = await newBarber(b, [s]);
    await setActive('barber', t, false);
    expect(await eligibleBarbers(b, s, read())).toEqual([t2]);
    await setActive('barber', t, true);
    expect(await eligibleBarbers(b, s, read())).toEqual(sorted([t, t2]));
  });

  it('inactive location → no eligible barbers; reactivated → eligible again', async () => {
    const s = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s]);
    await setActive('location', b, false);
    expect(await eligibleBarbers(b, s, read())).toEqual([]);
    await setActive('location', b, true);
    expect(await eligibleBarbers(b, s, read())).toEqual([t]);
  });

  it('several eligible barbers are returned sorted by id', async () => {
    const s = await newService();
    const b = await newLocation();
    const ids = [await newBarber(b, [s]), await newBarber(b, [s]), await newBarber(b, [s])];
    expect(await eligibleBarbers(b, s, read())).toEqual(sorted(ids));
  });

  it('unknown or malformed ids → [] (a malformed id sends no query)', async () => {
    const s = await newService();
    const b = await newLocation();
    await newBarber(b, [s]);
    expect(await eligibleBarbers(MISSING_ROW_ID, s, read())).toEqual([]);
    expect(await eligibleBarbers(b, MISSING_ROW_ID, read())).toEqual([]);
    const spy = querySpy(db());
    for (const [loc, svc] of [
      ['not-a-uuid', s],
      [b, "x' OR 1=1 --"],
      ['', ''],
    ] as const) {
      expect(await eligibleBarbers(loc, svc, { db: spy.client })).toEqual([]);
    }
    expect(spy.statements).toEqual([]);
  });
});

describe('T030 loadScheduleData → computeAvailability / possibleStarts (FR-014 through the DB)', () => {
  it('FR-014 (1) via DB equals the pure-function result for the same data', async () => {
    const b = await newLocation();
    const t1 = await newBarber(b);
    const t2 = await newBarber(b);
    const t3 = await newBarber(b);
    await setActive('barber', t3, false);
    await template(t1, MON, '08:00-12:00', '13:00-20:00');
    await template(t1, TUE, '08:00-09:00', '10:00-12:00', '12:00-14:00');
    await template(t2, MON, '09:00-17:00');
    await template(t3, MON, '08:00-20:00');
    await exceptionOn(t1, DEC(8), '14:00-18:00');
    await exceptionOn(t2, DEC(31), '08:00-10:00');
    await closure(b, DEC(16), DEC(17));
    await timeOff(t2, DEC(21), DEC(23));

    const data = await loadScheduleData(b, FIRST, LAST, read());
    // The rows as written (B-42 shape), independent of the database order.
    const expected: ScheduleData = {
      first: FIRST,
      last: LAST,
      openingHours: [1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        openMin: 480,
        closeMin: 1200,
      })),
      locationClosures: [{ first: DEC(16), last: DEC(17) }],
      barbers: [
        { id: t1, active: true },
        { id: t2, active: true },
        { id: t3, active: false },
      ],
      shiftTemplates: [
        { barberId: t1, weekday: MON, startMin: 480, endMin: 720 },
        { barberId: t1, weekday: MON, startMin: 780, endMin: 1200 },
        { barberId: t1, weekday: TUE, startMin: 480, endMin: 540 },
        { barberId: t1, weekday: TUE, startMin: 600, endMin: 720 },
        { barberId: t1, weekday: TUE, startMin: 720, endMin: 840 },
        { barberId: t2, weekday: MON, startMin: 540, endMin: 1020 },
        { barberId: t3, weekday: MON, startMin: 480, endMin: 1200 },
      ],
      shiftExceptions: [
        { barberId: t1, workDate: DEC(8), startMin: 840, endMin: 1080 },
        { barberId: t2, workDate: DEC(31), startMin: 480, endMin: 600 },
      ],
      barberTimeOff: [{ barberId: t2, first: DEC(21), last: DEC(23) }],
    };
    const byJson = <T>(list: readonly T[]) =>
      [...list].sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
    expect(data.first).toBe(FIRST);
    expect(data.last).toBe(LAST);
    for (const key of [
      'openingHours',
      'locationClosures',
      'barbers',
      'shiftTemplates',
      'shiftExceptions',
      'barberTimeOff',
    ] as const) {
      expect(byJson(data[key] as readonly unknown[]), key).toEqual(
        byJson(expected[key] as readonly unknown[]),
      );
    }

    const pure = prepareScheduleData(expected);
    let nonEmpty = 0;
    for (let day = 1; day <= 31; day += 1) {
      for (const barberId of [t1, t2, t3]) {
        const viaDb = computeAvailability(data, barberId, DEC(day));
        expect(viaDb, `${barberId} ${DEC(day)}`).toEqual(
          computeAvailability(pure, barberId, DEC(day)),
        );
        expect(viaDb).toEqual(computeAvailability(expected, barberId, DEC(day)));
        if (viaDb.length > 0) nonEmpty += 1;
      }
    }
    expect(nonEmpty).toBeGreaterThan(10);
    // Spec FR-014 (1): open 08-20, shifts 08-12 & 13-20 on Monday 07/12.
    expect(show(computeAvailability(data, t1, DEC(7)))).toEqual(['08:00-12:00', '13:00-20:00']);
    // Adjacent shifts joined (10-12 + 12-14).
    expect(show(computeAvailability(data, t1, DEC(15)))).toEqual(['08:00-09:00', '10:00-14:00']);
  });

  it('FR-009 (1) 4 next Tuesdays show both shifts', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    await template(t, TUE, '09:00-12:00', '13:00-18:00');
    for (const day of [8, 15, 22, 29]) {
      expect(await availabilityOf(b, t, DEC(day)), DEC(day)).toEqual([
        '09:00-12:00',
        '13:00-18:00',
      ]);
    }
    // Other weekdays have no template.
    expect(await availabilityOf(b, t, DEC(9))).toEqual([]);
  });

  it('FR-009 (2)(3) exception then delete', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    await template(t, TUE, '09:00-12:00', '13:00-18:00');
    await exceptionOn(t, DEC(8), '14:00-18:00');
    expect(await availabilityOf(b, t, DEC(8))).toEqual(['14:00-18:00']);
    expect(await availabilityOf(b, t, DEC(15))).toEqual(['09:00-12:00', '13:00-18:00']);
    await deleteException(
      owner,
      {
        barberId: t,
        date: DEC(8),
        expectedVersion: await versionOf('barber', t, 'schedule_version'),
      },
      ctx(),
    );
    expect(await availabilityOf(b, t, DEC(8))).toEqual(['09:00-12:00', '13:00-18:00']);
  });

  it('FR-011 (1)(2) location closure empties all barbers that day only, other locations unaffected, delete restores', async () => {
    const b = await newLocation();
    const b2 = await newLocation();
    const t1 = await newBarber(b);
    const t2 = await newBarber(b);
    const u = await newBarber(b2);
    for (const barber of [t1, t2, u]) await template(barber, MON, '08:00-12:00');
    const id = await closure(b, DEC(7), DEC(7));
    for (const barber of [t1, t2]) {
      expect(await availabilityOf(b, barber, DEC(7))).toEqual([]);
      expect(await availabilityOf(b, barber, DEC(14))).toEqual(['08:00-12:00']);
    }
    expect(await availabilityOf(b2, u, DEC(7))).toEqual(['08:00-12:00']);
    await deleteLocationClosure(
      owner,
      { closureId: id, expectedVersion: await versionOf('location', b, 'schedule_version') },
      ctx(),
    );
    for (const barber of [t1, t2]) {
      expect(await availabilityOf(b, barber, DEC(7))).toEqual(['08:00-12:00']);
    }
  });

  it('FR-011 (1) multi-day closure: first and last day empty, the day before and after unchanged', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    for (const weekday of [1, 2, 3, 4, 5]) await template(t, weekday, '08:00-12:00');
    await closure(b, DEC(8), DEC(10));
    expect(await availabilityOf(b, t, DEC(7))).toEqual(['08:00-12:00']);
    for (const day of [8, 9, 10]) expect(await availabilityOf(b, t, DEC(day))).toEqual([]);
    expect(await availabilityOf(b, t, DEC(11))).toEqual(['08:00-12:00']);
  });

  it('FR-011 (3) barber time off affects only that barber', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    const t2 = await newBarber(b);
    for (const barber of [t, t2]) {
      await template(barber, TUE, '08:00-12:00');
      await template(barber, 3, '08:00-12:00');
      await template(barber, 4, '08:00-12:00');
    }
    await timeOff(t, DEC(8), DEC(9));
    expect(await availabilityOf(b, t, DEC(8))).toEqual([]);
    expect(await availabilityOf(b, t, DEC(9))).toEqual([]);
    expect(await availabilityOf(b, t, DEC(10))).toEqual(['08:00-12:00']);
    expect(await availabilityOf(b, t2, DEC(8))).toEqual(['08:00-12:00']);
  });

  it('B-39 time off overlapping a closure: union of empty days', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    for (const weekday of [1, 2, 3, 4, 5]) await template(t, weekday, '08:00-12:00');
    await closure(b, DEC(8), DEC(9));
    await timeOff(t, DEC(9), DEC(10));
    for (const day of [8, 9, 10]) expect(await availabilityOf(b, t, DEC(day))).toEqual([]);
    expect(await availabilityOf(b, t, DEC(11))).toEqual(['08:00-12:00']);
  });

  it('G-7 exception on a closure day → empty (also an exception on a time off day)', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    await exceptionOn(t, DEC(8), '09:00-12:00');
    await exceptionOn(t, DEC(10), '09:00-12:00');
    await closure(b, DEC(8), DEC(8));
    await timeOff(t, DEC(10), DEC(10));
    expect(await availabilityOf(b, t, DEC(8))).toEqual([]);
    expect(await availabilityOf(b, t, DEC(10))).toEqual([]);
  });

  it('FR-008 (5) new location without opening hours → empty availability for all its barbers (qua DB)', async () => {
    const b = await newLocation([]);
    const t1 = await newBarber(b);
    const t2 = await newBarber(b);
    // No shift can be written either (D5: shifts lie inside opening hours), so only the hours
    // decide here.
    const data = await loadScheduleData(b, FIRST, LAST, read());
    expect(data.openingHours).toEqual([]);
    for (let day = 1; day <= 31; day += 1) {
      expect(computeAvailability(data, t1, DEC(day))).toEqual([]);
      expect(computeAvailability(data, t2, DEC(day))).toEqual([]);
    }
  });

  it('FR-009 (5) new barber without template → empty availability (qua DB)', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    const data = await loadScheduleData(b, FIRST, LAST, read());
    expect(data.barbers).toEqual([{ id: t, active: true }]);
    expect(data.shiftTemplates).toEqual([]);
    for (let day = 1; day <= 31; day += 1) {
      expect(computeAvailability(data, t, DEC(day))).toEqual([]);
    }
  });

  it('FR-014 possibleStarts empty when T not assigned S, S inactive, or T inactive', async () => {
    const s = await newService(60);
    const b = await newLocation();
    const t = await newBarber(b);
    await template(t, MON, '08:00-12:00');
    // Not assigned: no starts although T works that day.
    expect(await availabilityOf(b, t, DEC(7))).toEqual(['08:00-12:00']);
    expect(await startsFor(b, s, t, DEC(7))).toEqual([]);
    await assign(t, [s]);
    const all = ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00'];
    expect(await startsFor(b, s, t, DEC(7))).toEqual(all);
    await setActive('service', s, false);
    expect(await startsFor(b, s, t, DEC(7))).toEqual([]);
    await setActive('service', s, true);
    expect(await startsFor(b, s, t, DEC(7))).toEqual(all);
    await setActive('barber', t, false);
    expect(await startsFor(b, s, t, DEC(7))).toEqual([]);
    // Inactive T is also empty at the availability level (FR-014 (3)).
    expect(await availabilityOf(b, t, DEC(7))).toEqual([]);
    await setActive('barber', t, true);
    await setActive('location', b, false);
    expect(await startsFor(b, s, t, DEC(7))).toEqual([]);
  });

  it('FR-002 (8) duration 30 → 60 changes possibleStarts immediately (NFR-004)', async () => {
    const s = await newService(30);
    const b = await newLocation();
    const t = await newBarber(b, [s]);
    await template(t, MON, '08:00-10:00');
    expect(await startsFor(b, s, t, DEC(7))).toEqual(['08:00', '08:30', '09:00', '09:30']);
    const [row] = await other.sql<{ name: string; version: number }[]>`
      SELECT name, version FROM service WHERE id = ${s}`;
    await updateService(
      owner,
      {
        serviceId: s,
        name: row!.name,
        description: null,
        durationMin: 60,
        priceVnd: 100_000,
        expectedVersion: row!.version,
      },
      ctx(),
    );
    expect(await startsFor(b, s, t, DEC(7))).toEqual(['08:00', '08:30', '09:00']);
  });
});

describe('T030 loadScheduleData: range, ranges overlapping the edges, errors', () => {
  it('B-42 closures and time off overlapping the range are loaded whole ({first, last}, both ends included)', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    await closure(b, DEC(1), DEC(3)); // starts before `from` = 02/12
    await closure(b, DEC(10), DEC(12)); // ends after `to` = 10/12
    await closure(b, DEC(20), DEC(20)); // outside
    await timeOff(t, DEC(1), DEC(2)); // ends on `from`
    await timeOff(t, DEC(11), DEC(11)); // after `to`
    await exceptionOn(t, DEC(1), '09:00-10:00'); // before `from`
    await exceptionOn(t, DEC(10), '09:00-10:00'); // on `to`
    const data = await loadScheduleData(b, DEC(2), DEC(10), read());
    expect(data.locationClosures).toEqual([
      { first: DEC(1), last: DEC(3) },
      { first: DEC(10), last: DEC(12) },
    ]);
    expect(data.barberTimeOff).toEqual([{ barberId: t, first: DEC(1), last: DEC(2) }]);
    expect(data.shiftExceptions).toEqual([
      { barberId: t, workDate: DEC(10), startMin: 540, endMin: 600 },
    ]);
    expect(computeAvailability(data, t, DEC(2))).toEqual([]);
    expect(computeAvailability(data, t, DEC(3))).toEqual([]);
    expect(computeAvailability(data, t, DEC(10))).toEqual([]);
    expect(() => computeAvailability(data, t, DEC(11))).toThrow(RangeError);
  });

  it('B-42 ranges ending exactly on from - 1 are not loaded; a range starting on from is', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    await closure(b, DEC(2), DEC(4)); // ends on from - 1 (from = 05/12)
    await closure(b, DEC(5), DEC(5)); // starts on from
    await timeOff(t, DEC(3), DEC(4)); // ends on from - 1
    await exceptionOn(t, DEC(4), '09:00-10:00'); // from - 1
    const data = await loadScheduleData(b, DEC(5), DEC(12), read());
    expect(data.locationClosures).toEqual([{ first: DEC(5), last: DEC(5) }]);
    expect(data.barberTimeOff).toEqual([]);
    expect(data.shiftExceptions).toEqual([]);
  });

  it('the data of an inactive location is still loaded (eligibleBarbers filters it)', async () => {
    const b = await newLocation();
    const t = await newBarber(b);
    await template(t, MON, '08:00-12:00');
    await setActive('location', b, false);
    expect(await availabilityOf(b, t, DEC(7))).toEqual(['08:00-12:00']);
  });

  it('the result is frozen and indexed (B-44); the reason of a closure is never loaded', async () => {
    const b = await newLocation();
    await newBarber(b);
    await closure(b, DEC(7), DEC(7));
    const data = await loadScheduleData(b, FIRST, LAST, read());
    expect(Object.isFrozen(data)).toBe(true);
    expect(isPreparedScheduleData(data)).toBe(true); // B-44: indexed once, on load
    expect(Object.isFrozen(data.locationClosures)).toBe(true);
    expect(JSON.stringify(data)).not.toContain('sửa điện');
  });

  it(`TM-17 range of exactly ${MAX_SCHEDULE_RANGE_DAYS} days accepted, 32 rejected (no query)`, async () => {
    const b = await newLocation();
    expect(MAX_SCHEDULE_RANGE_DAYS).toBe(31);
    await expect(loadScheduleData(b, DEC(1), DEC(31), read())).resolves.toMatchObject({
      first: DEC(1),
      last: DEC(31),
    });
    // Across a month and a year: 15/12/2026 .. 14/01/2027 is 31 days.
    await expect(loadScheduleData(b, '2026-12-15', '2027-01-14', read())).resolves.toMatchObject({
      last: '2027-01-14',
    });
    // One day is accepted.
    await expect(loadScheduleData(b, DEC(5), DEC(5), read())).resolves.toMatchObject({
      first: DEC(5),
    });
    const spy = querySpy(db());
    for (const [from, to] of [
      [DEC(1), '2027-01-01'], // 32 days
      ['2026-12-15', '2027-01-15'], // 32 days across the year
      [DEC(1), '2027-12-01'],
      [DEC(10), DEC(9)], // from after to
      ['2026-02-30', '2026-03-01'], // not a real day
      [DEC(1), '2026-12-32'],
      ['01/12/2026', DEC(2)],
      ['', DEC(2)],
    ] as const) {
      await expect(
        loadScheduleData(b, from, to, { db: spy.client }),
        `${from}..${to}`,
      ).rejects.toThrow(RangeError);
    }
    expect(spy.statements).toEqual([]);
  });

  it('C2 unknown location → NOT_FOUND; malformed id → NOT_FOUND with no query', async () => {
    const missing = await outcomeOf(loadScheduleData(MISSING_ROW_ID, FIRST, LAST, read()));
    expect(missing.code).toBe('NOT_FOUND');
    const spy = querySpy(db());
    for (const id of ['not-a-uuid', "x' OR 1=1 --", '']) {
      const got = await outcomeOf(loadScheduleData(id, FIRST, LAST, { db: spy.client }));
      expect(got.code, id).toBe('NOT_FOUND');
      expect(got.error).toBeInstanceOf(AppError);
    }
    expect(spy.statements).toEqual([]);
  });
});

describe('T030 NFR-005 one read: statements sent per call (query spy)', () => {
  for (const size of [1, 3]) {
    it(`loadScheduleData sends exactly one statement, no BEGIN, with ${size} barber(s)`, async () => {
      const b = await newLocation();
      const barbers: string[] = [];
      for (let i = 0; i < size; i += 1) barbers.push(await newBarber(b));
      for (const t of barbers) {
        await template(t, MON, '08:00-12:00');
        await exceptionOn(t, DEC(8), '09:00-10:00');
        await timeOff(t, DEC(20), DEC(21));
      }
      await closure(b, DEC(15), DEC(15));
      const spy = querySpy(db());
      await spy.client.sql`SELECT 1`; // postgres.js may look up types on a new connection
      spy.clear();
      const data = await loadScheduleData(b, FIRST, LAST, { db: spy.client });
      expect(spy.statements).toHaveLength(1);
      expect(spy.begins()).toBe(0);
      expect(spy.statements[0]).toMatch(/^SELECT json_build_object\(/);
      expect(data.barbers).toHaveLength(size);
      expect(data.shiftExceptions).toHaveLength(size);
      expect(data.barberTimeOff).toHaveLength(size);
      // Computing the whole location over the range sends nothing more.
      spy.clear();
      for (let day = 1; day <= 31; day += 1) {
        for (const t of barbers) computeAvailability(data, t, DEC(day));
      }
      expect(spy.statements).toEqual([]);
    });
  }

  it('eligibleBarbers sends exactly one statement, no BEGIN', async () => {
    const s = await newService();
    const b = await newLocation();
    await newBarber(b, [s]);
    const spy = querySpy(db());
    await spy.client.sql`SELECT 1`;
    spy.clear();
    expect(await eligibleBarbers(b, s, { db: spy.client })).toHaveLength(1);
    expect(spy.statements).toHaveLength(1);
    expect(spy.begins()).toBe(0);
  });
});
