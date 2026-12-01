// publicCatalog (T031; FR-015 (2), FR-016 (5), FR-006 (1)-(5) customer side, FR-002 (7),
// FR-004 (6), NFR-004, GA-10, TM-11, QĐ-G2-2). The only catalog read open to customers: no actor,
// no permission (plan "Giao diện": "công khai").
//
// What a customer may see (FR-016 "Khách ... chỉ đọc được"), and nothing else (TM-11 allowlist):
//   - active locations: id, name, address, phone;
//   - per location, the active services with at least one eligible barber there: id, name,
//     description, duration, price;
//   - per service, the barbers of that location eligible for it: id, display name.
// Never: the active flag, versions, closure or time-off reasons, the service log, inactive or
// ineligible entities, schedule data. The query selects only the allowlisted columns, and each DTO
// is built field by field from them (no spread of a row), so a column added later cannot leak.
// UUIDs of active entities are public (QĐ-G2-2: customers need them to book).
//
// Eligibility is the rule of eligibleBarbers (eligibility.ts, FR-015 (1)): barber active, of the
// location, location active, service assigned and active. It is written again here as one
// statement for the whole catalog (calling eligibleBarbers per location and service would be one
// statement per pair); public-catalog.test.ts checks both agree on every pair.
import { compareVi } from '../../lib/normalize';
import { getDbClient } from '../db/client';
import { STATEMENT_TIMEOUT_MS } from '../db/config';
import { isUuid } from './eligibility';
import { runRead } from './read';
import type { ReadContext } from './types';

/** A barber as customers see it. */
export type PublicBarber = { id: string; displayName: string };

/** A service as customers see it, with the barbers of the location eligible for it. */
export type PublicService = {
  id: string;
  name: string;
  description: string | null;
  durationMin: number;
  priceVnd: number;
  barbers: PublicBarber[];
};

/** A location as customers see it, with its services that have an eligible barber. */
export type PublicLocation = {
  id: string;
  name: string;
  address: string;
  phone: string;
  services: PublicService[];
};

/** One row per (location, eligible service, eligible barber); service/barber null if none. */
type PublicRow = {
  location_id: string;
  location_name: string;
  address: string;
  phone: string;
  service_id: string | null;
  service_name: string | null;
  description: string | null;
  duration_min: number | null;
  price_vnd: number | null;
  barber_id: string | null;
  display_name: string | null;
};

const byName = <T extends { id: string; name: string }>(a: T, b: T): number =>
  compareVi(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const byDisplayName = (a: PublicBarber, b: PublicBarber): number =>
  compareVi(a.displayName, b.displayName) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * A column the query guarantees (inner joins on NOT NULL columns) but that came back null: the
 * query or the schema is broken. A plain Error, so runRead reports INTERNAL_ERROR (C1); the message
 * names no value.
 */
function required<T>(value: T | null): T {
  if (value === null) throw new Error('publicCatalog: incomplete catalog row');
  return value;
}

/** `statement_timeout` of the read: ctx.statementTimeoutMs (tests only), 1..STATEMENT_TIMEOUT_MS. */
function statementTimeoutMs(ctx: ReadContext): number {
  const value = ctx.statementTimeoutMs;
  if (value === undefined) return STATEMENT_TIMEOUT_MS;
  if (!Number.isInteger(value) || value < 1 || value > STATEMENT_TIMEOUT_MS) {
    throw new Error(
      `statementTimeoutMs must be an integer from 1 to ${STATEMENT_TIMEOUT_MS} (milliseconds).`,
    );
  }
  return value;
}

function toCatalog(rows: readonly PublicRow[]): PublicLocation[] {
  const locations = new Map<string, PublicLocation>();
  const services = new Map<string, PublicService>();
  for (const row of rows) {
    let location = locations.get(row.location_id);
    if (!location) {
      location = {
        id: row.location_id,
        name: row.location_name,
        address: row.address,
        phone: row.phone,
        services: [],
      };
      locations.set(row.location_id, location);
    }
    // LEFT JOIN: an active location without any eligible service has one row of nulls.
    if (row.service_id === null && row.barber_id === null) continue;
    const serviceId = required(row.service_id);
    const key = `${row.location_id}|${serviceId}`;
    let service = services.get(key);
    if (!service) {
      service = {
        id: serviceId,
        name: required(row.service_name),
        description: row.description,
        durationMin: required(row.duration_min),
        priceVnd: required(row.price_vnd),
        barbers: [],
      };
      services.set(key, service);
      location.services.push(service);
    }
    service.barbers.push({ id: required(row.barber_id), displayName: required(row.display_name) });
  }
  const result = [...locations.values()].sort(byName);
  for (const location of result) {
    location.services.sort(byName);
    for (const service of location.services) service.barbers.sort(byDisplayName);
  }
  return result;
}

/**
 * The customer catalog (see the file comment), sorted by name in Vietnamese order at every level
 * (GA-10: locations, services by name; barbers by display name). Read on every call, never cached
 * (NFR-004). With `locationId`: only that location, and [] when it is not a UUID, does not exist
 * or is inactive (the three cases look the same to a customer; no query when not a UUID).
 *
 * One SELECT in a READ ONLY transaction with `statement_timeout` = STATEMENT_TIMEOUT_MS, or
 * ctx.statementTimeoutMs in tests (B-50: this read is open to anyone, so it must not run
 * unbounded); a timeout → 503 BUSY, any other database error → INTERNAL_ERROR (runRead, C1).
 */
export async function publicCatalog(
  locationId?: string,
  ctx: ReadContext = {},
): Promise<PublicLocation[]> {
  const timeout = `${statementTimeoutMs(ctx)}ms`;
  if (locationId !== undefined && !isUuid(locationId)) return [];
  const only = locationId === undefined ? null : locationId.toLowerCase();
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const rows = (await db.sql.begin('read only', async (sql) => {
      await sql`SELECT set_config('statement_timeout', ${timeout}, true)`;
      return sql<PublicRow[]>`
        SELECT l.id AS location_id, l.name AS location_name, l.address, l.phone,
               e.service_id, e.service_name, e.description, e.duration_min, e.price_vnd,
               e.barber_id, e.display_name
        FROM location l
        LEFT JOIN LATERAL (
          SELECT s.id AS service_id, s.name AS service_name, s.description, s.duration_min,
                 s.price_vnd, b.id AS barber_id, b.display_name
          FROM barber b
          JOIN barber_service bs ON bs.barber_id = b.id
          JOIN service s ON s.id = bs.service_id
          WHERE b.location_id = l.id AND b.active AND s.active
        ) e ON true
        WHERE l.active AND (${only}::uuid IS NULL OR l.id = ${only}::uuid)`;
    })) as PublicRow[];
    return toCatalog(rows);
  });
}
