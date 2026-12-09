// Time of day as minutes since 00:00 (plan: smallint minutes, D4: 30-minute marks, GA-3).

const HH_MM_ON_HALF_HOUR = /^([01][0-9]|2[0-3]):(00|30)$/;

/** Last minute of the day that can be a mark; there is no "24:00" (D4, GA-3). */
export const LAST_MARK_MIN = 23 * 60 + 30;

/**
 * Parses "HH:mm" into minutes since 00:00. Only 30-minute marks from 00:00 to 23:30 are accepted;
 * anything else (08:15, 24:00, 23:45, "8:00") returns null.
 */
export function parseHHmm(value: string): number | null {
  const match = HH_MM_ON_HALF_HOUR.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Formats minutes since 00:00 (integer 0..1439) as "HH:mm". */
export function toHHmm(minutes: number): string {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= 24 * 60) {
    throw new RangeError('minutes must be an integer from 0 to 1439');
  }
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}
