// Drizzle declarations written by hand to match the SQL migrations in migrations/ (GT-3: no
// drizzle-kit). The SQL files are the source of truth; tests/integration/db/*.test.ts check that
// every table, column and named constraint declared here exists in the migrated database.
// Constraint names are stable: src/server/db/errors.ts maps database errors by constraint name.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // Kept current by the set_updated_at() trigger.
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

// ---------------------------------------------------------------------------------------------
// 0001_catalog (T005)
// ---------------------------------------------------------------------------------------------

export const location = pgTable(
  'location',
  {
    id: uuid('id').notNull().defaultRandom(),
    name: varchar('name', { length: 100 }).notNull(),
    nameKey: text('name_key')
      .notNull()
      .generatedAlwaysAs(sql`lower(name)`),
    address: varchar('address', { length: 200 }).notNull(),
    phone: varchar('phone', { length: 11 }).notNull(),
    active: boolean('active').notNull().default(true),
    version: integer('version').notNull().default(1),
    scheduleVersion: integer('schedule_version').notNull().default(1),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'location_pkey', columns: [t.id] }),
    check('location_name_check', sql`${t.name} = btrim(${t.name}) AND ${t.name} <> ''`),
    unique('location_name_key_unique').on(t.nameKey),
    check('location_phone_check', sql`${t.phone} ~ '^0[0-9]{9,10}$'`),
    check('location_version_check', sql`${t.version} > 0`),
    check('location_schedule_version_check', sql`${t.scheduleVersion} > 0`),
  ],
);

export const service = pgTable(
  'service',
  {
    id: uuid('id').notNull().defaultRandom(),
    name: varchar('name', { length: 100 }).notNull(),
    nameKey: text('name_key')
      .notNull()
      .generatedAlwaysAs(sql`lower(name)`),
    description: varchar('description', { length: 500 }),
    durationMin: smallint('duration_min').notNull(),
    priceVnd: integer('price_vnd').notNull(),
    active: boolean('active').notNull().default(true),
    version: integer('version').notNull().default(1),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'service_pkey', columns: [t.id] }),
    check('service_name_check', sql`${t.name} = btrim(${t.name}) AND ${t.name} <> ''`),
    unique('service_name_key_unique').on(t.nameKey),
    check(
      'service_duration_min_check',
      sql`${t.durationMin} BETWEEN 30 AND 240 AND ${t.durationMin} % 30 = 0`,
    ),
    check('service_price_vnd_check', sql`${t.priceVnd} > 0`),
    check('service_version_check', sql`${t.version} > 0`),
  ],
);

/**
 * NFR-006: display name only. Trigger `barber_location_id_immutable` (23514) blocks changing
 * location_id (A5, FR-004 (3)).
 */
export const barber = pgTable(
  'barber',
  {
    id: uuid('id').notNull().defaultRandom(),
    locationId: uuid('location_id').notNull(),
    displayName: varchar('display_name', { length: 50 }).notNull(),
    nameKey: text('name_key')
      .notNull()
      .generatedAlwaysAs(sql`lower(display_name)`),
    active: boolean('active').notNull().default(true),
    version: integer('version').notNull().default(1),
    servicesVersion: integer('services_version').notNull().default(1),
    scheduleVersion: integer('schedule_version').notNull().default(1),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'barber_pkey', columns: [t.id] }),
    foreignKey({
      name: 'barber_location_id_fkey',
      columns: [t.locationId],
      foreignColumns: [location.id],
    }).onDelete('restrict'),
    check(
      'barber_display_name_check',
      sql`${t.displayName} = btrim(${t.displayName}) AND ${t.displayName} <> ''`,
    ),
    unique('barber_location_name_key_unique').on(t.locationId, t.nameKey),
    // Reserved for F3 (FR-013): appointment(barber_id, location_id) references this pair.
    unique('barber_id_location_id_unique').on(t.id, t.locationId),
    check('barber_version_check', sql`${t.version} > 0`),
    check('barber_services_version_check', sql`${t.servicesVersion} > 0`),
    check('barber_schedule_version_check', sql`${t.scheduleVersion} > 0`),
  ],
);

export const barberService = pgTable(
  'barber_service',
  {
    barberId: uuid('barber_id').notNull(),
    serviceId: uuid('service_id').notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'barber_service_pkey', columns: [t.barberId, t.serviceId] }),
    foreignKey({
      name: 'barber_service_barber_id_fkey',
      columns: [t.barberId],
      foreignColumns: [barber.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'barber_service_service_id_fkey',
      columns: [t.serviceId],
      foreignColumns: [service.id],
    }).onDelete('cascade'),
    index('barber_service_service_id_idx').on(t.serviceId),
  ],
);

// ---------------------------------------------------------------------------------------------
// 0002_schedule (T006). EXCLUDE USING gist constraints cannot be declared in Drizzle; they exist
// in the SQL: shift_template_no_overlap, shift_exception_no_overlap, location_closure_no_overlap,
// barber_time_off_no_overlap (23P01).
// ---------------------------------------------------------------------------------------------

/** PostgreSQL `daterange`, read and written in its text form, e.g. `[2026-12-07,2026-12-09)`. */
const daterange = customType<{ data: string; driverData: string }>({
  dataType: () => 'daterange',
});

const timeOfDayCheck = (start: unknown, end: unknown) =>
  sql`${start} >= 0 AND ${end} <= 1410 AND ${start} < ${end} AND ${start} % 30 = 0 AND ${end} % 30 = 0`;

