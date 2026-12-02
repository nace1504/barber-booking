// expectedVersion input (QĐ-G2-1, VC-4): an integer 1..2147483647 of type number, else 400
// VERSION_REQUIRED. Strings ("5"), decimals, 0, negatives and values above Postgres integer fail.
import { z } from 'zod';
import { AppError, ERROR_TABLE } from '../errors';

export const MAX_VERSION = 2_147_483_647;

const message = ERROR_TABLE.VERSION_REQUIRED.message;

export const expectedVersionSchema = z
  .number({ error: message })
  .int({ error: message })
  .min(1, { error: message })
  .max(MAX_VERSION, { error: message });

/** Validates an expectedVersion value; throws AppError VERSION_REQUIRED when invalid or missing. */
export function parseExpectedVersion(value: unknown): number {
  const result = expectedVersionSchema.safeParse(value);
  if (!result.success) throw new AppError('VERSION_REQUIRED');
  return result.data;
}
