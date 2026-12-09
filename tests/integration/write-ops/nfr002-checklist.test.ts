// T033, NFR-002 (POLICIES P2): every constraint of FR-001..FR-016 (FR-013 moved to F3) has at least
// one row that sends a violating request straight to the service layer (no UI, no Server Action):
// the call must be rejected with the expected code (and HTTP status of the plan's error table) and
// the whole database must be unchanged (every table of the public schema, every column).
//
// EXPECTED_CONSTRAINT_IDS is written by hand from the spec: (a) the acceptance criteria that reject
// or forbid something, "FR-nnn (k)"; (b) the rules stated only in the description of an FR or in
// matrix D1, "FR-nnn (mô tả: ...)" (review T033); (c) the rejections added after G1 (B-27, TĐ-4).
// A missing id is red; a row with an id outside the list is red too.
//
// Not in the list (no request to reject, or not an F1 rule; see the report P4-T033.md):
// FR-001 (1)(4)(6), FR-002 (1)(3)(5)(7)(8), FR-003 (1)(2), FR-004 (1)(5)(6), FR-005 (1)(2), FR-006
// (visibility and reactivation, T016/T018/T020/T031), FR-007 (1)(3)(4) and "an entity that ever had
// an appointment can only be deactivated" (F3-5: F1 has no appointments), FR-008 (1)(5)(7),
// FR-009 (1)(2)(3)(5), FR-010 (3), FR-011 (1)(2)(3) and "a closure / time off wins over hours"
// (computation, T029), FR-012 (reads, T032), FR-014 (computation, T029), FR-015 (eligibility and
// customer list, T030/T031), FR-016 (4) (owner accepted). FR-016 (5) and the description's "customers
// do not see reasons, inactive state, the log" are a "never returned" rule of the public read, not a
// request to reject: public-catalog.test.ts (T031) checks the allowlisted DTO. "Same day" of
// FR-008/FR-010 is FR-008 (2) / FR-010 (1) (an end before the start is the only way to cross
// midnight). Plan-level rules that are not in the spec (closure overlap, text lengths, R7-3 keys)
// are tested by their task (T015-T028).
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { listWriteOps } from '../../../src/server/catalog/define-op';
import * as catalog from '../../../src/server/catalog/index';
import type { DbClient } from '../../../src/server/db/client';
import type { WriteContext } from '../../../src/server/db/tx';
import { AppError, ERROR_TABLE, type ErrorCode } from '../../../src/server/errors';
import { useFreshDb } from '../helpers/db';
import {
  insertBarberFixture,
  insertLocationFixture,
  insertServiceFixture,
  TEST_OWNER,
  uniqueName,
  WRITE_CASES,
  type WriteCase,
} from './cases';
import { OTHER_LOCATION_ID } from './fake-ops';
import { READ_CASES, readCaseTitle, type ReadCase } from './read-cases';

/**
 * Constraint ids, by hand from spec F1 (see the report P4-T033.md for the sentence of each). The
 * number in brackets is the acceptance criterion; "mô tả" names a rule of the FR description or of
 * matrix D1; TĐ-4 has two rejections, named by their rule.
 */
const EXPECTED_CONSTRAINT_IDS: readonly string[] = [
  'FR-001 (2)', // duplicate location name (case and edge spaces ignored)
  'FR-001 (3)', // a required field is missing
  'FR-001 (5)', // phone not a Vietnamese number
  'FR-001 (7)', // renaming a location to another location's name
  'FR-002 (2)', // duplicate service name
  'FR-002 (4)', // duration outside {30, 60, ..., 240}
  'FR-002 (6)', // price not a positive integer
  'FR-002 (mô tả: tên bắt buộc)', // "tên (bắt buộc ...)"
  'FR-003 (3)', // a manager or a customer opens the service log
  'FR-003 (4)', // editing or deleting a log entry
  'FR-004 (2)', // barber without a location, or in an inactive location
  'FR-004 (3)', // changing or adding the location of a barber
  'FR-004 (4)', // duplicate barber name in the location (inactive barbers included)
  'FR-004 (mô tả: tên hiển thị bắt buộc)', // "tên hiển thị (bắt buộc)"
  'FR-005 (3)', // assigning an inactive service
  'FR-007 (2)', // deleting a location that still has a barber (active or inactive)
  'FR-008 (2)', // opening after closing
  'FR-008 (3)', // opening hours not on 30-minute marks
  'FR-008 (4)', // two ranges for one weekday
  'FR-008 (6)', // new hours leave a template shift outside (D19)
  'FR-008 (8)', // new hours leave a future exception shift outside (D19)
  'FR-008 (9)', // D19 with two barbers: one message listing both
  'FR-008 (mô tả: Thứ Hai..Chủ Nhật)', // "cho từng thứ (Thứ Hai đến Chủ Nhật)"
  'FR-008 (mô tả: đóng cửa hoặc một khoảng)', // "mỗi thứ chọn một trong hai"
  'FR-009 (4)', // an exception with no shift
  'FR-009 (mô tả: Thứ Hai..Chủ Nhật)', // "mỗi thứ" of the weekly template
  'FR-010 (1)', // shift start not before end, or not on a 30-minute mark
  'FR-010 (2)', // overlapping shifts of one barber on one day
  'FR-010 (4)', // shift outside the opening hours (template or exception)
  'FR-010 (5)', // shift on a closed weekday
  'FR-011 (4)', // adding, editing or deleting a closure, time off or exception before today
  'FR-011 (mô tả: D7 ngày liên tiếp)', // "một hoặc nhiều ngày liên tiếp": from after to
  'FR-016 (1)', // a manager acting on another location
  'FR-016 (2)', // a manager creating, editing, deactivating, deleting a location or a service
  'FR-016 (3)', // any write without signing in
  'FR-016 (mô tả, D1: đọc cơ sở khác)', // "chỉ thao tác trên dữ liệu của cơ sở đó"; D1 "Xem ..."
  'FR-016 (mô tả, D1: đọc quản trị khi chưa đăng nhập)', // "Khách chỉ đọc được danh sách dành cho khách"
  'B-27', // a date after today + 365 days (exception, closure, time off; add and edit)
  'TĐ-4 (end before today)', // editing an ongoing range so that it ends before today
  'TĐ-4 (new start before today)', // moving the start of a range to a day before today
];

/** "Today" of the hand-written rows: 10/12/2026 10:00 in Vietnam (FR-011 (4) example). */
const NOW = new Date('2026-12-10T03:00:00Z');
const DAY = {
  pastMonday: '2026-12-07',
  yesterday: '2026-12-09',
  ongoingFrom: '2026-12-08',
  ongoingTo: '2026-12-12',
  nextMonday: '2026-12-14',
  freeFrom: '2026-12-20',
  freeTo: '2026-12-22',
  /** A Sunday (closed in every scene). */
  nextSunday: '2026-12-13',
  /** today + 366 (today + 365 = 2027-12-10 is the last day accepted, B-27). */
  tooFar: '2027-12-11',
} as const;

