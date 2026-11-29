// The one way to run a write transaction (ADR-0002 Q2, Q5; plan F1 "Giao thức trên máy chủ").
//
//   runWriteTx(ctx, op, async (tx) => {
//     const target = await resolve(tx, id);            // step 3: find entity → 404
//     authorize(actor, op, target.locationId);         // step 4 → 403
//     return withLocationLock(tx, target.locationId, async () => {   // step 5 → 404
//       await lockVersionRow(tx, ...);                 // step 6 → 404 / 409 (version.ts)
//       ...                                            // steps 7-9
//     });
//   });
//
// - READ COMMITTED; `SET LOCAL lock_timeout` (ctx.lockTimeoutMs, else DB_LOCK_TIMEOUT_MS, else
//   3000 ms) and `statement_timeout = 5s` (STATEMENT_TIMEOUT_MS; lock_timeout must be lower) at the start of every attempt.
// - 55P03 / 40P01 / 40001 anywhere in the attempt: the whole transaction is rolled back and run
//   again from the start (step 3 included), at most 2 retries (3 attempts), then 503 BUSY.
// - Lock order is fixed and enforced: location → services (ascending id) → version row / child
//   rows. A transaction holding a service lock never asks for the location lock.
// - Other errors are converted by mapDbError (pass `operation: 'delete'` for deletions).
import type { TransactionSql } from 'postgres';
import { AppError } from '../errors';
import { testHooks, type HookCall } from '../test-hooks';
import { getDbClient, type DbClient } from './client';
import {
  isValidLockTimeoutMs,
  lockTimeoutRangeMessage,
  readLockTimeoutMs,
  STATEMENT_TIMEOUT_MS,
} from './config';
import { findPgError, mapDbError, RETRYABLE_SQLSTATES, type DbErrorContext } from './errors';

// Lock statements of the helpers below, run verbatim through `sql.unsafe` (constant, [id]).
// Why unsafe: rp02-lock-required (T013, R6-4) must tell the helper's own lock from any other
// locking SELECT on the same row (lockVersionRow also locks the location row), so it compares
// the statement waiting in pg_stat_activity with these exported constants instead of a copy.
// Safe: each is a fixed string with no concatenation; the only value is bound as $1. ESLint
// (eslint.config.mjs, R7-1) refuses `unsafe` in src/ and scripts/ except here with one of these
// constants as first argument; tests/unit/db/unsafe-sql.test.ts pins that rule and that each
// constant is declared exactly once.
/** withLocationLock (step 5). */
export const LOCATION_LOCK_SQL = 'SELECT id FROM location WHERE id = $1 FOR UPDATE';
/** withServiceLock. */
export const SERVICE_LOCK_SQL = 'SELECT id FROM service WHERE id = $1 FOR UPDATE';
/** lockServicesShared (one statement per id). */
export const SERVICES_SHARED_LOCK_SQL = 'SELECT id, active FROM service WHERE id = $1 FOR SHARE';

/** Total attempts of a write transaction: the first one plus 2 retries (ADR-0002 Q2). */
export const MAX_TX_ATTEMPTS = 3;
/** `statement_timeout` of every write transaction (ADR-0002 Q2), from STATEMENT_TIMEOUT_MS. */
export const STATEMENT_TIMEOUT = `${STATEMENT_TIMEOUT_MS}ms`;

/**
 * How the service layer reaches the database. Built by server code (never from user input):
 * the app passes nothing (shared runtime client, configuration from the environment); tests pass
 * their own client, a lower lock timeout, a fixed `now` and a call tag for the test hooks.
 */
export type WriteContext = {
  /** Database client; default: the shared runtime client (`DATABASE_URL`). */
  db?: DbClient;
  /** `lock_timeout` in ms, 1..4999 (below statement_timeout); default: `DB_LOCK_TIMEOUT_MS`, else 3000. */
  lockTimeoutMs?: number;
  /** Clock for "today" (NFR-003); tests only, default: the database `now()`. */
  now?: Date;
  /** Tag identifying the call in test hooks (race tests); tests only. */
  callTag?: string;
};

type LockPhase = 'none' | 'location' | 'service' | 'rows';

/** Handle passed to the body of a write transaction. */
export type Tx = {
  readonly sql: TransactionSql;
  readonly ctx: WriteContext;
  /** Name of the write function (test hooks, onTxAttempt). */
  readonly op: string;
  readonly call: HookCall;
  /** 1-based attempt number of this run of the body. */
  readonly attempt: number;
  /** @internal lock order bookkeeping */
  state: { phase: LockPhase; lastServiceId: string | undefined; hookRan: boolean };
};

export type RunWriteTxOptions = DbErrorContext;

function lockTimeoutMs(ctx: WriteContext): number {
  // ctx.lockTimeoutMs gets the same range as DB_LOCK_TIMEOUT_MS: lock_timeout < statement_timeout.
  if (ctx.lockTimeoutMs === undefined) return readLockTimeoutMs();
  if (!isValidLockTimeoutMs(ctx.lockTimeoutMs)) {
    throw new Error(lockTimeoutRangeMessage('lockTimeoutMs'));
  }
  return ctx.lockTimeoutMs;
}

