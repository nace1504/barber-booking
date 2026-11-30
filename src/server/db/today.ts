// "Today" in Vietnam time, computed by the database (NFR-003 (2), plan F1 FR-011 (4)).
import type { Tx } from './tx';

/**
 * Returns today's date in Asia/Ho_Chi_Minh as 'YYYY-MM-DD':
 * `(now AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`, formatted by `to_char` so that the text does not
 * depend on the session DateStyle (callers compare it as text and format it for messages). `now` defaults to `tx.ctx.now` (set by tests
 * only), else the transaction time of the database. Never pass a value taken from user input.
 */
export async function todayVN(tx: Pick<Tx, 'sql' | 'ctx'>, now: Date | undefined = tx.ctx.now) {
  const at = now === undefined ? null : now.toISOString();
  const [row] = await tx.sql<{ today: string }[]>`
    SELECT to_char(
      ((coalesce(${at}::timestamptz, now())) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
      'YYYY-MM-DD'
    ) AS today`;
  return row!.today;
}
