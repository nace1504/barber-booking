// T008: Vietnamese display formats (NFR-001 (2), NFR-003).
import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatPrice,
  formatTime,
  formatWeekday,
} from '../../../src/lib/format';

describe('format', () => {
  it('NFR-001 (2) formats 1500000 → "1.500.000 đ", 13:30, 2026-12-07 → "07/12/2026"', () => {
    expect(formatPrice(1500000)).toBe('1.500.000 đ');
    expect(formatTime(13 * 60 + 30)).toBe('13:30');
    expect(formatDate('2026-12-07')).toBe('07/12/2026');
  });

  it('FR-002 (1)(5) "100.000 đ", "150.000 đ"', () => {
    expect(formatPrice(100000)).toBe('100.000 đ');
    expect(formatPrice(150000)).toBe('150.000 đ');
  });

  it('formatPrice(1000) → "1.000 đ", formatPrice(2147483647) does not throw', () => {
    expect(formatPrice(1000)).toBe('1.000 đ');
    expect(formatPrice(2147483647)).toBe('2.147.483.647 đ');
  });

  it('NFR-003 formatDateTime uses Asia/Ho_Chi_Minh regardless of TZ', () => {
    // The unit project runs with TZ=UTC (T002); the output is still Vietnam time.
    expect(new Date(0).getTimezoneOffset()).toBe(0);
    const instant = new Date('2026-12-08T02:00:00Z');
    expect(formatDateTime(instant)).toBe('08/12/2026 09:00');
    expect(formatTime(instant)).toBe('09:00');
    expect(formatDate(instant)).toBe('08/12/2026');
  });

  it('FR-003 (1) formatDateTime(2026-12-01T03:15:00Z) → "01/12/2026 10:15"', () => {
    expect(formatDateTime(new Date('2026-12-01T03:15:00Z'))).toBe('01/12/2026 10:15');
  });

  it('formatDateTime(2026-12-09T23:30:00Z) → "10/12/2026 06:30" (past midnight UTC)', () => {
    expect(formatDateTime(new Date('2026-12-09T23:30:00Z'))).toBe('10/12/2026 06:30');
    expect(formatDate(new Date('2026-12-09T23:30:00Z'))).toBe('10/12/2026');
  });

  it('formatDateTime shows 00:xx, not 24:xx', () => {
    expect(formatDateTime(new Date('2026-12-09T17:05:00Z'))).toBe('10/12/2026 00:05');
  });

  it('formatWeekday covers all 7 days "Thứ Hai".."Chủ Nhật"', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(formatWeekday)).toEqual([
      'Thứ Hai',
      'Thứ Ba',
      'Thứ Tư',
      'Thứ Năm',
      'Thứ Sáu',
      'Thứ Bảy',
      'Chủ Nhật',
    ]);
    expect(() => formatWeekday(0)).toThrow(RangeError);
    expect(() => formatWeekday(8)).toThrow(RangeError);
  });

  it('formatDate rejects a malformed calendar date string', () => {
    expect(() => formatDate('7/12/2026')).toThrow(RangeError);
  });
});