/** True for lock timeout, deadlock and serialization failure, also inside a `cause` chain. */
export function isRetryable(error: unknown): boolean {
  const pg = findPgError(error);
  return pg !== undefined && RETRYABLE_SQLSTATES.has(pg.code);
}

/**
 * Runs `body` in a write transaction with the timeouts above, retrying it from the start on
 * 55P03 / 40P01 / 40001 (no backoff: the lock wait itself is the delay) and returning 503 BUSY
 * when the last attempt still fails that way. Each attempt calls the `onTxAttempt` hook.
 * Errors are converted with mapDbError(err, options); an AppError passes through unchanged.
 */
export async function runWriteTx<T>(
  ctx: WriteContext,
  op: string,
  body: (tx: Tx) => Promise<T>,
  options: RunWriteTxOptions = {},
): Promise<T> {
  const db = ctx.db ?? getDbClient();
  const timeout = `${lockTimeoutMs(ctx)}ms`;
  const call: HookCall = { op, callTag: ctx.callTag };
  for (let attempt = 1; ; attempt += 1) {
    await testHooks.run('onTxAttempt', call);
    try {
      return (await db.sql.begin(async (sql) => {
        await sql`
          SELECT set_config('lock_timeout', ${timeout}, true),
                 set_config('statement_timeout', ${STATEMENT_TIMEOUT}, true)`;
        const tx: Tx = {
          sql,
          ctx,
          op,
          call,
          attempt,
          state: { phase: 'none', lastServiceId: undefined, hookRan: false },
        };
        return body(tx);
      })) as T;
    } catch (error) {
      if (isRetryable(error)) {
        if (attempt < MAX_TX_ATTEMPTS) continue;
        throw new AppError('BUSY', undefined, { cause: error });
      }
      throw mapDbError(error, options);
    }
  }
}

/** Runs the `afterResolveBeforeLock` hook once per attempt, right before the first lock. */
async function beforeFirstLock(tx: Tx): Promise<void> {
  if (tx.state.hookRan) return;
  tx.state.hookRan = true;
  await testHooks.run('afterResolveBeforeLock', tx.call);
}

function lockOrderError(tx: Tx, wanted: string): Error {
  return new Error(
    `lock order violation in ${tx.op}: cannot take ${wanted} after ${tx.state.phase} ` +
      '(order: location → services ascending → version/child rows)',
  );
}

/**
 * Step 5: `SELECT ... FROM location WHERE id = $1 FOR UPDATE`, then `fn`. 0 rows (deleted since
 * step 3) → NOT_FOUND. Must be the first lock of the transaction.
 */
export async function withLocationLock<T>(
  tx: Tx,
  locationId: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (tx.state.phase !== 'none') throw lockOrderError(tx, 'the location lock');
  await beforeFirstLock(tx);
  const rows = await tx.sql.unsafe(LOCATION_LOCK_SQL, [locationId]);
  if (rows.length === 0) throw new AppError('NOT_FOUND');
  tx.state.phase = 'location';
  return fn();
}

function checkServiceOrder(tx: Tx, ids: readonly string[]): void {
  if (tx.state.phase === 'rows') throw lockOrderError(tx, 'a service lock');
  const last = tx.state.lastServiceId;
  if (last !== undefined && ids.some((id) => id <= last)) {
    throw new Error(
      `lock order violation in ${tx.op}: service locks must be taken in ascending id order`,
    );
  }
}

/**
 * `SELECT ... FROM service WHERE id = $1 FOR UPDATE` (edit, deactivate, delete a service), then
 * `fn`. 0 rows → NOT_FOUND. Allowed as the first lock or after the location lock.
 */
export async function withServiceLock<T>(
  tx: Tx,
  serviceId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const id = serviceId.toLowerCase();
  checkServiceOrder(tx, [id]);
  await beforeFirstLock(tx);
  const rows = await tx.sql.unsafe(SERVICE_LOCK_SQL, [id]);
  if (rows.length === 0) throw new AppError('NOT_FOUND');
  tx.state.phase = 'service';
  tx.state.lastServiceId = id;
  return fn();
}

/**
 * `FOR SHARE` on each service, one statement per id in ascending id order (uuid order equals the
 * order of the lowercase hex strings), duplicates removed. Returns the locked rows with their
 * `active` flag; a missing id → NOT_FOUND. Used after the location lock (setBarberServices).
 */
export async function lockServicesShared(
  tx: Tx,
  serviceIds: readonly string[],
): Promise<{ id: string; active: boolean }[]> {
  const ids = [...new Set(serviceIds.map((id) => id.toLowerCase()))].sort();
  checkServiceOrder(tx, ids);
  if (ids.length > 0) await beforeFirstLock(tx);
  const locked: { id: string; active: boolean }[] = [];
  for (const id of ids) {
    const [row] = await tx.sql.unsafe<{ id: string; active: boolean }[]>(SERVICES_SHARED_LOCK_SQL, [
      id,
    ]);
    if (!row) throw new AppError('NOT_FOUND');
    locked.push(row);
    tx.state.phase = 'service';
    tx.state.lastServiceId = id;
  }
  return locked;
}

/** @internal Marks that row locks (version row, child rows) were taken: no table lock after. */
export function enterRowPhase(tx: Tx): void {
  tx.state.phase = 'rows';
}
