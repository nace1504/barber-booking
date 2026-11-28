// Vietnamese display formats (NFR-001 (2)); instants always shown in Vietnam time (NFR-003).
import { toHHmm } from './time';

export const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const priceFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });

const dateTimeParts = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const WEEKDAYS = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 1500000 → "1.500.000 đ". */
export function formatPrice(vnd: number): string {
  return `${priceFormat.format(vnd)} đ`;
}

function vnParts(instant: Date): Record<'day' | 'month' | 'year' | 'hour' | 'minute', string> {
  const parts = { day: '', month: '', year: '', hour: '', minute: '' };
  for (const part of dateTimeParts.formatToParts(instant)) {
    if (part.type in parts) parts[part.type as keyof typeof parts] = part.value;
  }
  return parts;
}

/**
 * "HH:mm". A number is minutes since 00:00 (schedule times); a Date is shown in Vietnam time.
 */
export function formatTime(value: number | Date): string {
  if (typeof value === 'number') return toHHmm(value);
  const { hour, minute } = vnParts(value);
  return `${hour}:${minute}`;
}

/**
 * "dd/mm/yyyy". A "YYYY-MM-DD" string is a calendar date (no time zone shift); a Date is shown
 * in Vietnam time.
 */
export function formatDate(value: string | Date): string {
  if (typeof value === 'string') {
    const match = ISO_DATE.exec(value);
    if (!match) throw new RangeError('date must be YYYY-MM-DD');
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const { day, month, year } = vnParts(value);
  return `${day}/${month}/${year}`;
}

/** "dd/mm/yyyy HH:mm" in Vietnam time, whatever the time zone of the process. */
export function formatDateTime(instant: Date): string {
  const { day, month, year, hour, minute } = vnParts(instant);
  return `${day}/${month}/${year} ${hour}:${minute}`;
}

/** ISO weekday (1 = Monday .. 7 = Sunday, as stored in the database) → "Thứ Hai" .. "Chủ Nhật". */
export function formatWeekday(isoWeekday: number): string {
  const name = Number.isInteger(isoWeekday) ? WEEKDAYS[isoWeekday - 1] : undefined;
  if (name === undefined) throw new RangeError('weekday must be an integer from 1 to 7');
  return name;
}
