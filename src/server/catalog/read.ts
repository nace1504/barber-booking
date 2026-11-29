// Shared helper of the admin read functions (locations.ts, services.ts, ...).
import { mapDbError } from '../db/errors';

/** Admin reads: any database error becomes an AppError (C1: no raw error reaches the client). */
export async function runRead<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw mapDbError(error);
  }
}
