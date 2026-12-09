// Turns a zod parse failure into the 422 VALIDATION_ERROR of the plan ("Bảng mã lỗi"), with a
// Vietnamese message naming the offending field (FR-001 (3), NFR-001). Field schemas carry their
// own Vietnamese messages; only structural problems (unknown key, not an object) get the generic
// ones below, so no English zod message ever reaches the client.
import type { z } from 'zod';
import { AppError } from '../../errors';

export const INPUT_MESSAGES = {
  /** `.strict()` schemas: a key that the operation does not accept (NFR-002). */
  unknownField: 'Dữ liệu gửi lên có trường không được phép',
  /** The input is not an object at all. */
  invalidInput: 'Dữ liệu gửi lên không hợp lệ',
} as const;

/** Parses `input` with `schema`; throws AppError VALIDATION_ERROR on the first issue. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  let message: string;
  if (issue === undefined || issue.path.length === 0) {
    message =
      issue?.code === 'unrecognized_keys'
        ? INPUT_MESSAGES.unknownField
        : INPUT_MESSAGES.invalidInput;
  } else {
    message = issue.message;
  }
  throw new AppError('VALIDATION_ERROR', message);
}

/** `expectedVersion` of an input object, read before the input is validated (step 2 first). */
export function expectedVersionOf(input: unknown): unknown {
  return typeof input === 'object' && input !== null
    ? (input as { expectedVersion?: unknown }).expectedVersion
    : undefined;
}