type Expected = ErrorCode | `pg:${string}`;
type Ctx = WriteContext & { db: DbClient };
type Call = (ctx: Ctx, actor: Actor | null, input: unknown) => Promise<unknown>;

interface ConstraintRow<F = unknown> {
  /** One of EXPECTED_CONSTRAINT_IDS. */
  readonly id: string;
  /** What the row violates; `${id} ${label}` is the test title (unique). */
  readonly label: string;
  /** Exported service-layer function called (catalog barrel), or what is called instead. */
  readonly op: string;
  setup(db: DbClient): Promise<F>;
  violatingInput(fixture: F): unknown;
  readonly expectedCode: Expected;
  /** Part of the Vietnamese message that names the reason (hand-written rows). */
  readonly message?: RegExp | ((fixture: F) => RegExp);
  /** Caller; default the owner. */
  actor?(fixture: F): Actor | null;
  /** Use the database clock instead of NOW (rows built from cases.ts, whose dates follow it). */
  readonly realClock?: boolean;
  /** Overrides the default call `catalog[op](actor, input, ctx)`. */
  readonly call?: Call;
  /**
   * The violating input without its violation (rows rejecting an extra key): run after the
   * rejection, it must be accepted, so the key alone caused the rejection (review T033).
   */
  acceptedInput?(fixture: F): unknown;
}

function row<F>(r: ConstraintRow<F>): ConstraintRow {
  return r as ConstraintRow;
}

function manager(locationId: string): Actor {
  return {
    userId: `00000000-0000-4000-8000-${locationId.slice(-12)}`,
    displayName: 'Quản lý (test)',
    role: 'manager',
    locationId,
  };
}

/** Calls the exported function `op` of the catalog barrel; red when it is not one. */
function callOp(op: string): Call {
  const fn = (catalog as unknown as Record<string, unknown>)[op];
  if (typeof fn !== 'function') throw new Error(`NFR-002: ${op} is not exported by the catalog`);
  return (ctx, actor, input) =>
    (fn as (a: Actor | null, i: unknown, c: Ctx) => Promise<unknown>)(actor, input, ctx);
}

// --- Fixtures (migrator client) -----------------------------------------------------------------

const MON = 1;
const SUN = 7;
const min = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

type Scene = {
  locationId: string;
  barberId: string;
  barberName: string;
  closureId: string;
  timeOffId: string;
};

/**
 * A location open on Monday `open`-`close` (other days closed) with one barber, a Monday template
 * shift, an exception on `exceptionDate`, a closure and a time off on the given ranges. Versions 1.
 */
async function scene(
  db: DbClient,
  o: {
    hours?: [string, string];
    template?: [string, string];
    exception?: { date: string; shift: [string, string] };
    closure?: [string, string];
    timeOff?: [string, string];
  } = {},
): Promise<Scene> {
  const f = await insertBarberFixture(db);
  const [open, close] = o.hours ?? ['08:00', '20:00'];
  await db.sql`
    INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
    VALUES (${f.locationId}, ${MON}, ${min(open)}, ${min(close)})`;
  if (o.template) {
    await db.sql`
      INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
      VALUES (${f.barberId}, ${MON}, ${min(o.template[0])}, ${min(o.template[1])})`;
  }
  if (o.exception) {
    await db.sql`
      INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
      VALUES (${f.barberId}, ${o.exception.date}, ${min(o.exception.shift[0])},
              ${min(o.exception.shift[1])})`;
  }
  const [first, last] = o.closure ?? [DAY.ongoingFrom, DAY.ongoingTo];
  const [closure] = await db.sql<{ id: string }[]>`
    INSERT INTO location_closure (location_id, days, reason)
    VALUES (${f.locationId}, daterange(${first}::date, ${last}::date, '[]'), 'Sửa điện')
    RETURNING id`;
  const [from, to] = o.timeOff ?? [DAY.ongoingFrom, DAY.ongoingTo];
  const [timeOff] = await db.sql<{ id: string }[]>`
    INSERT INTO barber_time_off (barber_id, days)
    VALUES (${f.barberId}, daterange(${from}::date, ${to}::date, '[]'))
    RETURNING id`;
  return {
    locationId: f.locationId,
    barberId: f.barberId,
    barberName: f.name,
    closureId: closure!.id,
    timeOffId: timeOff!.id,
  };
}

const ENDED: [string, string] = [DAY.ongoingFrom, DAY.yesterday];

/** Two locations; `name` of the second, with an ASCII capital so that case folding is plain. */
async function twoLocations(db: DbClient) {
  const a = await insertLocationFixture(db);
  const name = uniqueName('Cơ sở Quận');
  const [b] = await db.sql<{ id: string }[]>`
    INSERT INTO location (name, address, phone)
    VALUES (${name}, 'Số 1 Đường Lê Lợi', '0281234567') RETURNING id`;
  return { a, b: { locationId: b!.id, name } };
}

async function serviceNamed(db: DbClient, name: string, active = true) {
  const [s] = await db.sql<{ id: string }[]>`
    INSERT INTO service (name, duration_min, price_vnd, active)
    VALUES (${name}, 30, 100000, ${active}) RETURNING id`;
  return s!.id;
}

const locationInput = (o: Record<string, unknown> = {}) => ({
  name: uniqueName('Cơ sở'),
  address: 'Số 1 Đường Lê Lợi',
  phone: '0901234567',
  ...o,
});
const serviceInput = (o: Record<string, unknown> = {}) => ({
  name: uniqueName('Dịch vụ'),
  durationMin: 30,
  priceVnd: 100_000,
  ...o,
});
const updateServiceInput = (serviceId: string, name: string, o: Record<string, unknown> = {}) => ({
  serviceId,
  name,
  description: null,
  durationMin: 30,
  priceVnd: 100_000,
  expectedVersion: 1,
  ...o,
});
const hours = (locationId: string, open: string, close: string) => ({
  locationId,
  weekday: MON,
  closed: false,
  open,
  close,
  expectedVersion: 1,
});
const template = (barberId: string, shifts: [string, string][], weekday = MON) => ({
  barberId,
  weekday,
  shifts: shifts.map(([start, end]) => ({ start, end })),
  expectedVersion: 1,
});
const exception = (barberId: string, date: string, shifts: [string, string][]) => ({
  barberId,
  date,
  shifts: shifts.map(([start, end]) => ({ start, end })),
  expectedVersion: 1,
});