const finiteDaysCheck = (days: unknown) =>
  sql`NOT isempty(${days}) AND NOT lower_inf(${days}) AND NOT upper_inf(${days})`;

/** No row for a weekday means closed that day (FR-008 (5)). */
export const openingHours = pgTable(
  'opening_hours',
  {
    locationId: uuid('location_id').notNull(),
    weekday: smallint('weekday').notNull(),
    openMin: smallint('open_min').notNull(),
    closeMin: smallint('close_min').notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'opening_hours_pkey', columns: [t.locationId, t.weekday] }),
    foreignKey({
      name: 'opening_hours_location_id_fkey',
      columns: [t.locationId],
      foreignColumns: [location.id],
    }).onDelete('cascade'),
    check('opening_hours_weekday_check', sql`${t.weekday} BETWEEN 1 AND 7`),
    check('opening_hours_time_check', timeOfDayCheck(t.openMin, t.closeMin)),
  ],
);

export const shiftTemplate = pgTable(
  'shift_template',
  {
    id: uuid('id').notNull().defaultRandom(),
    barberId: uuid('barber_id').notNull(),
    weekday: smallint('weekday').notNull(),
    startMin: smallint('start_min').notNull(),
    endMin: smallint('end_min').notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'shift_template_pkey', columns: [t.id] }),
    foreignKey({
      name: 'shift_template_barber_id_fkey',
      columns: [t.barberId],
      foreignColumns: [barber.id],
    }).onDelete('cascade'),
    check('shift_template_weekday_check', sql`${t.weekday} BETWEEN 1 AND 7`),
    check('shift_template_time_check', timeOfDayCheck(t.startMin, t.endMin)),
  ],
);

/** At least one row for (barber, date) means that date has an exception (D21). */
export const shiftException = pgTable(
  'shift_exception',
  {
    id: uuid('id').notNull().defaultRandom(),
    barberId: uuid('barber_id').notNull(),
    workDate: date('work_date', { mode: 'string' }).notNull(),
    startMin: smallint('start_min').notNull(),
    endMin: smallint('end_min').notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'shift_exception_pkey', columns: [t.id] }),
    foreignKey({
      name: 'shift_exception_barber_id_fkey',
      columns: [t.barberId],
      foreignColumns: [barber.id],
    }).onDelete('cascade'),
    check('shift_exception_time_check', timeOfDayCheck(t.startMin, t.endMin)),
    index('shift_exception_barber_id_work_date_idx').on(t.barberId, t.workDate),
  ],
);

/** Whole-day closures (FR-011). `reason` is internal and never public (G-9, FR-016 (5)). */
export const locationClosure = pgTable(
  'location_closure',
  {
    id: uuid('id').notNull().defaultRandom(),
    locationId: uuid('location_id').notNull(),
    days: daterange('days').notNull(),
    reason: varchar('reason', { length: 200 }),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'location_closure_pkey', columns: [t.id] }),
    foreignKey({
      name: 'location_closure_location_id_fkey',
      columns: [t.locationId],
      foreignColumns: [location.id],
    }).onDelete('cascade'),
    check('location_closure_days_check', finiteDaysCheck(t.days)),
  ],
);

export const barberTimeOff = pgTable(
  'barber_time_off',
  {
    id: uuid('id').notNull().defaultRandom(),
    barberId: uuid('barber_id').notNull(),
    days: daterange('days').notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'barber_time_off_pkey', columns: [t.id] }),
    foreignKey({
      name: 'barber_time_off_barber_id_fkey',
      columns: [t.barberId],
      foreignColumns: [barber.id],
    }).onDelete('cascade'),
    check('barber_time_off_days_check', finiteDaysCheck(t.days)),
  ],
);

// ---------------------------------------------------------------------------------------------
// 0003_audit_roles (T007)
// ---------------------------------------------------------------------------------------------

export type ServiceAuditAction = 'create' | 'update' | 'deactivate' | 'reactivate' | 'delete';
export type ServiceAuditChange = { field: string; before: unknown; after: unknown };

/**
 * Append-only log (FR-003, D12): triggers `service_audit_append_only` / `service_audit_no_truncate`
 * block UPDATE, DELETE and TRUNCATE for every role; app_runtime may only SELECT and INSERT.
 * `id` is an identity column (never supplied by clients, QĐ-G2-2). No foreign keys on purpose.
 */
export const serviceAudit = pgTable(
  'service_audit',
  {
    id: bigint('id', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
    serviceId: uuid('service_id').notNull(),
    serviceName: varchar('service_name', { length: 100 }).notNull(),
    action: text('action').$type<ServiceAuditAction>().notNull(),
    changes: jsonb('changes').$type<ServiceAuditChange[]>().notNull(),
    actorUserId: uuid('actor_user_id').notNull(),
    actorName: varchar('actor_name', { length: 100 }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'service_audit_pkey', columns: [t.id] }),
    check(
      'service_audit_action_check',
      sql`${t.action} IN ('create', 'update', 'deactivate', 'reactivate', 'delete')`,
    ),
    index('service_audit_service_id_idx').on(t.serviceId, t.id),
  ],
);

/** Every table declared above, in migration order (used by the schema-match tests). */
export const tables = {
  location,
  service,
  barber,
  barberService,
  openingHours,
  shiftTemplate,
  shiftException,
  locationClosure,
  barberTimeOff,
  serviceAudit,
};
