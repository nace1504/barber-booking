// eligibleBarbers (T030; FR-015 (1), FR-005 (1)(2)(3), FR-006 (3)-(6), FR-014 "T đủ điều kiện cho
// S"). Internal function for F3/F4 (plan "Giao diện": no actor, no permission check; listed in
// READ_OPS). One statement.
//
// Barber T of location B is eligible for service S when, at the time of the read: T is active, T
// belongs to B, B is active, T is assigned S, and S is active. An inactive location has no
// eligible barber (owner decision 2026-12-01: handled here, not in ScheduleData). Assignments are
// kept while a service, a barber or a location is inactive (FR-006 (4)), so reactivating restores
// eligibility without assigning again.
import { getDbClient } from '../db/client';
import { runRead } from './read';
import type { ReadContext } from './types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same test as resolve.ts / assignments.ts (B-06: to be merged into one helper). */
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_RE.test(value);

/**
 * Ids of the barbers of `locationId` eligible for `serviceId` (see the file comment), sorted by
 * id. A location or service that does not exist, or an id that is not a UUID, has no eligible
 * barber: the result is [] (no error; an id that is not a UUID sends no query). Any database error
 * → AppError (runRead, C1).
 */
export async function eligibleBarbers(
  locationId: string,
  serviceId: string,
  ctx: ReadContext = {},
): Promise<string[]> {
  if (!isUuid(locationId) || !isUuid(serviceId)) return [];
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const rows = await db.sql<{ id: string }[]>`
      SELECT b.id
      FROM barber b
      JOIN location l ON l.id = b.location_id
      JOIN barber_service bs ON bs.barber_id = b.id
      JOIN service s ON s.id = bs.service_id
      WHERE b.location_id = ${locationId.toLowerCase()}
        AND bs.service_id = ${serviceId.toLowerCase()}
        AND b.active AND l.active AND s.active
      ORDER BY b.id`;
    return rows.map((row) => row.id);
  });
}
