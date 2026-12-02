// Shared parameter table of write functions (tasks.md "Quy ước chung", T013). Every functional
// task (T015-T028) adds one row per write op it defines; rp02-lock-required (T013) and the
// VC-3 / VC-4 / VC-13 / FR-016 / VC-14 tests (T013b) run for every row automatically.
import { randomUUID } from 'node:crypto';
import type { Actor } from '../../../src/server/auth/actor';
import type { WriteOp } from '../../../src/server/catalog/define-op';
import {
  addBarberTimeOff,
  addLocationClosure,
  createBarber,
  createLocation,
  createService,
  deleteBarber,
  deleteBarberTimeOff,
  deleteException,
  deleteLocation,
  deleteLocationClosure,
  deleteService,
  renameBarber,
  saveException,
  saveTemplateDay,
  setBarberActive,
  setBarberServices,
  setLocationActive,
  setOpeningHours,
  setServiceActive,
  updateBarberTimeOff,
  updateLocation,
  updateLocationClosure,
  updateService,
  type AddBarberTimeOffInput,
  type AddLocationClosureInput,
  type CreateBarberInput,
  type CreateLocationInput,
  type CreateServiceInput,
  type DeleteBarberInput,
  type DeleteBarberTimeOffInput,
  type DeleteExceptionInput,
  type DeleteLocationClosureInput,
  type DeleteLocationInput,
  type DeleteServiceInput,
  type RenameBarberInput,
  type SaveExceptionInput,
  type SaveTemplateDayInput,
  type SetBarberActiveInput,
  type SetBarberServicesInput,
  type SetLocationActiveInput,
  type SetOpeningHoursInput,
  type SetServiceActiveInput,
  type UpdateBarberTimeOffInput,
  type UpdateLocationClosureInput,
  type UpdateLocationInput,
  type UpdateServiceInput,
} from '../../../src/server/catalog/index';
import type { DbClient } from '../../../src/server/db/client';
import type { WriteContext } from '../../../src/server/db/tx';

/** Row whose lock the op must take first (ADR-0002 Q2): its location, or the service it edits. */
export type LockTarget = { table: 'location' | 'service'; id: string };

/** What must not change when a call is rejected or is a no-op (VC-3, VC-4, VC-13). */
export type CaseSnapshot = {
  /** Version columns of the unit and its parents, e.g. `{ 'barber.schedule_version': 3 }`. */
  versions: Record<string, number>;
  /** Child rows of the unit (shifts, assignments, closures...), in a stable order. */
  children: unknown;
  /** service_audit entries of the service involved (0 for non-service ops). */
  auditEntries: number;
  /** `updated_at` of the unit row (ISO string), null when the op has no unit row. */
  updatedAt: string | null;
};

/**
 * One row of the table. `F` is the fixture built by `setup`; `I` the input of the op.
 * Methods (not function properties) so that rows of any `F`/`I` fit in `WRITE_CASES`.
 *
 * Input convention (plan "Kiểm phiên bản"): an op with a versionUnit takes `expectedVersion` as a
 * top-level key of its input object; the VC-3 / VC-4 / VC-13 tests set or remove that key.
 */
export interface WriteCase<F = unknown, I = unknown> {
  /** The op under test, declared through defineWriteOp (name, action, versionUnit, kind). */
  readonly op: WriteOp;
  /** Inserts the data the op needs (migrator client of the file's database) and returns ids. */
  setup(db: DbClient): Promise<F>;
  /** Calls the op through the service layer with the given context (client, callTag). */
  call(ctx: WriteContext, actor: Actor | null, input: I): Promise<unknown>;
  /** An input that succeeds for the owner on fresh fixture data. */
  validInput(fixture: F): I;
  /** An input equal to the stored state (update/setActive/replace ops; VC-13). */
  noOpInput?(fixture: F): I;
  /** Row the op must lock first; omitted only for ops in LOCK_EXEMPT_OPS (RP-2). */
  lockTarget?(fixture: F): LockTarget;
  /** Id of the row carrying the op's versionUnit (VC-3 / VC-13 set its version); ops with a versionUnit. */
  unitId?(fixture: F): string;
  /**
   * True for a deletion of the unit row itself (deleteLocation, deleteService, deleteBarber): it
   * returns `{ ok: true }` without a version (T016). A deletion of a child row (deleteException)
   * keeps the unit row and returns its new version, like every other write (VC-3, B-29).
   */
  readonly deletesUnit?: boolean;
  /**
   * Like validInput but targeting an id that does not exist (FR-016 / QĐ-G2-2). Required for every
   * op except the creations without a target of TARGETLESS_CREATE_OPS; createBarber needs one
   * (a location that does not exist).
   */
  missingInput?(fixture: F): I;
  /** Reads the state that a rejected or no-op call must leave unchanged. */
  snapshot(db: DbClient, fixture: F): Promise<CaseSnapshot>;
}

/** Keeps the fixture/input types of a row while storing it in WRITE_CASES. */
export function writeCase<F, I>(row: WriteCase<F, I>): WriteCase {
  return row as WriteCase;
}

/**
 * RP-2 exemption list of rp02-lock-required.test.ts, fixed (owner decision 2026-11-29):
 * createLocation and createService have no row to lock (name uniqueness is enforced by UNIQUE in
 * the database). createBarber is not exempt: it locks the location it joins. Kept here (not in a
 * test file) so that rp02-lock-required and vc14-registry (T013b) import the same list.
 * Not the same list as TARGETLESS_CREATE_OPS on purpose (R3-G5, see there).
 */
export const LOCK_EXEMPT_OPS: readonly string[] = ['createLocation', 'createService'];

