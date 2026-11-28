// T008: Vietnamese phone numbers (GA-1, FR-001 (4)(5)).
import { describe, expect, it } from 'vitest';
import { formatPhone, isValidVnPhone, normalizePhone } from '../../../src/lib/phone';

const valid = (raw: string) => isValidVnPhone(normalizePhone(raw));

describe('phone', () => {
  it('FR-001 (4) accepts 0281234567, 0901234567', () => {
    expect(valid('0281234567')).toBe(true);
    expect(valid('0901234567')).toBe(true);
    for (const prefix of ['02', '03', '05', '07', '08', '09']) {
      expect(valid(`${prefix}12345678`), prefix).toBe(true);
    }
  });

  it('FR-001 (5) rejects 12345, abcdefghij', () => {
    for (const raw of ['12345', 'abcdefghij', '', '0101234567', '0401234567', '06012345678']) {
      expect(valid(raw), raw).toBe(false);
    }
    // 11 digits not starting with 02, and 12 digits, are invalid.
    expect(valid('09012345678')).toBe(false);
    expect(valid('022123456789')).toBe(false);
  });

  it('GA-1 normalizes "+84 90 123 4567", "090.123.4567", "84901234567"', () => {
    expect(normalizePhone('+84 90 123 4567')).toBe('0901234567');
    expect(normalizePhone('090.123.4567')).toBe('0901234567');
    expect(normalizePhone('84901234567')).toBe('0901234567');
    expect(normalizePhone('090-123-4567')).toBe('0901234567');
    expect(normalizePhone('+84 221 234 5678')).toBe('02212345678');
  });

  it('GA-1 11 digits starting with 02 are valid (3-digit area code)', () => {
    expect(valid('02212345678')).toBe(true);
    expect(valid('0221 234 5678')).toBe(true);
  });

  it('GA-1 formatPhone groups valid numbers and leaves others untouched', () => {
    expect(formatPhone('0901234567')).toBe('0901 234 567');
    expect(formatPhone('02212345678')).toBe('0221 234 5678');
    expect(formatPhone('12345')).toBe('12345');
  });
});
