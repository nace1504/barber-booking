// T010: expectedVersion schema (QĐ-G2-1, VC-4 at schema level).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  MAX_VERSION,
  expectedVersionSchema,
  parseExpectedVersion,
} from '../../src/server/catalog/version';
import { AppError, ERROR_TABLE } from '../../src/server/errors';

const MESSAGE = ERROR_TABLE.VERSION_REQUIRED.message;

describe('expectedVersionSchema', () => {
  it('VC-4 rejects missing, null, 0, -1, "abc", "5", 1.5, 2147483648 with VERSION_REQUIRED', () => {
    const input = z.object({ expectedVersion: expectedVersionSchema });
    const bad: unknown[] = [undefined, null, 0, -1, 'abc', '5', 1.5, 2147483648, Number.NaN];
    for (const value of bad) {
      const label = String(value);
      const result = expectedVersionSchema.safeParse(value);
      expect(result.success, label).toBe(false);
      expect(
        result.error?.issues.map((i) => i.message),
        label,
      ).toEqual([MESSAGE]);
      expect(() => parseExpectedVersion(value), label).toThrow(AppError);
      try {
        parseExpectedVersion(value);
      } catch (error) {
        expect((error as AppError).toResult(), label).toEqual({
          ok: false,
          code: 'VERSION_REQUIRED',
          status: 400,
          message: MESSAGE,
        });
      }
    }
    // Missing field in an object schema.
    expect(input.safeParse({}).error?.issues[0]).toMatchObject({
      path: ['expectedVersion'],
      message: MESSAGE,
    });
  });

  it('VC-4 accepts 1 and 2147483647', () => {
    expect(MAX_VERSION).toBe(2147483647);
    expect(parseExpectedVersion(1)).toBe(1);
    expect(parseExpectedVersion(2147483647)).toBe(2147483647);
    expect(expectedVersionSchema.parse(42)).toBe(42);
  });
});