/**
 * Creations without a target (review R2-2, owner decision): no existing row is named by the input,
 * so FR-016 has no "missing id → 404 before 403" check for them. Every other op, createBarber
 * included (its target is the location it joins), must have missingInput and is checked.
 *
 * Deliberately separate from LOCK_EXEMPT_OPS even though both hold the same two names today
 * (R3-G5): this list is about permissions (FR-016, 404 before 403), LOCK_EXEMPT_OPS is about
 * locking (RP-2). A future op may need a lock but have no target, or the reverse, so the lists may
 * diverge; do not merge them.
 */
export const TARGETLESS_CREATE_OPS: readonly string[] = ['createLocation', 'createService'];

/** Owner actor used by success-path calls. */
export const TEST_OWNER: Actor = {
  userId: '00000000-0000-4000-8000-000000000001',
  displayName: 'Chủ thương hiệu (test)',
  role: 'owner',
  locationId: null,
};

/** An id that never exists (used by the missingInput of the rows that have one). */
export const MISSING_ROW_ID = '9e9e9e9e-9e9e-4e9e-8e9e-9e9e9e9e9e9e';

let seq = 0;
/**
 * A name unique in the file's database: `label`, a counter and a random suffix. Diacritics (so that
 * NFC ≠ NFD) come only from the label the caller passes, e.g. 'Cơ sở'.
 */
export const uniqueName = (label: string) => `${label} ${++seq} ${randomUUID().slice(0, 8)}`;

/** `updated_at` of a row as an ISO string with microseconds; null when the row is gone. */
export async function updatedAtOf(
  db: DbClient,
  table: 'location' | 'service' | 'barber',
  id: string,
): Promise<string | null> {
  const [row] = await db.sql<{ at: string }[]>`
    SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
    FROM ${db.sql(table)} WHERE id = ${id}`;
  return row?.at ?? null;
}

// --- Locations (T015, T016). -------------------------------------------------------------------

/** Stored address and phone of a location fixture (NFC, normalized phone); the name comes from uniqueName. */
export const LOCATION_FIXTURE = { address: 'Số 1 Đường Lê Lợi', phone: '0281234567' } as const;

/** No-break space (U+00A0): White_Space, stripped at either end by normalizeName. */
const NBSP = String.fromCharCode(0xa0);

export type LocationFixture = { locationId: string; name: string };

export async function insertLocationFixture(
  db: DbClient,
  label = 'Cơ sở',
): Promise<LocationFixture> {
  const name = uniqueName(label);
  const [row] = await db.sql<{ id: string }[]>`
    INSERT INTO location (name, address, phone)
    VALUES (${name}, ${LOCATION_FIXTURE.address}, ${LOCATION_FIXTURE.phone}) RETURNING id`;
  return { locationId: row!.id, name };
}

/** Location row, versions and children kept by deactivation (barbers, hours, closures). */
export async function locationSnapshot(db: DbClient, locationId: string): Promise<CaseSnapshot> {
  const [row] = await db.sql<
    {
      name: string;
      address: string;
      phone: string;
      active: boolean;
      version: number;
      schedule_version: number;
    }[]
  >`
    SELECT name, address, phone, active, version, schedule_version
    FROM location WHERE id = ${locationId}`;
  const barbers = await db.sql<{ display_name: string; active: boolean }[]>`
    SELECT display_name, active FROM barber WHERE location_id = ${locationId} ORDER BY id`;
  const hours = await db.sql<{ weekday: number; open_min: number; close_min: number }[]>`
    SELECT weekday, open_min, close_min FROM opening_hours
    WHERE location_id = ${locationId} ORDER BY weekday`;
  // id and updated_at too, so that rewriting a closure with the same values is seen (T027).
  const closures = await db.sql<
    { id: string; days: string; reason: string | null; updated: string }[]
  >`
    SELECT id, days::text AS days, reason,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated
    FROM location_closure WHERE location_id = ${locationId} ORDER BY days`;
  return {
    versions: row
      ? { 'location.version': row.version, 'location.schedule_version': row.schedule_version }
      : {},
    children: {
      location: row
        ? { name: row.name, address: row.address, phone: row.phone, active: row.active }
        : null,
      barbers: barbers.map((b) => ({ displayName: b.display_name, active: b.active })),
      hours: hours.map((h) => ({ weekday: h.weekday, open: h.open_min, close: h.close_min })),
      closures: closures.map((c) => [c.id, c.days, c.reason, c.updated]),
    },
    auditEntries: 0,
    updatedAt: await updatedAtOf(db, 'location', locationId),
  };
}

const createLocationRow = writeCase<{ name: string }, CreateLocationInput>({
  op: createLocation,
  // Nothing to insert: the fixture is the name the call will create.
  setup: async () => ({ name: uniqueName('Cơ sở mới') }),
  call: (ctx, actor, input) => createLocation(actor, input, ctx),
  validInput: (f) => ({ name: f.name, address: LOCATION_FIXTURE.address, phone: '0901234567' }),
  // No lockTarget (LOCK_EXEMPT_OPS), no missingInput (TARGETLESS_CREATE_OPS), no versionUnit.
  async snapshot(db, f) {
    const rows = await db.sql<{ name: string }[]>`
      SELECT name FROM location WHERE name_key = lower(${f.name})`;
    return {
      versions: {},
      children: rows.map((r) => r.name),
      auditEntries: 0,
      updatedAt: null,
    };
  },
});

