// Result and context types shared by every function of the catalog service layer (group E/F,
// review R6-G7). Exported to Server Actions through index.ts.
import type { WriteContext } from '../db/tx';

/**
 * A creation: the new id and its first version (QĐ-G2-1: every version starts at 1). Also the
 * result of adding or updating a location closure (T027) or a barber time off (T028): the id of
 * the row now holding the range and the new version of the unit (location.schedule_version,
 * barber.schedule_version), not a first version.
 */
export type CreateResult = { ok: true; id: string; newVersion: number };
/** An edit, state change or replacement: the version to send with the next edit. */
export type WriteResult = { ok: true; newVersion: number };
/** A deletion leaves no row, hence no version to return. */
export type DeleteResult = { ok: true };

/**
 * Context of a read: the database client (default: the shared runtime client). Built by server
 * code, never from a request (B-49).
 */
export type ReadContext = Pick<WriteContext, 'db'> & {
  /**
   * `statement_timeout` in ms, 1..STATEMENT_TIMEOUT_MS; tests only (a fast timeout case). Default:
   * STATEMENT_TIMEOUT_MS. Only publicCatalog (T031, B-50) and getWeekSchedule (T032) read it; the
   * other reads set none (B-54).
   */
  statementTimeoutMs?: number;
};