// Message fragments (spec wording or the field named, NFR-001).
const MSG = {
  locationNameTaken: /^Tên cơ sở đã tồn tại/,
  serviceNameTaken: /^Tên dịch vụ đã tồn tại/,
  barberNameTaken: /^Tên thợ đã tồn tại ở cơ sở này/,
  unknownField: /^Dữ liệu gửi lên có trường không được phép$/,
  forbidden: /không có quyền/,
  signIn: /đăng nhập/,
  /** Exceptions (shifts.ts): "Không thể thay đổi ngoại lệ của ngày đã qua (...)". */
  exceptionPast:
    /^Không thể thay đổi ngoại lệ của ngày đã qua \(07\/12\/2026\)\. Hãy chọn ngày từ hôm nay \(10\/12\/2026\) trở đi$/,
  /** Closures and time off: the new range starts before today. */
  rangePastStart:
    /^Không thể khai báo ngày nghỉ bắt đầu từ ngày đã qua \(09\/12\/2026\)\. Hãy chọn ngày bắt đầu từ hôm nay \(10\/12\/2026\) trở đi$/,
  /** Closures and time off: the stored range ended before today. */
  rangeEnded:
    /đã kết thúc nên không thể sửa hoặc xóa\. Chỉ sửa, xóa được ngày nghỉ còn kéo dài tới hôm nay \(10\/12\/2026\) trở đi$/,
  shiftOverlap: /^Ca làm việc bị trùng với ca khác/,
  nameRequired: /^Tên không được để trống/,
  fromAfterTo: /^Ngày bắt đầu nghỉ phải trước hoặc trùng ngày kết thúc nghỉ/,
  weekday: /^Thứ trong tuần không hợp lệ \(từ Thứ Hai đến Chủ Nhật\)$/,
  phone: /số điện thoại/i,
  address: /địa chỉ/i,
  duration: /30 phút/i,
  price: /giá/i,
  tooFar: /365 ngày tới/,
  endBeforeToday: /^Ngày kết thúc nghỉ không thể trước hôm nay \(10\/12\/2026\)/,
};

// --- Hand-written rows ---------------------------------------------------------------------------