const updateLocationRow = writeCase<LocationFixture, UpdateLocationInput>({
  op: updateLocation,
  setup: (db) => insertLocationFixture(db),
  call: (ctx, actor, input) => updateLocation(actor, input, ctx),
  validInput: (f) => ({
    locationId: f.locationId,
    name: `${f.name} mới`,
    address: 'Số 2 Đường Nguyễn Huệ',
    phone: '0901234567',
    expectedVersion: 1,
  }),
  // Equal to the stored state after normalization: NFD, edge spaces, phone with separators.
  noOpInput: (f) => ({
    locationId: f.locationId,
    name: `  ${f.name.normalize('NFD')}${NBSP}`,
    address: ` ${LOCATION_FIXTURE.address.normalize('NFD')} `,
    phone: '028.1234.567',
    expectedVersion: 1,
  }),
  missingInput: () => ({
    locationId: MISSING_ROW_ID,
    name: uniqueName('Cơ sở'),
    address: LOCATION_FIXTURE.address,
    phone: LOCATION_FIXTURE.phone,
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.locationId,
  snapshot: (db, f) => locationSnapshot(db, f.locationId),
});

const setLocationActiveRow = writeCase<LocationFixture, SetLocationActiveInput>({
  op: setLocationActive,
  setup: (db) => insertLocationFixture(db),
  call: (ctx, actor, input) => setLocationActive(actor, input, ctx),
  validInput: (f) => ({ locationId: f.locationId, active: false, expectedVersion: 1 }),
  // The fixture is active: requesting "active" again changes nothing.
  noOpInput: (f) => ({ locationId: f.locationId, active: true, expectedVersion: 1 }),
  missingInput: () => ({ locationId: MISSING_ROW_ID, active: false, expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.locationId,
  snapshot: (db, f) => locationSnapshot(db, f.locationId),
});

const deleteLocationRow = writeCase<LocationFixture, DeleteLocationInput>({
  op: deleteLocation,
  setup: (db) => insertLocationFixture(db),
  call: (ctx, actor, input) => deleteLocation(actor, input, ctx),
  deletesUnit: true,
  validInput: (f) => ({ locationId: f.locationId, expectedVersion: 1 }),
  // No noOpInput: a deletion is always a change (plan "Định nghĩa không đổi gì").
  missingInput: () => ({ locationId: MISSING_ROW_ID, expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.locationId,
  snapshot: (db, f) => locationSnapshot(db, f.locationId),
});

// --- Services (T017). --------------------------------------------------------------------------

/** Stored values of a service fixture (description NULL: VC-13 (a) sends "" for it). */
export const SERVICE_FIXTURE = { durationMin: 30, priceVnd: 100_000 } as const;

export type ServiceFixture = { serviceId: string; name: string };

export async function insertServiceFixture(
  db: DbClient,
  label = 'Dịch vụ',
): Promise<ServiceFixture> {
  const name = uniqueName(label);
  const [row] = await db.sql<{ id: string }[]>`
    INSERT INTO service (name, duration_min, price_vnd)
    VALUES (${name}, ${SERVICE_FIXTURE.durationMin}, ${SERVICE_FIXTURE.priceVnd}) RETURNING id`;
  return { serviceId: row!.id, name };
}

/** Number of service_audit entries of a service (the log is append-only and shared, GT-8). */
export async function auditCountOf(db: DbClient, serviceId: string): Promise<number> {
  const [row] = await db.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM service_audit WHERE service_id = ${serviceId}`;
  return row!.n;
}

/** Service row, its version and its audit entries. */
export async function serviceSnapshot(db: DbClient, serviceId: string): Promise<CaseSnapshot> {
  const [row] = await db.sql<
    {
      name: string;
      description: string | null;
      duration_min: number;
      price_vnd: number;
      active: boolean;
      version: number;
    }[]
  >`
    SELECT name, description, duration_min, price_vnd, active, version
    FROM service WHERE id = ${serviceId}`;
  return {
    versions: row ? { 'service.version': row.version } : {},
    children: {
      service: row
        ? {
            name: row.name,
            description: row.description,
            durationMin: row.duration_min,
            priceVnd: row.price_vnd,
            active: row.active,
          }
        : null,
    },
    auditEntries: await auditCountOf(db, serviceId),
    updatedAt: await updatedAtOf(db, 'service', serviceId),
  };
}

const createServiceRow = writeCase<{ name: string }, CreateServiceInput>({
  op: createService,
  setup: async () => ({ name: uniqueName('Dịch vụ mới') }),
  call: (ctx, actor, input) => createService(actor, input, ctx),
  validInput: (f) => ({ name: f.name, durationMin: 30, priceVnd: 100_000 }),
  // No lockTarget (LOCK_EXEMPT_OPS), no missingInput (TARGETLESS_CREATE_OPS), no versionUnit.
  async snapshot(db, f) {
    const rows = await db.sql<{ name: string }[]>`
      SELECT name FROM service WHERE name_key = lower(${f.name})`;
    const [audit] = await db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM service_audit WHERE lower(service_name) = lower(${f.name})`;
    return {
      versions: {},
      children: rows.map((r) => r.name),
      auditEntries: audit!.n,
      updatedAt: null,
    };
  },
});

const updateServiceRow = writeCase<ServiceFixture, UpdateServiceInput>({
  op: updateService,
  setup: (db) => insertServiceFixture(db),
  call: (ctx, actor, input) => updateService(actor, input, ctx),
  validInput: (f) => ({
    serviceId: f.serviceId,
    name: f.name,
    description: 'Gội và sấy',
    durationMin: 60,
    priceVnd: 120_000,
    expectedVersion: 1,
  }),
  // VC-13 (a): equal after normalization: NFD name with edge spaces, "" description for NULL.
  noOpInput: (f) => ({
    serviceId: f.serviceId,
    name: `  ${f.name.normalize('NFD')}${NBSP}`,
    description: '',
    durationMin: SERVICE_FIXTURE.durationMin,
    priceVnd: SERVICE_FIXTURE.priceVnd,
    expectedVersion: 1,
  }),
  missingInput: () => ({
    serviceId: MISSING_ROW_ID,
    name: uniqueName('Dịch vụ'),
    description: null,
    durationMin: 30,
    priceVnd: 100_000,
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'service', id: f.serviceId }),
  unitId: (f) => f.serviceId,
  snapshot: (db, f) => serviceSnapshot(db, f.serviceId),
});

// T018. No optional field in these inputs (R7-3 does not apply).
const setServiceActiveRow = writeCase<ServiceFixture, SetServiceActiveInput>({
  op: setServiceActive,
  setup: (db) => insertServiceFixture(db),
  call: (ctx, actor, input) => setServiceActive(actor, input, ctx),
  validInput: (f) => ({ serviceId: f.serviceId, active: false, expectedVersion: 1 }),
  // The fixture is active: requesting "active" again changes nothing, no log entry.
  noOpInput: (f) => ({ serviceId: f.serviceId, active: true, expectedVersion: 1 }),
  missingInput: () => ({ serviceId: MISSING_ROW_ID, active: false, expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'service', id: f.serviceId }),
  unitId: (f) => f.serviceId,
  snapshot: (db, f) => serviceSnapshot(db, f.serviceId),
});

const deleteServiceRow = writeCase<ServiceFixture, DeleteServiceInput>({
  op: deleteService,
  setup: (db) => insertServiceFixture(db),
  call: (ctx, actor, input) => deleteService(actor, input, ctx),
  deletesUnit: true,
  validInput: (f) => ({ serviceId: f.serviceId, expectedVersion: 1 }),
  // No noOpInput: a deletion is always a change (plan "Định nghĩa không đổi gì").
  missingInput: () => ({ serviceId: MISSING_ROW_ID, expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'service', id: f.serviceId }),
  unitId: (f) => f.serviceId,
  snapshot: (db, f) => serviceSnapshot(db, f.serviceId),
});

// --- Barbers (T019). ---------------------------------------------------------------------------

export type BarberFixture = { locationId: string; barberId: string; name: string };

/** An active barber (versions 1) in a new active location; the name has diacritics (NFD ≠ NFC). */
export async function insertBarberFixture(db: DbClient, label = 'Thợ'): Promise<BarberFixture> {
  const { locationId } = await insertLocationFixture(db);
  const name = uniqueName(label);
  const [row] = await db.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name) VALUES (${locationId}, ${name}) RETURNING id`;
  return { locationId, barberId: row!.id, name };
}

/** Weekday of the template shift of the fixtures (Monday) and its opening hours. */
const FIXTURE_WEEKDAY = 1;

/**
 * Date of the exception of insertBarberWithChildrenFixture: a Monday (FIXTURE_WEEKDAY) far in the
 * future. The shared tests (VC-3, VC-4, VC-13, FR-016, RP-2) build their own ctx without `now`,
 * and setOpeningHours (D19) reads this row against the database clock, so a fixed ctx.now in the
 * exception rows alone would not keep it "from today on"; a date in 2099 does (review T026). Only
 * written by SQL: the rows of saveException / deleteException use a date within 365 days (B-27,
 * insertBarberWithExceptionFixture), except their missingInput (404 comes before the date).
 */
const FIXTURE_EXCEPTION_DATE = '2099-01-05';

/**
 * Child rows of a barber in a stable order (B-17): assignments with their created_at /
 * updated_at (so that rewriting a kept assignment is seen), weekly template, exceptions, time off.
 */
export async function barberChildrenOf(db: DbClient, barberId: string) {
  const assignments = await db.sql<{ service_id: string; created: string; updated: string }[]>`
    SELECT service_id,
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated
    FROM barber_service WHERE barber_id = ${barberId} ORDER BY service_id`;
  const template = await db.sql<{ weekday: number; start_min: number; end_min: number }[]>`
    SELECT weekday, start_min, end_min FROM shift_template
    WHERE barber_id = ${barberId} ORDER BY weekday, start_min`;
  const exceptions = await db.sql<{ work_date: string; start_min: number; end_min: number }[]>`
    SELECT work_date::text AS work_date, start_min, end_min FROM shift_exception
    WHERE barber_id = ${barberId} ORDER BY work_date, start_min`;
  // id and updated_at too, so that rewriting a time off with the same range is seen (T028).
  const timeOff = await db.sql<{ id: string; days: string; updated: string }[]>`
    SELECT id, days::text AS days,
           to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated
    FROM barber_time_off WHERE barber_id = ${barberId} ORDER BY days`;
  return {
    assignments: assignments.map((r) => [r.service_id, r.created, r.updated]),
    template: template.map((r) => [r.weekday, r.start_min, r.end_min]),
    exceptions: exceptions.map((r) => [r.work_date, r.start_min, r.end_min]),
    timeOff: timeOff.map((r) => [r.id, r.days, r.updated]),
  };
}

/** Barber row (location included, A5), its three versions and its child rows (B-17). */
export async function barberSnapshot(db: DbClient, barberId: string): Promise<CaseSnapshot> {
  const [row] = await db.sql<
    {
      location_id: string;
      display_name: string;
      active: boolean;
      version: number;
      services_version: number;
      schedule_version: number;
    }[]
  >`
    SELECT location_id, display_name, active, version, services_version, schedule_version
    FROM barber WHERE id = ${barberId}`;
  return {
    versions: row
      ? {
          'barber.version': row.version,
          'barber.services_version': row.services_version,
          'barber.schedule_version': row.schedule_version,
        }
      : {},
    children: {
      barber: row
        ? { locationId: row.location_id, displayName: row.display_name, active: row.active }
        : null,
      ...(await barberChildrenOf(db, barberId)),
    },
    auditEntries: 0,
    updatedAt: await updatedAtOf(db, 'barber', barberId),
  };
}

/**
 * A barber fixture with child rows (B-17), so that VC-3 / VC-4 / VC-13 / FR-016 see them stay:
 * two assigned services (`assigned`, ascending id), one active service not assigned (`free`),
 * opening hours on Monday, a Monday template shift inside them, an exception and a time off in
 * 2099 (future whatever the real date, so the invariant queries and D19 keep seeing them).
 */
export type BarberWithChildrenFixture = BarberFixture & {
  assigned: [string, string];
  free: string;
};

export async function insertBarberWithChildrenFixture(
  db: DbClient,
): Promise<BarberWithChildrenFixture> {
  const f = await insertBarberFixture(db);
  const ids: string[] = [];
  for (let i = 0; i < 3; i += 1) ids.push((await insertServiceFixture(db)).serviceId);
  const [a1, a2, free] = ids as [string, string, string];
  const assigned = [a1, a2].sort() as [string, string];
  await db.sql`
    INSERT INTO barber_service (barber_id, service_id)
    VALUES (${f.barberId}, ${assigned[0]}), (${f.barberId}, ${assigned[1]})`;
  await db.sql`
    INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
    VALUES (${f.locationId}, ${FIXTURE_WEEKDAY}, 480, 1260)`;
  await db.sql`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${f.barberId}, ${FIXTURE_WEEKDAY}, 540, 720)`;
  await db.sql`
    INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
    VALUES (${f.barberId}, ${FIXTURE_EXCEPTION_DATE}, 600, 660)`;
  await db.sql`
    INSERT INTO barber_time_off (barber_id, days) VALUES (${f.barberId}, '[2099-02-01,2099-02-03)')`;
  return { ...f, assigned, free };
}

// createBarber has a target (the location it joins, R2-2) and a lock (RP-2): it has both
// missingInput and lockTarget. No optional field (R7-3 does not apply).
const createBarberRow = writeCase<LocationFixture, CreateBarberInput>({
  op: createBarber,
  setup: (db) => insertLocationFixture(db),
  call: (ctx, actor, input) => createBarber(actor, input, ctx),
  validInput: (f) => ({ locationId: f.locationId, displayName: 'Thợ mới' }),
  missingInput: () => ({ locationId: MISSING_ROW_ID, displayName: 'Thợ mới' }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  snapshot: (db, f) => locationSnapshot(db, f.locationId),
});

// The location is not part of the input (A5); no optional field (R7-3 does not apply).
const renameBarberRow = writeCase<BarberWithChildrenFixture, RenameBarberInput>({
  op: renameBarber,
  setup: (db) => insertBarberWithChildrenFixture(db),
  call: (ctx, actor, input) => renameBarber(actor, input, ctx),
  validInput: (f) => ({ barberId: f.barberId, displayName: `${f.name} A`, expectedVersion: 1 }),
  // Equal to the stored name after normalization: NFD with edge spaces.
  noOpInput: (f) => ({
    barberId: f.barberId,
    displayName: `  ${f.name.normalize('NFD')}${NBSP}`,
    expectedVersion: 1,
  }),
  missingInput: () => ({ barberId: MISSING_ROW_ID, displayName: 'Thợ mới', expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

// T020. Lock target: the barber's location (read from the database, A5); no optional field.
const setBarberActiveRow = writeCase<BarberWithChildrenFixture, SetBarberActiveInput>({
  op: setBarberActive,
  setup: (db) => insertBarberWithChildrenFixture(db),
  call: (ctx, actor, input) => setBarberActive(actor, input, ctx),
  validInput: (f) => ({ barberId: f.barberId, active: false, expectedVersion: 1 }),
  // The fixture is active: requesting "active" again changes nothing.
  noOpInput: (f) => ({ barberId: f.barberId, active: true, expectedVersion: 1 }),
  missingInput: () => ({ barberId: MISSING_ROW_ID, active: false, expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

const deleteBarberRow = writeCase<BarberWithChildrenFixture, DeleteBarberInput>({
  op: deleteBarber,
  setup: (db) => insertBarberWithChildrenFixture(db),
  call: (ctx, actor, input) => deleteBarber(actor, input, ctx),
  deletesUnit: true,
  validInput: (f) => ({ barberId: f.barberId, expectedVersion: 1 }),
  // No noOpInput: a deletion is always a change (plan "Định nghĩa không đổi gì").
  missingInput: () => ({ barberId: MISSING_ROW_ID, expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

// --- Assignments (T021). ------------------------------------------------------------------------

// The whole set is required (R7-3); validInput adds `free` and keeps both assigned services.
const setBarberServicesRow = writeCase<BarberWithChildrenFixture, SetBarberServicesInput>({
  op: setBarberServices,
  setup: (db) => insertBarberWithChildrenFixture(db),
  call: (ctx, actor, input) => setBarberServices(actor, input, ctx),
  validInput: (f) => ({
    barberId: f.barberId,
    serviceIds: [...f.assigned, f.free],
    expectedVersion: 1,
  }),
  // VC-13: the same set in another order, one id in upper case and one duplicated.
  noOpInput: (f) => ({
    barberId: f.barberId,
    serviceIds: [f.assigned[1].toUpperCase(), f.assigned[0], f.assigned[1]],
    expectedVersion: 1,
  }),
  missingInput: (f) => ({ barberId: MISSING_ROW_ID, serviceIds: [f.free], expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

// --- Opening hours (T022). ----------------------------------------------------------------------

/** Opening hours of the fixture below: Monday (FIXTURE_WEEKDAY) 08:00-21:00, other days closed. */
export const OPENING_HOURS_FIXTURE = { weekday: FIXTURE_WEEKDAY, open: 480, close: 1260 } as const;

/** A location (versions 1) open on Monday 08:00-21:00 only, with no barber. */
export async function insertLocationWithHoursFixture(db: DbClient): Promise<LocationFixture> {
  const f = await insertLocationFixture(db);
  await db.sql`
    INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
    VALUES (${f.locationId}, ${OPENING_HOURS_FIXTURE.weekday}, ${OPENING_HOURS_FIXTURE.open},
            ${OPENING_HOURS_FIXTURE.close})`;
  return f;
}

// Unit location.schedule_version; locationSnapshot reads the opening_hours rows of the location.
// Every field has its key (R7-3): `closed` always, `open` / `close` with closed: false.
const setOpeningHoursRow = writeCase<LocationFixture, SetOpeningHoursInput>({
  op: setOpeningHours,
  setup: (db) => insertLocationWithHoursFixture(db),
  call: (ctx, actor, input) => setOpeningHours(actor, input, ctx),
  // Widens Monday (never blocked by D19, T023).
  validInput: (f) => ({
    locationId: f.locationId,
    weekday: OPENING_HOURS_FIXTURE.weekday,
    closed: false,
    open: '08:00',
    close: '22:00',
    expectedVersion: 1,
  }),
  // VC-13: the stored range of Monday again.
  noOpInput: (f) => ({
    locationId: f.locationId,
    weekday: OPENING_HOURS_FIXTURE.weekday,
    closed: false,
    open: '08:00',
    close: '21:00',
    expectedVersion: 1,
  }),
  missingInput: () => ({
    locationId: MISSING_ROW_ID,
    weekday: 7,
    closed: true,
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.locationId,
  snapshot: (db, f) => locationSnapshot(db, f.locationId),
});

// --- Weekly template (T024). --------------------------------------------------------------------

/**
 * The barber fixture with a second Monday template shift, 13:00-15:00 (the fixture already has
 * 09:00-12:00, inside Monday 08:00-21:00), so that the no-op input can list the same set in
 * another order (VC-13).
 */
async function insertBarberWithTwoShiftsFixture(db: DbClient): Promise<BarberWithChildrenFixture> {
  const f = await insertBarberWithChildrenFixture(db);
  await db.sql`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${f.barberId}, ${FIXTURE_WEEKDAY}, 780, 900)`;
  return f;
}

// Unit barber.schedule_version; barberSnapshot reads the template rows (B-17). `shifts` always
// has its key (R7-3).
const saveTemplateDayRow = writeCase<BarberWithChildrenFixture, SaveTemplateDayInput>({
  op: saveTemplateDay,
  setup: (db) => insertBarberWithTwoShiftsFixture(db),
  call: (ctx, actor, input) => saveTemplateDay(actor, input, ctx),
  // Drops 13:00-15:00 and moves the morning shift, inside the Monday hours.
  validInput: (f) => ({
    barberId: f.barberId,
    weekday: FIXTURE_WEEKDAY,
    shifts: [{ start: '08:00', end: '12:00' }],
    expectedVersion: 1,
  }),
  // VC-13 (b): the stored set in another order.
  noOpInput: (f) => ({
    barberId: f.barberId,
    weekday: FIXTURE_WEEKDAY,
    shifts: [
      { start: '13:00', end: '15:00' },
      { start: '09:00', end: '12:00' },
    ],
    expectedVersion: 1,
  }),
  missingInput: () => ({
    barberId: MISSING_ROW_ID,
    weekday: FIXTURE_WEEKDAY,
    shifts: [{ start: '09:00', end: '12:00' }],
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

// --- Exceptions (T026). -------------------------------------------------------------------------

/** The barber fixture plus the date its exception rows of T026 are on. */
type BarberWithExceptionFixture = BarberWithChildrenFixture & { exceptionDate: string };

/**
 * B-27: saveException refuses a date after today + 365 days, so FIXTURE_EXCEPTION_DATE (2099)
 * cannot be the date of these rows. The shared tests build their ctx without `now`, so the date
 * comes from the database clock: the Monday (FIXTURE_WEEKDAY) 7 to 13 days after today in Vietnam
 * time, far from both bounds, and still from today on when setOpeningHours (D19) reads it.
 */
async function nextFixtureMonday(db: DbClient): Promise<string> {
  const [row] = await db.sql<{ day: string }[]>`
    SELECT to_char(d + (7 + (8 - extract(isodow FROM d)::int) % 7), 'YYYY-MM-DD') AS day
    FROM (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS d) AS t`;
  return row!.day;
}

/**
 * The barber fixture with an exception on `exceptionDate`: 10:00-11:00 and, when `twoShifts`,
 * 13:00-15:00 (inside Monday 08:00-21:00), so that the no-op input can list the same set in
 * another order (VC-13). The 2099 exception of the base fixture stays.
 */
async function insertBarberWithExceptionFixture(
  db: DbClient,
  twoShifts: boolean,
): Promise<BarberWithExceptionFixture> {
  const f = await insertBarberWithChildrenFixture(db);
  const exceptionDate = await nextFixtureMonday(db);
  await db.sql`
    INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
    VALUES (${f.barberId}, ${exceptionDate}, 600, 660)`;
  if (twoShifts) {
    await db.sql`
      INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
      VALUES (${f.barberId}, ${exceptionDate}, 780, 900)`;
  }
  return { ...f, exceptionDate };
}

// Unit barber.schedule_version; barberSnapshot reads the exception rows (B-17). `shifts` always
// has its key (R7-3) and is never empty (D21).
const saveExceptionRow = writeCase<BarberWithExceptionFixture, SaveExceptionInput>({
  op: saveException,
  setup: (db) => insertBarberWithExceptionFixture(db, true),
  call: (ctx, actor, input) => saveException(actor, input, ctx),
  // Replaces both shifts of the exception day with one, inside the Monday hours.
  validInput: (f) => ({
    barberId: f.barberId,
    date: f.exceptionDate,
    shifts: [{ start: '08:00', end: '12:00' }],
    expectedVersion: 1,
  }),
  // VC-13 (b): the stored set in another order.
  noOpInput: (f) => ({
    barberId: f.barberId,
    date: f.exceptionDate,
    shifts: [
      { start: '13:00', end: '15:00' },
      { start: '10:00', end: '11:00' },
    ],
    expectedVersion: 1,
  }),
  missingInput: () => ({
    barberId: MISSING_ROW_ID,
    date: FIXTURE_EXCEPTION_DATE,
    shifts: [{ start: '09:00', end: '12:00' }],
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

// The barber stays, so the result carries newVersion (not { ok: true } as for an entity).
const deleteExceptionRow = writeCase<BarberWithExceptionFixture, DeleteExceptionInput>({
  op: deleteException,
  setup: (db) => insertBarberWithExceptionFixture(db, false),
  call: (ctx, actor, input) => deleteException(actor, input, ctx),
  deletesUnit: false,
  validInput: (f) => ({ barberId: f.barberId, date: f.exceptionDate, expectedVersion: 1 }),
  // No noOpInput: a deletion is always a change (plan "Định nghĩa không đổi gì").
  missingInput: () => ({
    barberId: MISSING_ROW_ID,
    date: FIXTURE_EXCEPTION_DATE,
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

// --- Location closures (T027). -----------------------------------------------------------------

/**
 * 'YYYY-MM-DD' of today + `days` in Vietnam time by the database clock. The shared tests build
 * their ctx without `now`, so the closure dates of these rows follow the real date (B-27: at most
 * today + 365; FR-011 (4): from today on).
 */
async function vnDayFromToday(db: DbClient, days: number): Promise<string> {
  const [row] = await db.sql<{ day: string }[]>`
    SELECT to_char((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + ${days}::int, 'YYYY-MM-DD')
      AS day`;
  return row!.day;
}

/** Stored reason of the closure fixture (G-9). */
const CLOSURE_FIXTURE_REASON = 'Sửa điện';

/**
 * A location (versions 1) with one closure from today + 10 to today + 12 (reason "Sửa điện"),
 * and a free range today + 20 .. today + 22 for the inputs that add or move a closure.
 */
type LocationWithClosureFixture = LocationFixture & {
  closureId: string;
  first: string;
  last: string;
  freeFrom: string;
  freeTo: string;
};

async function insertLocationWithClosureFixture(db: DbClient): Promise<LocationWithClosureFixture> {
  const f = await insertLocationFixture(db);
  const [first, last, freeFrom, freeTo] = [
    await vnDayFromToday(db, 10),
    await vnDayFromToday(db, 12),
    await vnDayFromToday(db, 20),
    await vnDayFromToday(db, 22),
  ];
  const [row] = await db.sql<{ id: string }[]>`
    INSERT INTO location_closure (location_id, days, reason)
    VALUES (${f.locationId}, daterange(${first}::date, ${last}::date, '[]'),
            ${CLOSURE_FIXTURE_REASON})
    RETURNING id`;
  return { ...f, closureId: row!.id, first, last, freeFrom, freeTo };
}

// Unit location.schedule_version; locationSnapshot reads the closures (id, range, reason,
// updated_at). An addition is always a change: no noOpInput.
const addLocationClosureRow = writeCase<LocationWithClosureFixture, AddLocationClosureInput>({
  op: addLocationClosure,
  setup: (db) => insertLocationWithClosureFixture(db),
  call: (ctx, actor, input) => addLocationClosure(actor, input, ctx),
  validInput: (f) => ({
    locationId: f.locationId,
    from: f.freeFrom,
    to: f.freeTo,
    reason: 'Nghỉ lễ',
    expectedVersion: 1,
  }),
  missingInput: (f) => ({
    locationId: MISSING_ROW_ID,
    from: f.freeFrom,
    to: f.freeTo,
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.locationId,
  snapshot: (db, f) => locationSnapshot(db, f.locationId),
});

// The reason key is always sent (R7-3 (a)).
const updateLocationClosureRow = writeCase<LocationWithClosureFixture, UpdateLocationClosureInput>({
  op: updateLocationClosure,
  setup: (db) => insertLocationWithClosureFixture(db),
  call: (ctx, actor, input) => updateLocationClosure(actor, input, ctx),
  // Moves the closure to the free range with another reason.
  validInput: (f) => ({
    closureId: f.closureId,
    from: f.freeFrom,
    to: f.freeTo,
    reason: 'Nghỉ lễ',
    expectedVersion: 1,
  }),
  // VC-13 (b): the stored range, the stored reason in NFD with edge spaces.
  noOpInput: (f) => ({
    closureId: f.closureId,
    from: f.first,
    to: f.last,
    reason: `  ${CLOSURE_FIXTURE_REASON.normalize('NFD')}${NBSP}`,
    expectedVersion: 1,
  }),
  missingInput: (f) => ({
    closureId: MISSING_ROW_ID,
    from: f.freeFrom,
    to: f.freeTo,
    reason: null,
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.locationId,
  snapshot: (db, f) => locationSnapshot(db, f.locationId),
});

// The location stays, so the result carries newVersion (B-29).
const deleteLocationClosureRow = writeCase<LocationWithClosureFixture, DeleteLocationClosureInput>({
  op: deleteLocationClosure,
  setup: (db) => insertLocationWithClosureFixture(db),
  call: (ctx, actor, input) => deleteLocationClosure(actor, input, ctx),
  deletesUnit: false,
  validInput: (f) => ({ closureId: f.closureId, expectedVersion: 1 }),
  // No noOpInput: a deletion is always a change (plan "Định nghĩa không đổi gì").
  missingInput: () => ({ closureId: MISSING_ROW_ID, expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.locationId,
  snapshot: (db, f) => locationSnapshot(db, f.locationId),
});

// --- Barber time off (T028). --------------------------------------------------------------------

/**
 * The barber fixture (versions 1, with its child rows of B-17, the 2099 time off included) with
 * one more time off from today + 10 to today + 12, and a free range today + 20 .. today + 22 for
 * the inputs that add or move a time off. Dates by the database clock, as for the closures.
 */
type BarberWithTimeOffFixture = BarberWithChildrenFixture & {
  timeOffId: string;
  first: string;
  last: string;
  freeFrom: string;
  freeTo: string;
};

async function insertBarberWithTimeOffFixture(db: DbClient): Promise<BarberWithTimeOffFixture> {
  const f = await insertBarberWithChildrenFixture(db);
  const [first, last, freeFrom, freeTo] = [
    await vnDayFromToday(db, 10),
    await vnDayFromToday(db, 12),
    await vnDayFromToday(db, 20),
    await vnDayFromToday(db, 22),
  ];
  const [row] = await db.sql<{ id: string }[]>`
    INSERT INTO barber_time_off (barber_id, days)
    VALUES (${f.barberId}, daterange(${first}::date, ${last}::date, '[]'))
    RETURNING id`;
  return { ...f, timeOffId: row!.id, first, last, freeFrom, freeTo };
}

// Unit barber.schedule_version; barberSnapshot reads the time off rows (id, range, updated_at).
// No reason key (G-9). An addition is always a change: no noOpInput.
const addBarberTimeOffRow = writeCase<BarberWithTimeOffFixture, AddBarberTimeOffInput>({
  op: addBarberTimeOff,
  setup: (db) => insertBarberWithTimeOffFixture(db),
  call: (ctx, actor, input) => addBarberTimeOff(actor, input, ctx),
  validInput: (f) => ({
    barberId: f.barberId,
    from: f.freeFrom,
    to: f.freeTo,
    expectedVersion: 1,
  }),
  missingInput: (f) => ({
    barberId: MISSING_ROW_ID,
    from: f.freeFrom,
    to: f.freeTo,
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

const updateBarberTimeOffRow = writeCase<BarberWithTimeOffFixture, UpdateBarberTimeOffInput>({
  op: updateBarberTimeOff,
  setup: (db) => insertBarberWithTimeOffFixture(db),
  call: (ctx, actor, input) => updateBarberTimeOff(actor, input, ctx),
  // Moves the time off to the free range (another start: delete + add).
  validInput: (f) => ({
    timeOffId: f.timeOffId,
    from: f.freeFrom,
    to: f.freeTo,
    expectedVersion: 1,
  }),
  // VC-13 (b): the stored range (no reason to compare, G-9).
  noOpInput: (f) => ({ timeOffId: f.timeOffId, from: f.first, to: f.last, expectedVersion: 1 }),
  missingInput: (f) => ({
    timeOffId: MISSING_ROW_ID,
    from: f.freeFrom,
    to: f.freeTo,
    expectedVersion: 1,
  }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

// The barber stays, so the result carries newVersion (B-29).
const deleteBarberTimeOffRow = writeCase<BarberWithTimeOffFixture, DeleteBarberTimeOffInput>({
  op: deleteBarberTimeOff,
  setup: (db) => insertBarberWithTimeOffFixture(db),
  call: (ctx, actor, input) => deleteBarberTimeOff(actor, input, ctx),
  deletesUnit: false,
  validInput: (f) => ({ timeOffId: f.timeOffId, expectedVersion: 1 }),
  // No noOpInput: a deletion is always a change (plan "Định nghĩa không đổi gì").
  missingInput: () => ({ timeOffId: MISSING_ROW_ID, expectedVersion: 1 }),
  lockTarget: (f) => ({ table: 'location', id: f.locationId }),
  unitId: (f) => f.barberId,
  snapshot: (db, f) => barberSnapshot(db, f.barberId),
});

/**
 * Rows of every write op (T015, T016: the location ops; T017: createService, updateService;
 * T018: setServiceActive, deleteService; T019: createBarber, renameBarber; T020:
 * setBarberActive, deleteBarber; T021: setBarberServices; T022: setOpeningHours; T024:
 * saveTemplateDay; T026: saveException, deleteException; T027: addLocationClosure,
 * updateLocationClosure, deleteLocationClosure; T028: addBarberTimeOff, updateBarberTimeOff,
 * deleteBarberTimeOff).
 */
export const WRITE_CASES: readonly WriteCase[] = [
  createLocationRow,
  updateLocationRow,
  setLocationActiveRow,
  deleteLocationRow,
  createServiceRow,
  updateServiceRow,
  setServiceActiveRow,
  deleteServiceRow,
  createBarberRow,
  renameBarberRow,
  setBarberActiveRow,
  deleteBarberRow,
  setBarberServicesRow,
  setOpeningHoursRow,
  saveTemplateDayRow,
  saveExceptionRow,
  deleteExceptionRow,
  addLocationClosureRow,
  updateLocationClosureRow,
  deleteLocationClosureRow,
  addBarberTimeOffRow,
  updateBarberTimeOffRow,
  deleteBarberTimeOffRow,
];
