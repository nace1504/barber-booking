// Invariant queries run after concurrency tests (tasks.md "Quy ước test đồng thời" item 6, T013).
// Each query returns the violating rows; an empty result means the invariant holds.
import type { Sql } from 'postgres';

/** Fixed VN "today" for exception checks; default: the database date in Asia/Ho_Chi_Minh. */
export type InvariantOptions = { today?: string };

export type ShiftOutsideHours = {
  source: 'template' | 'exception';
  shift_id: string;
  barber_id: string;
  location_id: string;
  weekday: number;
  work_date: string | null;
  start_min: number;
  end_min: number;
};

/**
 * D5 / D19: no shift outside the opening hours of its weekday (closed weekday included).
 * Template shifts: always. Exception shifts: only dates from today on (past exceptions are not
 * re-checked when hours change, plan flow 3).
 */
export async function shiftsOutsideOpeningHours(
  sql: Sql,
  options: InvariantOptions = {},
): Promise<ShiftOutsideHours[]> {
  const today = options.today ?? null;
  return sql<ShiftOutsideHours[]>`
    WITH shifts AS (
      SELECT 'template' AS source, t.id AS shift_id, t.barber_id, t.weekday::int AS weekday,
             NULL::text AS work_date, t.start_min::int AS start_min, t.end_min::int AS end_min
      FROM shift_template t
      UNION ALL
      SELECT 'exception', e.id, e.barber_id, extract(isodow FROM e.work_date)::int,
             e.work_date::text, e.start_min::int, e.end_min::int
      FROM shift_exception e
      WHERE e.work_date >= COALESCE(${today}::date,
                                    (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
    )
    SELECT s.source, s.shift_id, s.barber_id, b.location_id, s.weekday, s.work_date,
           s.start_min, s.end_min
    FROM shifts s
    JOIN barber b ON b.id = s.barber_id
    LEFT JOIN opening_hours h ON h.location_id = b.location_id AND h.weekday = s.weekday
    WHERE h.location_id IS NULL OR s.start_min < h.open_min OR s.end_min > h.close_min
    ORDER BY s.source, s.shift_id`;
}

export type OrphanBarber = { barber_id: string; location_id: string };

/**
 * FR-007 / D20: no barber belongs to a deleted (missing) location.
 *
 * Limitation (review G1): the FK `barber_location_id_fkey` (ON DELETE RESTRICT) already makes this
 * impossible, so the query can only go red if that FK is dropped (as invariants.test.ts does). It
 * is a safety net for schema regressions, not evidence about the locking of deleteLocation.
 */
export async function barbersOfDeletedLocation(sql: Sql): Promise<OrphanBarber[]> {
  return sql<OrphanBarber[]>`
    SELECT b.id AS barber_id, b.location_id
    FROM barber b
    WHERE NOT EXISTS (SELECT 1 FROM location l WHERE l.id = b.location_id)
    ORDER BY b.id`;
}

export type LateAssignment = { barber_id: string; service_id: string };

/**
 * FR-005: no assignment to an inactive service created after the service was deactivated.
 * The schema has no `deactivated_at` column, so the deactivation time is approximated by
 * `service.updated_at` (the last write to an inactive service is its deactivation unless it was
 * edited while inactive, which can only hide, never invent, a violation).
 *
 * Limitation (review N2): `created_at` and `updated_at` are `now()`, i.e. the START time of their
 * transactions, not the commit time. When the assigning transaction starts before the
 * deactivating one but commits after it (the race FR-005 is about), `bs.created_at` is earlier
 * than `s.updated_at` and the violation is missed. This query therefore misses roughly half of
 * the violating interleavings; the FR-005 concurrency test (T021) must check the loser's result
 * directly (error code, assignment absent), not rely on this invariant.
 *
 * WARNING (T021, backlog B-18): it also gives FALSE POSITIVES under a race. Comparing
 * transaction start times reports the valid order "assign commits, then deactivate" whenever the
 * assigning transaction happened to BEGIN after the deactivating one (seen in the reverse checks
 * of T021). Do not assert it empty after a concurrent assign/deactivate run; the T021 50x tests
 * skip it and check the loser's result and the hook order instead. To be fixed or dropped in T034.
 */
export async function assignmentsToInactiveServiceCreatedAfterDeactivation(
  sql: Sql,
): Promise<LateAssignment[]> {
  return sql<LateAssignment[]>`
    SELECT bs.barber_id, bs.service_id
    FROM barber_service bs
    JOIN service s ON s.id = bs.service_id
    WHERE NOT s.active AND bs.created_at > s.updated_at
    ORDER BY bs.barber_id, bs.service_id`;
}

export type EmptyException = { barber_id: string; work_date: string };

/**
 * D21: an exception day always has at least one real shift (start < end). A (barber, date) has an
 * exception when it has at least one row, so the violation is a day whose rows are all empty.
 *
 * Limitation (review G1): the CHECK `shift_exception_time_check` (start < end) already rejects an
 * empty row, so this query can only go red if that CHECK is dropped (as invariants.test.ts
 * does). It guards against schema regressions; "deleting the last shift of an exception day" is a
 * service-layer rule that T026 must test directly.
 */
export async function exceptionsWithoutShift(sql: Sql): Promise<EmptyException[]> {
  return sql<EmptyException[]>`
    SELECT e.barber_id, e.work_date::text AS work_date
    FROM shift_exception e
    GROUP BY e.barber_id, e.work_date
    HAVING count(*) FILTER (WHERE e.start_min < e.end_min) = 0
    ORDER BY e.barber_id, e.work_date`;
}

export type InvariantReport = {
  shiftsOutsideOpeningHours: ShiftOutsideHours[];
  barbersOfDeletedLocation: OrphanBarber[];
  assignmentsToInactiveServiceCreatedAfterDeactivation: LateAssignment[];
  exceptionsWithoutShift: EmptyException[];
};

/** Runs every invariant query. */
export async function checkInvariants(
  sql: Sql,
  options: InvariantOptions = {},
): Promise<InvariantReport> {
  return {
    shiftsOutsideOpeningHours: await shiftsOutsideOpeningHours(sql, options),
    barbersOfDeletedLocation: await barbersOfDeletedLocation(sql),
    assignmentsToInactiveServiceCreatedAfterDeactivation:
      await assignmentsToInactiveServiceCreatedAfterDeactivation(sql),
    exceptionsWithoutShift: await exceptionsWithoutShift(sql),
  };
}

/** Throws with the violating rows when any invariant fails (call after each concurrency run). */
export async function assertInvariants(sql: Sql, options: InvariantOptions = {}): Promise<void> {
  const report = await checkInvariants(sql, options);
  const failing = Object.entries(report).filter(([, rows]) => (rows as unknown[]).length > 0);
  if (failing.length > 0) {
    throw new Error(
      `invariants violated: ${failing
        .map(([name, rows]) => `${name} ${JSON.stringify(rows)}`)
        .join('; ')}`,
    );
  }
}