const HAND_ROWS: readonly ConstraintRow[] = [
  // FR-001
  row({
    id: 'FR-001 (2)',
    label: 'createLocation " cơ sở quận n " when "Cơ sở Quận n" exists',
    op: 'createLocation',
    setup: twoLocations,
    violatingInput: (f) => locationInput({ name: `  ${f.b.name.toLowerCase()} ` }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.locationNameTaken,
  }),
  ...(['name', 'phone'] as const).map((field) =>
    row({
      id: 'FR-001 (3)',
      label: `createLocation without ${field}`,
      op: 'createLocation',
      setup: async () => ({}),
      violatingInput: () => {
        const input: Record<string, unknown> = locationInput();
        delete input[field];
        return input;
      },
      expectedCode: 'VALIDATION_ERROR',
      message: field === 'name' ? MSG.nameRequired : MSG.phone,
    }),
  ),
  row({
    id: 'FR-001 (3)',
    label: 'createLocation without address',
    op: 'createLocation',
    setup: async () => ({}),
    violatingInput: () => {
      const input: Record<string, unknown> = locationInput();
      delete input.address;
      return input;
    },
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.address,
  }),
  row({
    id: 'FR-001 (3)',
    label: 'updateLocation with an empty address',
    op: 'updateLocation',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => ({
      ...locationInput({ name: f.name, address: '   ' }),
      locationId: f.locationId,
      expectedVersion: 1,
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.address,
  }),
  row({
    id: 'FR-001 (5)',
    label: 'createLocation with phone "12345"',
    op: 'createLocation',
    setup: async () => ({}),
    violatingInput: () => locationInput({ phone: '12345' }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.phone,
  }),
  row({
    id: 'FR-001 (5)',
    label: 'updateLocation with phone "abcdefghij"',
    op: 'updateLocation',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => ({
      ...locationInput({ name: f.name, phone: 'abcdefghij' }),
      locationId: f.locationId,
      expectedVersion: 1,
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.phone,
  }),
  row({
    id: 'FR-001 (7)',
    label: "updateLocation renames A to B's name",
    op: 'updateLocation',
    setup: twoLocations,
    violatingInput: (f) => ({
      ...locationInput({ name: f.b.name.toLowerCase() }),
      locationId: f.a.locationId,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.locationNameTaken,
  }),
  // FR-002
  row({
    id: 'FR-002 (2)',
    label: 'createService "cắt tóc nam n" when "Cắt tóc nam n" exists',
    op: 'createService',
    setup: async (db) => {
      const name = uniqueName('Cắt tóc nam');
      await serviceNamed(db, name);
      return name;
    },
    violatingInput: (name) => serviceInput({ name: ` ${name.toLowerCase()}  ` }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.serviceNameTaken,
  }),
  row({
    id: 'FR-002 (2)',
    label: 'updateService renames to the name of another service',
    op: 'updateService',
    setup: async (db) => ({
      taken: (await insertServiceFixture(db)).name,
      own: await insertServiceFixture(db),
    }),
    violatingInput: (f) => updateServiceInput(f.own.serviceId, f.taken.toLowerCase()),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.serviceNameTaken,
  }),
  ...([0, -30, 45, 270, 60.5, undefined] as const).map((durationMin) =>
    row({
      id: 'FR-002 (4)',
      label: `createService with duration ${durationMin ?? '(missing)'}`,
      op: 'createService',
      setup: async () => ({}),
      violatingInput: () => serviceInput({ durationMin }),
      expectedCode: 'VALIDATION_ERROR',
      message: MSG.duration,
    }),
  ),
  row({
    id: 'FR-002 (4)',
    label: 'updateService with duration 15',
    op: 'updateService',
    setup: (db) => insertServiceFixture(db),
    violatingInput: (f) => updateServiceInput(f.serviceId, f.name, { durationMin: 15 }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.duration,
  }),
  ...([0, 100_000.5, 'abc', 'từ 200000', undefined] as const).map((priceVnd) =>
    row({
      id: 'FR-002 (6)',
      label: `createService with price ${priceVnd ?? '(missing)'}`,
      op: 'createService',
      setup: async () => ({}),
      violatingInput: () => serviceInput({ priceVnd }),
      expectedCode: 'VALIDATION_ERROR',
      message: MSG.price,
    }),
  ),
  row({
    id: 'FR-002 (6)',
    label: 'updateService with price -1',
    op: 'updateService',
    setup: (db) => insertServiceFixture(db),
    violatingInput: (f) => updateServiceInput(f.serviceId, f.name, { priceVnd: -1 }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.price,
  }),
  // FR-003
  row({
    id: 'FR-003 (3)',
    label: 'listServiceAudit as a manager',
    op: 'listServiceAudit',
    setup: (db) => insertServiceFixture(db),
    actor: () => manager(OTHER_LOCATION_ID),
    violatingInput: (f) => ({ serviceId: f.serviceId }),
    expectedCode: 'FORBIDDEN',
    message: /không có quyền/,
  }),
  row({
    id: 'FR-003 (3)',
    label: 'listServiceAudit without signing in (customer)',
    op: 'listServiceAudit',
    setup: (db) => insertServiceFixture(db),
    actor: () => null,
    violatingInput: (f) => ({ serviceId: f.serviceId }),
    expectedCode: 'UNAUTHENTICATED',
    message: /đăng nhập/,
  }),
  // The service layer has no function that edits the log (vc14-registry pins the exact list of
  // write ops), so the most direct request left is the application's database role itself.
  ...(['UPDATE', 'DELETE'] as const).map((statement) =>
    row({
      id: 'FR-003 (4)',
      label: `${statement} of a service_audit entry by app_runtime`,
      op: 'service_audit (app_runtime role; no service function edits the log)',
      setup: async (db) => {
        const s = await insertServiceFixture(db);
        const [entry] = await db.sql<{ id: string }[]>`
          INSERT INTO service_audit
            (service_id, service_name, action, changes, actor_user_id, actor_name)
          VALUES (${s.serviceId}, ${s.name}, 'create', '{}'::jsonb, ${TEST_OWNER.userId}, 'Chủ')
          RETURNING id`;
        return entry!.id;
      },
      violatingInput: (id) => id,
      call: async (ctx, _actor, id) =>
        statement === 'UPDATE'
          ? ctx.db.sql`UPDATE service_audit SET actor_name = 'x' WHERE id = ${id as string}`
          : ctx.db.sql`DELETE FROM service_audit WHERE id = ${id as string}`,
      expectedCode: 'pg:42501',
    }),
  ),
  // FR-004
  row({
    id: 'FR-004 (2)',
    label: 'createBarber without a location',
    op: 'createBarber',
    setup: async () => ({}),
    violatingInput: () => ({ displayName: 'Minh' }),
    expectedCode: 'VALIDATION_ERROR',
    message: /^Chưa chọn cơ sở cho thợ$/,
  }),
  row({
    id: 'FR-004 (2)',
    label: 'createBarber in an inactive location',
    op: 'createBarber',
    setup: async (db) => {
      const f = await insertLocationFixture(db);
      await db.sql`UPDATE location SET active = false WHERE id = ${f.locationId}`;
      return f;
    },
    violatingInput: (f) => ({ locationId: f.locationId, displayName: 'Minh' }),
    expectedCode: 'RULE_VIOLATION',
    message: /^Cơ sở đang ngừng hoạt động, hãy kích hoạt lại cơ sở trước khi thêm thợ$/,
  }),
  row({
    id: 'FR-004 (3)',
    label: 'renameBarber with a locationId of another location',
    op: 'renameBarber',
    setup: async (db) => ({
      barber: await insertBarberFixture(db),
      other: await insertLocationFixture(db),
    }),
    violatingInput: (f) => ({
      barberId: f.barber.barberId,
      displayName: f.barber.name,
      locationId: f.other.locationId,
      expectedVersion: 1,
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.unknownField,
    // The same input without locationId: the stored name again, a no-op that is accepted.
    acceptedInput: (f) => ({
      barberId: f.barber.barberId,
      displayName: f.barber.name,
      expectedVersion: 1,
    }),
  }),
  row({
    id: 'FR-004 (3)',
    label: 'setBarberActive with a locationId of another location',
    op: 'setBarberActive',
    setup: async (db) => ({
      barber: await insertBarberFixture(db),
      other: await insertLocationFixture(db),
    }),
    violatingInput: (f) => ({
      barberId: f.barber.barberId,
      active: true,
      locationId: f.other.locationId,
      expectedVersion: 1,
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.unknownField,
    acceptedInput: (f) => ({ barberId: f.barber.barberId, active: true, expectedVersion: 1 }),
  }),
  row({
    id: 'FR-004 (4)',
    label: 'createBarber "minh n" when "Minh n" exists in the location',
    op: 'createBarber',
    setup: (db) => insertBarberFixture(db, 'Minh'),
    violatingInput: (f) => ({ locationId: f.locationId, displayName: f.name.toLowerCase() }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.barberNameTaken,
  }),
  row({
    id: 'FR-004 (4)',
    label: 'renameBarber to the name of an inactive barber of the location',
    op: 'renameBarber',
    setup: async (db) => {
      const taken = await insertBarberFixture(db, 'Minh');
      await db.sql`UPDATE barber SET active = false WHERE id = ${taken.barberId}`;
      const [own] = await db.sql<{ id: string }[]>`
        INSERT INTO barber (location_id, display_name)
        VALUES (${taken.locationId}, ${uniqueName('Thợ')}) RETURNING id`;
      return { taken, ownId: own!.id };
    },
    violatingInput: (f) => ({
      barberId: f.ownId,
      displayName: f.taken.name.toLowerCase(),
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.barberNameTaken,
  }),
  // FR-005
  row({
    id: 'FR-005 (3)',
    label: 'setBarberServices with an inactive service',
    op: 'setBarberServices',
    setup: async (db) => ({
      barber: await insertBarberFixture(db),
      serviceId: await serviceNamed(db, uniqueName('Nhuộm'), false),
    }),
    violatingInput: (f) => ({
      barberId: f.barber.barberId,
      serviceIds: [f.serviceId],
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: /ngừng/i,
  }),
  // FR-007
  row({
    id: 'FR-007 (2)',
    label: 'deleteLocation with an inactive barber',
    op: 'deleteLocation',
    setup: async (db) => {
      const f = await insertBarberFixture(db);
      await db.sql`UPDATE barber SET active = false WHERE id = ${f.barberId}`;
      return f;
    },
    violatingInput: (f) => ({ locationId: f.locationId, expectedVersion: 1 }),
    expectedCode: 'RULE_VIOLATION',
    message: /xóa thợ/i,
  }),
  // FR-008
  row({
    id: 'FR-008 (2)',
    label: 'setOpeningHours open 20:00, close 08:00',
    op: 'setOpeningHours',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => hours(f.locationId, '20:00', '08:00'),
    expectedCode: 'VALIDATION_ERROR',
    message: /Giờ mở cửa phải sớm hơn giờ đóng cửa/,
  }),
  row({
    id: 'FR-008 (3)',
    label: 'setOpeningHours open 08:15',
    op: 'setOpeningHours',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => hours(f.locationId, '08:15', '20:00'),
    expectedCode: 'VALIDATION_ERROR',
    message: /Giờ mở cửa .*mốc 30 phút/,
  }),
  row({
    id: 'FR-008 (3)',
    label: 'setOpeningHours close 20:45',
    op: 'setOpeningHours',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => hours(f.locationId, '08:00', '20:45'),
    expectedCode: 'VALIDATION_ERROR',
    message: /Giờ đóng cửa .*mốc 30 phút/,
  }),
  row({
    id: 'FR-008 (4)',
    label: 'setOpeningHours with two ranges 08:00-12:00 and 13:00-20:00',
    op: 'setOpeningHours',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => ({
      ...hours(f.locationId, '08:00', '12:00'),
      open: ['08:00', '13:00'],
      close: ['12:00', '20:00'],
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: /Giờ mở cửa phải có dạng HH:mm/,
  }),
  row({
    id: 'FR-008 (4)',
    label: 'setOpeningHours with a second range under another key',
    op: 'setOpeningHours',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => ({
      ...hours(f.locationId, '08:00', '12:00'),
      ranges: [{ open: '13:00', close: '20:00' }],
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.unknownField,
    acceptedInput: (f) => hours(f.locationId, '08:00', '12:00'),
  }),
  row({
    id: 'FR-008 (6)',
    label: 'setOpeningHours Monday 09:00-20:00 with a template shift 08:00-12:00',
    op: 'setOpeningHours',
    setup: (db) => scene(db, { template: ['08:00', '12:00'] }),
    violatingInput: (f) => hours(f.locationId, '09:00', '20:00'),
    expectedCode: 'RULE_VIOLATION',
    message: /Thứ Hai, 08:00-12:00/,
  }),
  row({
    id: 'FR-008 (8)',
    label: 'setOpeningHours close 19:00 with an exception 19:00-20:00 on 14/12/2026',
    op: 'setOpeningHours',
    setup: (db) => scene(db, { exception: { date: DAY.nextMonday, shift: ['19:00', '20:00'] } }),
    violatingInput: (f) => hours(f.locationId, '08:00', '19:00'),
    expectedCode: 'RULE_VIOLATION',
    message: /14\/12\/2026, 19:00-20:00/,
  }),
  row({
    id: 'FR-008 (9)',
    label: 'setOpeningHours with shifts of two barbers outside: one message lists both',
    op: 'setOpeningHours',
    setup: async (db) => {
      const f = await scene(db, { template: ['08:00', '12:00'] });
      const second = uniqueName('Thợ hai');
      const [b] = await db.sql<{ id: string }[]>`
        INSERT INTO barber (location_id, display_name) VALUES (${f.locationId}, ${second})
        RETURNING id`;
      await db.sql`
        INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
        VALUES (${b!.id}, ${MON}, ${min('08:00')}, ${min('10:00')})`;
      return { ...f, second };
    },
    violatingInput: (f) => hours(f.locationId, '09:00', '20:00'),
    expectedCode: 'RULE_VIOLATION',
    // Both barbers in the one message (names have no regex metacharacter).
    message: (f) =>
      new RegExp(`${f.barberName}, Thứ Hai, 08:00-12:00.*${f.second}, Thứ Hai, 08:00-10:00`),
  }),
  // FR-009
  row({
    id: 'FR-009 (4)',
    label: 'saveException with no shift',
    op: 'saveException',
    setup: (db) => scene(db),
    violatingInput: (f) => exception(f.barberId, DAY.nextMonday, []),
    expectedCode: 'VALIDATION_ERROR',
    message: /Ngoại lệ phải có ít nhất một ca/,
  }),
  // FR-010
  row({
    id: 'FR-010 (1)',
    label: 'saveTemplateDay shift 17:00-09:00',
    op: 'saveTemplateDay',
    setup: (db) => scene(db),
    violatingInput: (f) => template(f.barberId, [['17:00', '09:00']]),
    expectedCode: 'VALIDATION_ERROR',
    message: /Giờ bắt đầu ca phải sớm hơn giờ kết thúc ca/,
  }),
  row({
    id: 'FR-010 (1)',
    label: 'saveException shift 09:15-12:00',
    op: 'saveException',
    setup: (db) => scene(db),
    violatingInput: (f) => exception(f.barberId, DAY.nextMonday, [['09:15', '12:00']]),
    expectedCode: 'VALIDATION_ERROR',
    message: /Giờ bắt đầu ca .*mốc 30 phút/,
  }),
  row({
    id: 'FR-010 (2)',
    label: 'saveTemplateDay 09:00-12:00 and 11:00-15:00',
    op: 'saveTemplateDay',
    setup: (db) => scene(db, { template: ['09:00', '12:00'] }),
    violatingInput: (f) =>
      template(f.barberId, [
        ['09:00', '12:00'],
        ['11:00', '15:00'],
      ]),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.shiftOverlap,
  }),
  row({
    id: 'FR-010 (2)',
    label: 'saveException 09:00-12:00 and 11:00-15:00',
    op: 'saveException',
    setup: (db) => scene(db),
    violatingInput: (f) =>
      exception(f.barberId, DAY.nextMonday, [
        ['09:00', '12:00'],
        ['11:00', '15:00'],
      ]),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.shiftOverlap,
  }),
  row({
    id: 'FR-010 (4)',
    label: 'saveTemplateDay Monday 07:00-12:00, open 08:00-20:00',
    op: 'saveTemplateDay',
    setup: (db) => scene(db),
    violatingInput: (f) => template(f.barberId, [['07:00', '12:00']]),
    expectedCode: 'RULE_VIOLATION',
    message: /08:00-20:00/,
  }),
  row({
    id: 'FR-010 (4)',
    label: 'saveException Monday 14/12/2026 07:00-12:00, open 08:00-20:00',
    op: 'saveException',
    setup: (db) => scene(db),
    violatingInput: (f) => exception(f.barberId, DAY.nextMonday, [['07:00', '12:00']]),
    expectedCode: 'RULE_VIOLATION',
    message: /08:00-20:00/,
  }),
  row({
    id: 'FR-010 (5)',
    label: 'saveTemplateDay on Sunday (closed)',
    op: 'saveTemplateDay',
    setup: (db) => scene(db),
    violatingInput: (f) => template(f.barberId, [['09:00', '12:00']], SUN),
    expectedCode: 'RULE_VIOLATION',
    message: /đóng cửa Chủ Nhật/,
  }),
  row({
    id: 'FR-010 (5)',
    label: 'saveException on Sunday 13/12/2026 (closed)',
    op: 'saveException',
    setup: (db) => scene(db),
    violatingInput: (f) => exception(f.barberId, DAY.nextSunday, [['09:00', '12:00']]),
    expectedCode: 'RULE_VIOLATION',
    message: /^Cơ sở đóng cửa Chủ Nhật nên không khai báo được ca ngoại lệ ngày 13\/12\/2026/,
  }),
  // FR-011 (4): today is 10/12/2026 (NOW).
  row({
    id: 'FR-011 (4)',
    label: 'saveException on 07/12/2026',
    op: 'saveException',
    setup: (db) => scene(db),
    violatingInput: (f) => exception(f.barberId, DAY.pastMonday, [['09:00', '12:00']]),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.exceptionPast,
  }),
  row({
    id: 'FR-011 (4)',
    label: 'deleteException of 07/12/2026',
    op: 'deleteException',
    setup: (db) => scene(db, { exception: { date: DAY.pastMonday, shift: ['09:00', '12:00'] } }),
    violatingInput: (f) => ({ barberId: f.barberId, date: DAY.pastMonday, expectedVersion: 1 }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.exceptionPast,
  }),
  row({
    id: 'FR-011 (4)',
    label: 'addLocationClosure from 09/12/2026',
    op: 'addLocationClosure',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      locationId: f.locationId,
      from: DAY.yesterday,
      to: DAY.freeTo,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.rangePastStart,
  }),
  row({
    id: 'FR-011 (4)',
    label: 'updateLocationClosure of a closure ended 09/12/2026',
    op: 'updateLocationClosure',
    setup: (db) => scene(db, { closure: ENDED }),
    violatingInput: (f) => ({
      closureId: f.closureId,
      from: DAY.ongoingFrom,
      to: DAY.freeTo,
      reason: null,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.rangeEnded,
  }),
  row({
    id: 'FR-011 (4)',
    label: 'deleteLocationClosure of a closure ended 09/12/2026',
    op: 'deleteLocationClosure',
    setup: (db) => scene(db, { closure: ENDED }),
    violatingInput: (f) => ({ closureId: f.closureId, expectedVersion: 1 }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.rangeEnded,
  }),
  row({
    id: 'FR-011 (4)',
    label: 'addBarberTimeOff from 09/12/2026',
    op: 'addBarberTimeOff',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      barberId: f.barberId,
      from: DAY.yesterday,
      to: DAY.freeTo,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.rangePastStart,
  }),
  row({
    id: 'FR-011 (4)',
    label: 'updateBarberTimeOff of a time off ended 09/12/2026',
    op: 'updateBarberTimeOff',
    setup: (db) => scene(db, { timeOff: ENDED }),
    violatingInput: (f) => ({
      timeOffId: f.timeOffId,
      from: DAY.ongoingFrom,
      to: DAY.freeTo,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.rangeEnded,
  }),
  row({
    id: 'FR-011 (4)',
    label: 'deleteBarberTimeOff of a time off ended 09/12/2026',
    op: 'deleteBarberTimeOff',
    setup: (db) => scene(db, { timeOff: ENDED }),
    violatingInput: (f) => ({ timeOffId: f.timeOffId, expectedVersion: 1 }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.rangeEnded,
  }),
  // TĐ-4: the stored range 08/12-12/12/2026 is ongoing on 10/12/2026.
  row({
    id: 'TĐ-4 (end before today)',
    label: 'updateLocationClosure 08/12-12/12 → 08/12-09/12',
    op: 'updateLocationClosure',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      closureId: f.closureId,
      from: DAY.ongoingFrom,
      to: DAY.yesterday,
      reason: 'Sửa điện',
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.endBeforeToday,
  }),
  row({
    id: 'TĐ-4 (end before today)',
    label: 'updateBarberTimeOff 08/12-12/12 → 08/12-09/12',
    op: 'updateBarberTimeOff',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      timeOffId: f.timeOffId,
      from: DAY.ongoingFrom,
      to: DAY.yesterday,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.endBeforeToday,
  }),
  row({
    id: 'TĐ-4 (new start before today)',
    label: 'updateLocationClosure 08/12-12/12 → 09/12-15/12',
    op: 'updateLocationClosure',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      closureId: f.closureId,
      from: DAY.yesterday,
      to: '2026-12-15',
      reason: 'Sửa điện',
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.rangePastStart,
  }),
  row({
    id: 'TĐ-4 (new start before today)',
    label: 'updateBarberTimeOff 08/12-12/12 → 09/12-15/12',
    op: 'updateBarberTimeOff',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      timeOffId: f.timeOffId,
      from: DAY.yesterday,
      to: '2026-12-15',
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.rangePastStart,
  }),
  // B-27: today + 365 = 10/12/2027.
  row({
    id: 'B-27',
    label: 'saveException on 11/12/2027 (today + 366, a Saturday)',
    op: 'saveException',
    setup: (db) => scene(db),
    violatingInput: (f) => exception(f.barberId, DAY.tooFar, [['09:00', '12:00']]),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.tooFar,
  }),
  row({
    id: 'B-27',
    label: 'addLocationClosure to 11/12/2027',
    op: 'addLocationClosure',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      locationId: f.locationId,
      from: DAY.freeFrom,
      to: DAY.tooFar,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.tooFar,
  }),
  row({
    id: 'B-27',
    label: 'updateLocationClosure to 11/12/2027',
    op: 'updateLocationClosure',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      closureId: f.closureId,
      from: DAY.ongoingFrom,
      to: DAY.tooFar,
      reason: null,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.tooFar,
  }),
  row({
    id: 'B-27',
    label: 'addBarberTimeOff to 11/12/2027',
    op: 'addBarberTimeOff',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      barberId: f.barberId,
      from: DAY.freeFrom,
      to: DAY.tooFar,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.tooFar,
  }),
  row({
    id: 'B-27',
    label: 'updateBarberTimeOff to 11/12/2027',
    op: 'updateBarberTimeOff',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      timeOffId: f.timeOffId,
      from: DAY.ongoingFrom,
      to: DAY.tooFar,
      expectedVersion: 1,
    }),
    expectedCode: 'RULE_VIOLATION',
    message: MSG.tooFar,
  }),
  // --- Rules of the FR descriptions and of matrix D1 (review T033) ----------------------------
  row({
    id: 'FR-002 (mô tả: tên bắt buộc)',
    label: 'createService without name',
    op: 'createService',
    setup: async () => ({}),
    violatingInput: () => {
      const input: Record<string, unknown> = serviceInput();
      delete input.name;
      return input;
    },
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.nameRequired,
  }),
  row({
    id: 'FR-002 (mô tả: tên bắt buộc)',
    label: 'updateService with a blank name',
    op: 'updateService',
    setup: (db) => insertServiceFixture(db),
    violatingInput: (f) => updateServiceInput(f.serviceId, '   '),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.nameRequired,
  }),
  row({
    id: 'FR-004 (mô tả: tên hiển thị bắt buộc)',
    label: 'createBarber without displayName',
    op: 'createBarber',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => ({ locationId: f.locationId }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.nameRequired,
  }),
  row({
    id: 'FR-004 (mô tả: tên hiển thị bắt buộc)',
    label: 'renameBarber to a blank name',
    op: 'renameBarber',
    setup: (db) => insertBarberFixture(db),
    violatingInput: (f) => ({ barberId: f.barberId, displayName: '  ', expectedVersion: 1 }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.nameRequired,
  }),
  ...([0, 8] as const).map((weekday) =>
    row({
      id: 'FR-008 (mô tả: Thứ Hai..Chủ Nhật)',
      label: `setOpeningHours on weekday ${weekday}`,
      op: 'setOpeningHours',
      setup: (db) => insertLocationFixture(db),
      violatingInput: (f) => ({ ...hours(f.locationId, '08:00', '20:00'), weekday }),
      expectedCode: 'VALIDATION_ERROR',
      message: MSG.weekday,
    }),
  ),
  row({
    id: 'FR-008 (mô tả: đóng cửa hoặc một khoảng)',
    label: 'setOpeningHours with neither closed nor open',
    op: 'setOpeningHours',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => ({ locationId: f.locationId, weekday: MON, expectedVersion: 1 }),
    expectedCode: 'VALIDATION_ERROR',
    message: /^Hãy chọn mở cửa hoặc đóng cửa cho ngày này$/,
  }),
  row({
    id: 'FR-008 (mô tả: đóng cửa hoặc một khoảng)',
    label: 'setOpeningHours closed and with a range',
    op: 'setOpeningHours',
    setup: (db) => insertLocationFixture(db),
    violatingInput: (f) => ({ ...hours(f.locationId, '08:00', '20:00'), closed: true }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.unknownField,
    acceptedInput: (f) => ({
      locationId: f.locationId,
      weekday: MON,
      closed: true,
      expectedVersion: 1,
    }),
  }),
  ...([0, 8] as const).map((weekday) =>
    row({
      id: 'FR-009 (mô tả: Thứ Hai..Chủ Nhật)',
      label: `saveTemplateDay on weekday ${weekday}`,
      op: 'saveTemplateDay',
      setup: (db) => scene(db),
      violatingInput: (f) => template(f.barberId, [['09:00', '12:00']], weekday),
      expectedCode: 'VALIDATION_ERROR',
      message: MSG.weekday,
    }),
  ),
  row({
    id: 'FR-011 (mô tả: D7 ngày liên tiếp)',
    label: 'addLocationClosure from 22/12 to 20/12/2026',
    op: 'addLocationClosure',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      locationId: f.locationId,
      from: DAY.freeTo,
      to: DAY.freeFrom,
      expectedVersion: 1,
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.fromAfterTo,
  }),
  row({
    id: 'FR-011 (mô tả: D7 ngày liên tiếp)',
    label: 'updateLocationClosure from 22/12 to 20/12/2026',
    op: 'updateLocationClosure',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      closureId: f.closureId,
      from: DAY.freeTo,
      to: DAY.freeFrom,
      reason: null,
      expectedVersion: 1,
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.fromAfterTo,
  }),
  row({
    id: 'FR-011 (mô tả: D7 ngày liên tiếp)',
    label: 'addBarberTimeOff from 22/12 to 20/12/2026',
    op: 'addBarberTimeOff',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      barberId: f.barberId,
      from: DAY.freeTo,
      to: DAY.freeFrom,
      expectedVersion: 1,
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.fromAfterTo,
  }),
  row({
    id: 'FR-011 (mô tả: D7 ngày liên tiếp)',
    label: 'updateBarberTimeOff from 22/12 to 20/12/2026',
    op: 'updateBarberTimeOff',
    setup: (db) => scene(db),
    violatingInput: (f) => ({
      timeOffId: f.timeOffId,
      from: DAY.freeTo,
      to: DAY.freeFrom,
      expectedVersion: 1,
    }),
    expectedCode: 'VALIDATION_ERROR',
    message: MSG.fromAfterTo,
  }),
];

// --- FR-016 (1)(2)(3): one row per write op of cases.ts (its fixture and valid input) ----------

/** D1 (spec F1), by hand: the write ops reserved to the brand owner (FR-016 (2)). */
const OWNER_ONLY_WRITE_OPS: readonly string[] = [
  'createLocation',
  'updateLocation',
  'setLocationActive',
  'deleteLocation',
  'createService',
  'updateService',
  'setServiceActive',
  'deleteService',
];

function fromWriteCase(
  c: WriteCase,
  id: string,
  who: string,
  actor: (f: unknown) => Actor | null,
): ConstraintRow {
  const expectedCode: ErrorCode = id === 'FR-016 (3)' ? 'UNAUTHENTICATED' : 'FORBIDDEN';
  return {
    id,
    label: `${c.op.writeOp.name} as ${who} with a valid input`,
    op: c.op.writeOp.name,
    setup: (db) => c.setup(db),
    violatingInput: (f) => c.validInput(f),
    actor,
    realClock: true,
    call: (ctx, a, input) => c.call(ctx, a, input),
    expectedCode,
    message: expectedCode === 'UNAUTHENTICATED' ? MSG.signIn : MSG.forbidden,
  };
}

/** FR-016 description and D1 "Xem ...": one row per admin read of read-cases.ts. */
function fromReadCase(
  c: ReadCase,
  id: string,
  who: string,
  actor: Actor | null,
  expectedCode: 'FORBIDDEN' | 'UNAUTHENTICATED',
): ConstraintRow {
  return {
    id,
    label: `${readCaseTitle(c)} as ${who}`,
    op: c.name,
    setup: (db) => c.setup(db),
    violatingInput: (f) => c.validInput(f),
    actor: () => actor,
    realClock: true,
    call: (ctx, a, input) => c.call(ctx, a, input),
    expectedCode,
    message: expectedCode === 'UNAUTHENTICATED' ? MSG.signIn : MSG.forbidden,
  };
}

/** Admin reads (matrix D1); internal and public reads take no actor. */
const ADMIN_READ_CASES = READ_CASES.filter((c) => c.scope === 'target' || c.scope === 'list');

/** Manager of the row's location when it has one (FR-016 (2): even their own), else another. */
const managerOfTarget = (c: WriteCase) => (f: unknown) => {
  const target = c.lockTarget?.(f);
  return manager(target?.table === 'location' ? target.id : OTHER_LOCATION_ID);
};

const PERMISSION_ROWS: readonly ConstraintRow[] = [
  ...WRITE_CASES.filter((c) => !OWNER_ONLY_WRITE_OPS.includes(c.op.writeOp.name)).map((c) =>
    fromWriteCase(c, 'FR-016 (1)', 'a manager of another location', () =>
      manager(OTHER_LOCATION_ID),
    ),
  ),
  ...WRITE_CASES.filter((c) => OWNER_ONLY_WRITE_OPS.includes(c.op.writeOp.name)).map((c) =>
    fromWriteCase(c, 'FR-016 (2)', 'a manager', managerOfTarget(c)),
  ),
  ...WRITE_CASES.map((c) => fromWriteCase(c, 'FR-016 (3)', 'nobody signed in', () => null)),
  // A `target` read names one entity: a manager of another location is refused. A `list` read
  // (listLocations, listServices) is filtered instead, checked in fr016-permissions.
  ...ADMIN_READ_CASES.filter((c) => c.scope === 'target').map((c) =>
    fromReadCase(
      c,
      'FR-016 (mô tả, D1: đọc cơ sở khác)',
      'a manager of another location',
      manager(OTHER_LOCATION_ID),
      'FORBIDDEN',
    ),
  ),
  ...ADMIN_READ_CASES.map((c) =>
    fromReadCase(
      c,
      'FR-016 (mô tả, D1: đọc quản trị khi chưa đăng nhập)',
      'nobody signed in',
      null,
      'UNAUTHENTICATED',
    ),
  ),
];

const CONSTRAINT_ROWS: readonly ConstraintRow[] = [...HAND_ROWS, ...PERMISSION_ROWS];

// --- Checks --------------------------------------------------------------------------------------

/** Coverage of the table against the hand-written ids (pure, so control cases can break it). */
function coverageProblems(expectedIds: readonly string[], rows: readonly ConstraintRow[]) {
  const problems: string[] = [];
  const ids = new Set(rows.map((r) => r.id));
  for (const id of expectedIds) {
    if (!ids.has(id)) problems.push(`${id}: no violation row`);
  }
  for (const id of ids) {
    if (!expectedIds.includes(id)) problems.push(`${id}: row with an id outside the list`);
  }
  const titles = rows.map((r) => `${r.id} ${r.label}`);
  for (const title of new Set(titles)) {
    if (titles.indexOf(title) !== titles.lastIndexOf(title)) {
      problems.push(`${title}: title used by more than one row`);
    }
  }
  return problems;
}

/** Every table of the public schema, all columns, as JSON in a stable order. */
async function databaseSnapshot(db: DbClient): Promise<Record<string, unknown>> {
  const tables = await db.sql<{ name: string }[]>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`;
  const snapshot: Record<string, unknown> = {};
  for (const { name } of tables) {
    const [result] = await db.sql<{ rows: unknown }[]>`
      SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)), '[]'::jsonb) AS rows
      FROM ${db.sql(name)} AS t`;
    snapshot[name] = result!.rows;
  }
  return snapshot;
}

async function outcome(call: Promise<unknown>) {
  try {
    await call;
    return { code: 'ok' as string, status: undefined as number | undefined, message: '' };
  } catch (error) {
    if (error instanceof AppError) {
      return { code: error.code as string, status: error.status, message: error.message, error };
    }
    const sqlState = (error as { code?: unknown }).code;
    if (typeof sqlState === 'string' && /^[0-9A-Z]{5}$/.test(sqlState)) {
      return { code: `pg:${sqlState}`, status: undefined, message: '', error };
    }
    return { code: 'non-AppError', status: undefined, message: '', error };
  }
}

const db = useFreshDb();
let migrator: DbClient;
let runtime: DbClient;

beforeAll(() => {
  migrator = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
});

async function checkRow(r: ConstraintRow): Promise<void> {
  const title = `NFR-002 ${r.id} ${r.label}`;
  const fixture = await r.setup(migrator);
  const actor = r.actor ? r.actor(fixture) : TEST_OWNER;
  const ctx: Ctx = r.realClock ? { db: runtime } : { db: runtime, now: NOW };
  const call = r.call ?? callOp(r.op);
  const before = await databaseSnapshot(migrator);
  const got = await outcome(call(ctx, actor, r.violatingInput(fixture)));
  if (got.code !== r.expectedCode) {
    throw new Error(`${title}: ${r.op} gave ${got.code}, expected ${r.expectedCode}`, {
      cause: got.error,
    });
  }
  if (!r.expectedCode.startsWith('pg:')) {
    expect(got.status, `${title} status`).toBe(ERROR_TABLE[r.expectedCode as ErrorCode].status);
  }
  if (r.message) {
    const pattern = typeof r.message === 'function' ? r.message(fixture) : r.message;
    expect(got.message, `${title} message`).toMatch(pattern);
  }
  expect(await databaseSnapshot(migrator), `${title}: rejected but the database changed`).toEqual(
    before,
  );
  if (r.acceptedInput) {
    const accepted = await outcome(call(ctx, actor, r.acceptedInput(fixture)));
    expect(accepted.code, `${title}: the same input without the violation`).toBe('ok');
  }
}

describe('NFR-002 every constraint of FR-001..FR-016 is rejected at the service layer', () => {
  it('NFR-002 every constraint id in EXPECTED_CONSTRAINT_IDS has a direct-call violation row (and no other id)', () => {
    expect(coverageProblems(EXPECTED_CONSTRAINT_IDS, CONSTRAINT_ROWS)).toEqual([]);
  });

  it('NFR-002 FR-016 (3) rows cover every write op of the registry; (1) and (2) split them by D1', () => {
    const opsOf = (id: string) =>
      CONSTRAINT_ROWS.filter((r) => r.id === id)
        .map((r) => r.op)
        .sort();
    const all = listWriteOps()
      .map((m) => m.name)
      .sort();
    expect(opsOf('FR-016 (3)')).toEqual(all);
    expect([...opsOf('FR-016 (1)'), ...opsOf('FR-016 (2)')].sort()).toEqual(all);
    expect(opsOf('FR-016 (2)')).toEqual([...OWNER_ONLY_WRITE_OPS].sort());
  });

  it('NFR-002 the database snapshot sees every catalog table', async () => {
    const tables = Object.keys(await databaseSnapshot(migrator));
    for (const table of [
      'location',
      'service',
      'service_audit',
      'barber',
      'barber_service',
      'opening_hours',
      'shift_template',
      'shift_exception',
      'location_closure',
      'barber_time_off',
    ]) {
      expect(tables).toContain(table);
    }
  });

  for (const r of CONSTRAINT_ROWS) {
    it(`NFR-002 ${r.id} ${r.label} → ${r.expectedCode}, database unchanged`, async () => {
      await checkRow(r);
    });
  }
});

describe('NFR-002 control cases (broken rows and tables are reported)', () => {
  const someRow = HAND_ROWS[0]!;

  it('control: a constraint id without a row is reported', () => {
    const rows = CONSTRAINT_ROWS.filter((r) => r.id !== 'FR-010 (2)');
    expect(coverageProblems(EXPECTED_CONSTRAINT_IDS, rows)).toEqual([
      'FR-010 (2): no violation row',
    ]);
  });

  it('control: a row with an id outside the list is reported', () => {
    const rows = [...CONSTRAINT_ROWS, { ...someRow, id: 'FR-099 (1)' }];
    expect(coverageProblems(EXPECTED_CONSTRAINT_IDS, rows)).toEqual([
      'FR-099 (1): row with an id outside the list',
    ]);
  });

  it('control: two rows with the same title are reported', () => {
    const rows = [...CONSTRAINT_ROWS, someRow];
    expect(coverageProblems(EXPECTED_CONSTRAINT_IDS, rows)).toEqual([
      `${someRow.id} ${someRow.label}: title used by more than one row`,
    ]);
  });

  it('control: a "violating" input that the op accepts is reported', async () => {
    const accepted = row({
      ...someRow,
      label: 'control: valid createLocation',
      setup: async () => ({}),
      violatingInput: () => locationInput(),
    });
    await expect(checkRow(accepted)).rejects.toThrow('createLocation gave ok, expected');
  });

  it('control: a rejected call that still changed the database is reported', async () => {
    const leaky = row({
      ...someRow,
      label: 'control: writes, then fails',
      op: 'fake',
      setup: async () => ({}),
      violatingInput: () => ({}),
      call: async (ctx) => {
        await ctx.db.sql`
          INSERT INTO location (name, address, phone)
          VALUES (${uniqueName('Rò rỉ')}, 'Số 1', '0281234567')`;
        throw new AppError('RULE_VIOLATION');
      },
      message: undefined,
    });
    await expect(checkRow(leaky)).rejects.toThrow('rejected but the database changed');
  });

  it('control: an accepted input that is still rejected is reported', async () => {
    const strict = row({
      ...someRow,
      label: 'control: accepted input rejected too',
      setup: async () => ({}),
      violatingInput: () => locationInput({ phone: '12345' }),
      acceptedInput: () => locationInput({ phone: 'abc' }),
      expectedCode: 'VALIDATION_ERROR',
      message: undefined,
    });
    await expect(checkRow(strict)).rejects.toThrow('the same input without the violation');
  });

  it('control: a row naming a function the catalog does not export is reported', () => {
    expect(() => callOp('editServiceAudit')).toThrow(
      'NFR-002: editServiceAudit is not exported by the catalog',
    );
  });
});
