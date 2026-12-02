// Maps Postgres errors to application errors by SQLSTATE + constraint name (ADR-0002 Q3).
// Constraint names come from migrations 0001-0003 (docs/reports/6-catalog/P4-T005-T007.md);
// renaming a constraint there requires updating this table.
import { AppError } from '../errors';

/** The fields of a postgres.js `PostgresError` this module relies on. */
export type PgErrorLike = {
  name: 'PostgresError';
  code: string;
  constraint_name?: string | undefined;
  table_name?: string | undefined;
};

export function isPgError(error: unknown): error is PgErrorLike {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { name?: unknown; code?: unknown };
  return e.name === 'PostgresError' && typeof e.code === 'string';
}

/** Finds a Postgres error in a cause chain (Drizzle wraps driver errors in DrizzleQueryError). */
export function findPgError(error: unknown): PgErrorLike | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth += 1) {
    if (isPgError(current)) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export const DB_MESSAGES = {
  locationNameTaken: 'Tên cơ sở đã tồn tại',
  serviceNameTaken: 'Tên dịch vụ đã tồn tại',
  barberNameTaken: 'Tên thợ đã tồn tại ở cơ sở này',
  barberServiceTaken: 'Thợ đã được gán dịch vụ này',
  openingHoursTaken: 'Giờ mở cửa của ngày này đã có',
  duplicate: 'Dữ liệu đã tồn tại',
  shiftOverlap: 'Ca làm việc bị trùng với ca khác',
  closureOverlap: 'Ngày nghỉ bị trùng với ngày nghỉ đã có',
  overlap: 'Dữ liệu bị trùng thời gian',
  deleteBarbersFirst: 'Cơ sở còn thợ, phải xóa thợ trước',
  deactivateOnly: 'Dữ liệu đang được sử dụng nên không thể xóa, chỉ có thể ngừng hoạt động',
  invalid: 'Dữ liệu không hợp lệ',
  barberLocationImmutable: 'Không thể chuyển thợ sang cơ sở khác',
} as const;

const UNIQUE_MESSAGES: Readonly<Record<string, string>> = {
  location_name_key_unique: DB_MESSAGES.locationNameTaken,
  service_name_key_unique: DB_MESSAGES.serviceNameTaken,
  barber_location_name_key_unique: DB_MESSAGES.barberNameTaken,
  barber_service_pkey: DB_MESSAGES.barberServiceTaken,
  opening_hours_pkey: DB_MESSAGES.openingHoursTaken,
};

const EXCLUDE_MESSAGES: Readonly<Record<string, string>> = {
  shift_template_no_overlap: DB_MESSAGES.shiftOverlap,
  shift_exception_no_overlap: DB_MESSAGES.shiftOverlap,
  location_closure_no_overlap: DB_MESSAGES.closureOverlap,
  barber_time_off_no_overlap: DB_MESSAGES.closureOverlap,
};

const CHECK_MESSAGES: Readonly<Record<string, string>> = {
  barber_location_id_immutable: DB_MESSAGES.barberLocationImmutable,
};

/** Lock timeout, deadlock, serialization failure: retried by the write helper (T011), then BUSY. */
export const RETRYABLE_SQLSTATES: ReadonlySet<string> = new Set(['55P03', '40P01', '40001']);

/**
 * statement_timeout (57014, query_canceled): BUSY but never retried (owner decision after T011):
 * a statement that already ran for the full statement_timeout would likely time out again.
 */
export const STATEMENT_TIMEOUT_SQLSTATE = '57014';

export type DbErrorContext = {
  /**
   * `delete` when the failing statement deletes the referenced row. A 23503 then means "still
   * referenced"; otherwise a 23503 means the referenced row is gone (insert/update) → NOT_FOUND.
   */
  operation?: 'delete' | 'write';
};

/**
 * Converts any error thrown while talking to the database into an AppError:
 * - an AppError is returned unchanged;
 * - 23505 / 23P01 / 23503 / 23514 become RULE_VIOLATION or VALIDATION_ERROR with a Vietnamese
 *   message chosen by constraint name (unknown constraint → generic message of its SQLSTATE);
 * - 55P03 / 40P01 / 40001 become BUSY (only reached when the caller does not retry);
 * - 57014 (statement_timeout) becomes BUSY; it is not in RETRYABLE_SQLSTATES, so never retried;
 * - anything else (including the P0001 of the service_audit_append_only trigger, which the
 *   application never triggers) becomes INTERNAL_ERROR, the original error kept as `cause`.
 */
export function mapDbError(error: unknown, context: DbErrorContext = {}): AppError {
  if (error instanceof AppError) return error;
  const pg = findPgError(error);
  if (!pg) return new AppError('INTERNAL_ERROR', undefined, { cause: error });
  const constraint = pg.constraint_name ?? '';
  const fail = (code: 'RULE_VIOLATION' | 'VALIDATION_ERROR' | 'NOT_FOUND', message?: string) =>
    new AppError(code, message, { cause: error });

  switch (pg.code) {
    case '23505':
      return fail('RULE_VIOLATION', UNIQUE_MESSAGES[constraint] ?? DB_MESSAGES.duplicate);
    case '23P01':
      return fail('RULE_VIOLATION', EXCLUDE_MESSAGES[constraint] ?? DB_MESSAGES.overlap);
    case '23503':
      if (context.operation !== 'delete') return fail('NOT_FOUND');
      // D8: rows of `barber` must be deleted first; any other referencing table (appointment in
      // F3) means the row is in use and can only be deactivated.
      return fail(
        'RULE_VIOLATION',
        pg.table_name === 'barber' ? DB_MESSAGES.deleteBarbersFirst : DB_MESSAGES.deactivateOnly,
      );
    case '23514':
      return fail('VALIDATION_ERROR', CHECK_MESSAGES[constraint] ?? DB_MESSAGES.invalid);
    default:
      if (RETRYABLE_SQLSTATES.has(pg.code) || pg.code === STATEMENT_TIMEOUT_SQLSTATE)
        return new AppError('BUSY', undefined, { cause: error });
      return new AppError('INTERNAL_ERROR', undefined, { cause: error });
  }
}
