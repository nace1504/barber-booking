// Shared helpers of the table-driven write-op tests (T013b).
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import type { WriteCase } from './cases';

/** Sets the version column of the row's unit (e.g. barber.schedule_version) to `value`. */
export async function setUnitVersion(
  client: DbClient,
  row: WriteCase,
  fixture: unknown,
  value: number,
): Promise<void> {
  const unit = row.op.writeOp.versionUnit;
  const name = row.op.writeOp.name;
  if (!unit) throw new Error(`${name} has no versionUnit`);
  if (!row.unitId) throw new Error(`${name} has a versionUnit but no unitId in cases.ts`);
  const [table, column] = unit.split('.') as [string, string];
  const updated = await client.sql`
    UPDATE ${client.sql(table)} SET ${client.sql(column)} = ${value}
    WHERE id = ${row.unitId(fixture)}`;
  if (updated.count !== 1) throw new Error(`${name}: unit row ${unit} not found`);
}

/** Settles a call: 'ok' with its value, or the AppError code ('non-AppError' otherwise). */
export async function outcomeOf(
  call: Promise<unknown>,
): Promise<{ code: string; status?: number; value?: unknown; error?: unknown }> {
  try {
    return { code: 'ok', value: await call };
  } catch (error) {
    if (error instanceof AppError) return { code: error.code, status: error.status, error };
    return { code: 'non-AppError', error };
  }
}

/** Input with `expectedVersion` set (or removed when `value` is the MISSING marker). */
export const MISSING = Symbol('missing expectedVersion');
export function withVersion(input: unknown, value: unknown): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  if (value === MISSING) delete copy.expectedVersion;
  else copy.expectedVersion = value;
  return copy;
}
