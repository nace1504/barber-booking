// "Today" in Vietnam time, computed by the database (NFR-003 (2), plan F1 FR-011 (4)), and the
// upper bound of the dates a write may target (B-27).
import { formatDate } from '../../lib/format';
import { AppError } from '../errors';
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

/**
 * B-27 (owner decision 2026-12-01): a date written by an exception (T026), a location closure
 * (T027) or a barber time off (T028) is at most this many days after today (Vietnam time, from
 * the database): today + MAX_DAYS_AHEAD is accepted, one day more is refused.
 */
export const MAX_DAYS_AHEAD = 365;

/** Shared by T026, T027, T028: it does not name the kind of row. */
export const DATE_LIMIT_MESSAGES = {
  /** `lastDay` is today + MAX_DAYS_AHEAD, 'YYYY-MM-DD'. */
  tooFar: (lastDay: string) =>
    `Chỉ được chọn ngày trong vòng ${MAX_DAYS_AHEAD} ngày tới (đến ${formatDate(lastDay)}). ` +
    'Hãy chọn lại ngày',
} as const;

/** Today and the last day a write may target (today + MAX_DAYS_AHEAD), both 'YYYY-MM-DD'. */
export type DateWindow = { today: string; lastDay: string };

/**
 * todayVN and today + MAX_DAYS_AHEAD in one round trip (same clock, same `now` rules as todayVN).
 */
export async function dateWindowVN(
  tx: Pick<Tx, 'sql' | 'ctx'>,
  now: Date | undefined = tx.ctx.now,
): Promise<DateWindow> {
  const at = now === undefined ? null : now.toISOString();
  const [row] = await tx.sql<{ today: string; last_day: string }[]>`
    SELECT to_char(d, 'YYYY-MM-DD') AS today,
           to_char(d + ${MAX_DAYS_AHEAD}::int, 'YYYY-MM-DD') AS last_day
    FROM (
      SELECT ((coalesce(${at}::timestamptz, now())) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS d
    ) AS t`;
  return { today: row!.today, lastDay: row!.last_day };
}

/**
 * B-27: `date` ('YYYY-MM-DD') after `window.lastDay` → RULE_VIOLATION DATE_LIMIT_MESSAGES.tooFar.
 * Both have a 4-digit year, so the text order is the date order. T027 / T028 pass the last day of
 * their range.
 */
export function checkNotTooFar(date: string, window: Pick<DateWindow, 'lastDay'>): void {
  if (date > window.lastDay) {
    throw new AppError('RULE_VIOLATION', DATE_LIMIT_MESSAGES.tooFar(window.lastDay));
  }
}
