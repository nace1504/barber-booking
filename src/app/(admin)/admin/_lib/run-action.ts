// Wrapper of every admin Server Action (T035a; plan F1 "Bảng mã lỗi"; R6-G1, B-49, B-30, TM-14).
// Not a 'use server' file: actions import it and call
// `runAction('op', (actor, input) => service(actor, input), input)`.
//
// - The service gets exactly two arguments, the actor of the request and the input. A service
//   `ctx` (database client, timeouts, `now`, `callTag`) is never forwarded nor built here: it is
//   for server code and tests only (R6-G1, B-30 minimum level; lint forbids src/app from
//   importing src/server/db and src/server/test-hooks).
// - Errors: an AppError becomes its `{ ok: false, code, status, message }`; INTERNAL_ERROR always
//   carries the message of ERROR_TABLE. Anything else (RangeError, raw database error, …) becomes
//   INTERNAL_ERROR with the generic message, so no original message reaches the client (C1).
//   Next.js navigation errors (redirect, notFound) are rethrown first.
// - Log: one line `action.failed` with op, code, SQLSTATE, constraint, table and error name only;
//   never the input, nor a message or detail of a database error (TM-14).
import { unstable_rethrow } from 'next/navigation';
import { getActor, type Actor } from '@/server/auth/actor';
import { ERROR_TABLE, isAppError, type ErrorResult } from '@/server/errors';
import { log, pgErrorFields } from '@/server/log';

export type ActionResult<T> = { ok: true; data: T } | ErrorResult;

const INTERNAL: ErrorResult = {
  ok: false,
  code: 'INTERNAL_ERROR',
  status: ERROR_TABLE.INTERNAL_ERROR.status,
  message: ERROR_TABLE.INTERNAL_ERROR.message,
};

/** The client-facing result of a failure (never the original message of an unknown error). */
function toErrorResult(error: unknown): ErrorResult {
  if (!isAppError(error) || error.code === 'INTERNAL_ERROR') return { ...INTERNAL };
  return error.toResult();
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

export async function runAction<I, T>(
  op: string,
  fn: (actor: Actor | null, input: I) => Promise<T>,
  input: I,
): Promise<ActionResult<T>> {
  try {
    const actor = await getActor();
    return { ok: true, data: await fn(actor, input) };
  } catch (error) {
    unstable_rethrow(error);
    const result = toErrorResult(error);
    const fields = {
      op,
      code: result.code,
      ...pgErrorFields(error),
      errorName: errorName(error),
    };
    if (result.status >= 500) log.error('action.failed', fields);
    else log.warn('action.failed', fields);
    return result;
  }
}
