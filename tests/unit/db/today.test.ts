// B-27: the pure part of the date upper bound (the window itself is read from the database and
// tested in tests/integration/catalog/exceptions.test.ts).
import { describe, expect, it } from 'vitest';
import { checkNotTooFar, DATE_LIMIT_MESSAGES, MAX_DAYS_AHEAD } from '../../../src/server/db/today';
import { AppError } from '../../../src/server/errors';

describe('B-27 checkNotTooFar', () => {
  it('MAX_DAYS_AHEAD is 365 and the message is word for word', () => {
    expect(MAX_DAYS_AHEAD).toBe(365);
    expect(DATE_LIMIT_MESSAGES.tooFar('2028-02-29')).toBe(
      'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 29/02/2028). Hãy chọn lại ngày',
    );
  });

  it('the last day and any date before it pass', () => {
    const window = { lastDay: '2027-12-01' };
    expect(() => checkNotTooFar('2027-12-01', window)).not.toThrow();
    expect(() => checkNotTooFar('2027-11-30', window)).not.toThrow();
    expect(() => checkNotTooFar('2026-01-01', window)).not.toThrow();
  });

  it('the day after the last day, and 9999-12-31, → RULE_VIOLATION naming the last day', () => {
    const window = { lastDay: '2027-12-01' };
    for (const date of ['2027-12-02', '2028-01-01', '9999-12-31']) {
      let caught: unknown;
      try {
        checkNotTooFar(date, window);
      } catch (error) {
        caught = error;
      }
      expect(caught, date).toBeInstanceOf(AppError);
      const error = caught as AppError;
      expect([error.code, error.status, error.message], date).toEqual([
        'RULE_VIOLATION',
        409,
        'Chỉ được chọn ngày trong vòng 365 ngày tới (đến 01/12/2027). Hãy chọn lại ngày',
      ]);
    }
  });
});
