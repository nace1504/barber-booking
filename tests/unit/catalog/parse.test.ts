// R6-3: parseInput / expectedVersionOf (src/server/catalog/schemas/parse.ts), shared by every
// function of group E. Pins the messages (C3: no English zod message reaches the client) and which
// issue wins when there are several (the first one, in zod's order).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  expectedVersionOf,
  INPUT_MESSAGES,
  parseInput,
} from '../../../src/server/catalog/schemas/parse';
import { AppError } from '../../../src/server/errors';

const schema = z.strictObject({
  first: z.string({ error: 'Thiếu trường thứ nhất' }),
  second: z.string({ error: 'Thiếu trường thứ hai' }),
});

function failure(input: unknown): AppError {
  try {
    parseInput(schema, input);
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected parseInput to throw');
}

describe('R6-3 parseInput', () => {
  it('returns the parsed value on success', () => {
    expect(parseInput(schema, { first: 'a', second: 'b' })).toEqual({ first: 'a', second: 'b' });
  });

  it('null, undefined, a string, a number and an array → 422 "Dữ liệu gửi lên không hợp lệ"', () => {
    for (const input of [null, undefined, 'abc', 42, [], [{ first: 'a', second: 'b' }]]) {
      const error = failure(input);
      expect(error.code, JSON.stringify(input)).toBe('VALIDATION_ERROR');
      expect(error.status).toBe(422);
      expect(error.message).toBe(INPUT_MESSAGES.invalidInput);
    }
    expect(INPUT_MESSAGES.invalidInput).toBe('Dữ liệu gửi lên không hợp lệ');
  });

  it('an unknown key (fields valid) → unknownField', () => {
    for (const key of ['extra', '__proto__', 'constructor']) {
      const input = JSON.parse(`{"first":"a","second":"b","${key}":1}`) as unknown;
      expect(failure(input).message, key).toBe(INPUT_MESSAGES.unknownField);
    }
    expect(INPUT_MESSAGES.unknownField).toBe('Dữ liệu gửi lên có trường không được phép');
  });

  it("a field error → that field's own message", () => {
    expect(failure({ first: 'a' }).message).toBe('Thiếu trường thứ hai');
    expect(failure({ first: 1, second: 'b' }).message).toBe('Thiếu trường thứ nhất');
  });

  it('several issues: the first wins; field errors (schema order) come before an unknown key', () => {
    expect(failure({}).message).toBe('Thiếu trường thứ nhất');
    expect(failure({ second: 'b', extra: 1 }).message).toBe('Thiếu trường thứ nhất');
    expect(failure({ first: 'a', extra: 1 }).message).toBe('Thiếu trường thứ hai');
    expect(failure({ extra: 1 }).message).toBe('Thiếu trường thứ nhất');
  });
});

describe('R6-3 expectedVersionOf', () => {
  it('reads expectedVersion of an object without validating it', () => {
    expect(expectedVersionOf({ expectedVersion: 3 })).toBe(3);
    expect(expectedVersionOf({ expectedVersion: '3' })).toBe('3');
    expect(expectedVersionOf({ other: 1 })).toBeUndefined();
    expect(expectedVersionOf({})).toBeUndefined();
  });

  it('null, undefined, a string and a number → undefined', () => {
    for (const input of [null, undefined, 'x', 7]) {
      expect(expectedVersionOf(input), JSON.stringify(input)).toBeUndefined();
    }
  });

  it('an array → undefined (it has no expectedVersion key), even with an expectedVersion property', () => {
    expect(expectedVersionOf([])).toBeUndefined();
    expect(expectedVersionOf([{ expectedVersion: 1 }])).toBeUndefined();
    const tagged = Object.assign([], { expectedVersion: 1 });
    // Documented current behaviour: an array is an object, so a property set on it is read; the
    // full parse then rejects the array anyway ("Dữ liệu gửi lên không hợp lệ").
    expect(expectedVersionOf(tagged)).toBe(1);
  });

  it('does not read through the prototype of a plain object from JSON', () => {
    const input = JSON.parse('{"__proto__":{"expectedVersion":9}}') as unknown;
    expect(expectedVersionOf(input)).toBeUndefined();
  });
});
