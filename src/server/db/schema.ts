// Drizzle declarations written by hand to match the SQL migrations in migrations/ (GT-3: no
// drizzle-kit). The SQL files are the source of truth; tests/integration/db/*.test.ts check that
// every table, column and named constraint declared here exists in the migrated database.
// Constraint names are stable: src/server/db/errors.ts maps database errors by constraint name.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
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

/** Every table declared above, in migration order (used by the schema-match tests). */
export const tables = { location, service, barber, barberService };
