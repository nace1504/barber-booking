// Version units (ADR-0002 Q5, plan F1 "Kiểm phiên bản"): step 6 locks and compares the row that
// carries the unit, step 9 bumps it with a conditional UPDATE.
// Every version column is a Postgres `integer` (max 2147483647, matching expectedVersionSchema).
//
// Test hook skipVersionCheck (QT-4, NFR-007 (c2)): when enabled for the call (only with
// NODE_ENV=test and TEST_HOOKS=1), lockVersionRow neither compares the version nor takes the
// FOR UPDATE row lock, and bumpVersion does not run its UPDATE (which would lock the row too).
// The location lock (withLocationLock), the transaction and every other step are unchanged.
import { AppError } from '../errors';
import { testHooks } from '../test-hooks';
import { enterRowPhase, type Tx } from './tx';

/** Every version unit of F1: table → its version columns. */
export const VERSION_UNITS = {
  location: ['version', 'schedule_version'],
  service: ['version'],
  barber: ['version', 'services_version', 'schedule_version'],
} as const;

export type VersionTable = keyof typeof VERSION_UNITS;
export type VersionColumn<T extends VersionTable> = (typeof VERSION_UNITS)[T][number];

function assertUnit(table: string, column: string): void {
  const columns = (VERSION_UNITS as Record<string, readonly string[]>)[table];
  if (!columns?.includes(column)) throw new Error(`unknown version unit ${table}.${column}`);
}

/**
 * Step 6: `SELECT <column> FROM <table> WHERE id = $id FOR UPDATE`.
 * - 0 rows (deleted after step 3) → NOT_FOUND;
 * - version ≠ expected (smaller or greater) → VERSION_CONFLICT;
 * otherwise returns the current version. With the skipVersionCheck hook: plain SELECT (no row
 * lock), no comparison; 0 rows still → NOT_FOUND.
 */
export async function lockVersionRow<T extends VersionTable>(
  tx: Tx,
  table: T,
  id: string,
  column: VersionColumn<T>,
  expected: number,
): Promise<number> {
  assertUnit(table, column);
  enterRowPhase(tx);
  const skip = testHooks.skipVersionCheck(tx.call);
  const rows = skip
    ? await tx.sql<{ v: number }[]>`
        SELECT ${tx.sql(column)} AS v FROM ${tx.sql(table)} WHERE id = ${id}`
    : await tx.sql<{ v: number }[]>`
        SELECT ${tx.sql(column)} AS v FROM ${tx.sql(table)} WHERE id = ${id} FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND');
  if (!skip && row.v !== expected) throw new AppError('VERSION_CONFLICT');
  return row.v;
}

/**
 * Step 9: `UPDATE <table> SET <column> = <column> + 1 WHERE id = $id AND <column> = $expected`,
 * returning the new version. 0 rows → VERSION_CONFLICT (defence in depth: cannot happen after
 * lockVersionRow). With the skipVersionCheck hook: no UPDATE, returns `expected`.
 */
export async function bumpVersion<T extends VersionTable>(
  tx: Tx,
  table: T,
  id: string,
  column: VersionColumn<T>,
  expected: number,
): Promise<number> {
  assertUnit(table, column);
  enterRowPhase(tx);
  if (testHooks.skipVersionCheck(tx.call)) return expected;
  const col = tx.sql(column);
  const rows = await tx.sql<{ v: number }[]>`
    UPDATE ${tx.sql(table)} SET ${col} = ${col} + 1
    WHERE id = ${id} AND ${col} = ${expected}
    RETURNING ${col} AS v`;
  const row = rows[0];
  if (!row) throw new AppError('VERSION_CONFLICT');
  return row.v;
}
