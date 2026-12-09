// Shared helpers of the read functions (locations.ts, services.ts, public-read.ts, ...).
import { STATEMENT_TIMEOUT_MS } from '../db/config';
import { mapDbError } from '../db/errors';
import type { ReadContext } from './types';

/** Admin reads: any database error becomes an AppError (C1: no raw error reaches the client). */
export async function runRead<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw mapDbError(error);
  }
}

/**
 * `statement_timeout` of a read that sets one (publicCatalog, getWeekSchedule; B-50):
 * ctx.statementTimeoutMs (tests only), an integer 1..STATEMENT_TIMEOUT_MS, else
 * STATEMENT_TIMEOUT_MS. Any other value throws before any query.
 */
export function statementTimeoutMs(ctx: ReadContext): number {
  const value = ctx.statementTimeoutMs;
  if (value === undefined) return STATEMENT_TIMEOUT_MS;
  if (!Number.isInteger(value) || value < 1 || value > STATEMENT_TIMEOUT_MS) {
    throw new Error(
      `statementTimeoutMs must be an integer from 1 to ${STATEMENT_TIMEOUT_MS} (milliseconds).`,
    );
  }
  return value;
}
