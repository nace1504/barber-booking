// Input schemas of the location closure functions (T027; FR-011, D7, G-8, G-9, GA-2, GA-6, GT-2)
// and of the barber time off functions (T028; FR-011 (3)). Strict objects: an unknown key is
// rejected (NFR-002), so a time off input carrying a reason is refused (G-9: no reason for a
// barber). A closure or a time off is a range of whole days given by its first and last day, both
// "YYYY-MM-DD" calendar dates, `from` ≤ `to` (one day: from = to):
//   addLocationClosure     { locationId, from, to, reason?, expectedVersion }
//   updateLocationClosure  { closureId, from, to, reason, expectedVersion }
//   deleteLocationClosure  { closureId, expectedVersion }
//   addBarberTimeOff       { barberId, from, to, expectedVersion }
//   updateBarberTimeOff    { timeOffId, from, to, expectedVersion }
//   deleteBarberTimeOff    { timeOffId, expectedVersion }
// The reason (G-9) is free text (normalizeFreeText, no line break): trimmed, empty → null, at
// most 200 characters (GA-2). It is optional when adding; on update the key is required (R7-3 (a):
// leaving it out would silently erase it), "" or null clears it. "From today on" (FR-011 (4)) and
// "at most today + 365 days" (B-27) need the database clock: the functions check them.
import { z } from 'zod';
import {
  charLength,
  FREE_TEXT_MAX_LENGTH,
  normalizeFreeText,
  RAW_MAX_LENGTH,
} from '../../../lib/normalize';
import { expectedVersionSchema } from '../version';
import { barberIdSchema } from './barber';
import { locationIdSchema } from './location';
import { calendarDateSchema } from './schedule';

/** GA-2: maximum length of a closure reason, in characters. */
export const REASON_MAX_LENGTH = FREE_TEXT_MAX_LENGTH.reason;

/** Messages of the day ranges (closures; T028 time off can reuse them: they do not name the kind). */
export const DAY_RANGE_INPUT_MESSAGES = {
  fromRequired: 'Thiếu ngày bắt đầu nghỉ',
  fromInvalid: 'Ngày bắt đầu nghỉ không hợp lệ, hãy chọn lại ngày trên lịch',
  toRequired: 'Thiếu ngày kết thúc nghỉ',
  toInvalid: 'Ngày kết thúc nghỉ không hợp lệ, hãy chọn lại ngày trên lịch',
  fromAfterTo: 'Ngày bắt đầu nghỉ phải trước hoặc trùng ngày kết thúc nghỉ. Hãy chọn lại ngày',
} as const;

export const CLOSURE_INPUT_MESSAGES = {
  idRequired: 'Thiếu mã ngày nghỉ',
  idInvalid: 'Mã ngày nghỉ không hợp lệ',
  reasonInvalid: 'Lý do nghỉ không hợp lệ',
  // R7-3 (a): an edit without the reason key would silently erase it.
  reasonRequired: 'Thiếu trường lý do nghỉ (gửi rỗng nếu không có lý do)',
  reasonTooLong: `Lý do nghỉ dài tối đa ${REASON_MAX_LENGTH} ký tự`,
  reasonInvalidCharacter: 'Lý do nghỉ chứa ký tự không hợp lệ (xuống dòng, tab hoặc ký tự ẩn)',
} as const;

/** Id of a closure or a time off: "Thiếu mã ngày nghỉ" / "Mã ngày nghỉ không hợp lệ" (both kinds). */
const closureId = z
  .string({
    error: (issue) =>
      issue.input === undefined
        ? CLOSURE_INPUT_MESSAGES.idRequired
        : CLOSURE_INPUT_MESSAGES.idInvalid,
  })
  .max(RAW_MAX_LENGTH.id, { error: CLOSURE_INPUT_MESSAGES.idInvalid });

const from = calendarDateSchema(
  DAY_RANGE_INPUT_MESSAGES.fromRequired,
  DAY_RANGE_INPUT_MESSAGES.fromInvalid,
);
const to = calendarDateSchema(
  DAY_RANGE_INPUT_MESSAGES.toRequired,
  DAY_RANGE_INPUT_MESSAGES.toInvalid,
);

/** D7: `from` ≤ `to`; both "YYYY-MM-DD" with a 4-digit year, so the text order is the date order. */
const fromNotAfterTo = (range: { from: string; to: string }) => range.from <= range.to;

/**
 * Reason text (G-9): free text without line breaks (R6-1), trimmed; empty or white space only →
 * null; ≤ 200 characters after normalization (GA-2), ≤ 800 UTF-16 units before (R6-2).
 */
const reasonText = z
  .string({
    error: (issue) =>
      issue.input === undefined
        ? CLOSURE_INPUT_MESSAGES.reasonRequired
        : CLOSURE_INPUT_MESSAGES.reasonInvalid,
  })
  .max(RAW_MAX_LENGTH.reason, { error: CLOSURE_INPUT_MESSAGES.reasonTooLong })
  .transform((raw, ctx) => {
    const result = normalizeFreeText(raw);
    if (!result.ok) {
      ctx.addIssue({ code: 'custom', message: CLOSURE_INPUT_MESSAGES.reasonInvalidCharacter });
      return z.NEVER;
    }
    if (result.value !== null && charLength(result.value) > REASON_MAX_LENGTH) {
      ctx.addIssue({ code: 'custom', message: CLOSURE_INPUT_MESSAGES.reasonTooLong });
      return z.NEVER;
    }
    return result.value;
  });

/** addLocationClosure: the key may be missing; missing, null, "" and blank → null. */
const reason = reasonText.nullish().transform((value) => value ?? null);

/** updateLocationClosure (R7-3 (a)): the key is required; null, "" and blank → null. */
const editedReason = reasonText.nullable().transform((value) => value ?? null);

const rangeError = { error: DAY_RANGE_INPUT_MESSAGES.fromAfterTo, path: ['to'] };

/** FR-011 (1), D7, G-8: a new closure of the location; location.schedule_version. */
export const addLocationClosureSchema = z
  .strictObject({
    locationId: locationIdSchema,
    from,
    to,
    reason,
    expectedVersion: expectedVersionSchema,
  })
  .refine(fromNotAfterTo, rangeError);

export type AddLocationClosureInput = z.input<typeof addLocationClosureSchema>;

/** GA-6, GT-2: replaces a closure (delete + add in one transaction); location.schedule_version. */
export const updateLocationClosureSchema = z
  .strictObject({
    closureId,
    from,
    to,
    reason: editedReason,
    expectedVersion: expectedVersionSchema,
  })
  .refine(fromNotAfterTo, rangeError);

export type UpdateLocationClosureInput = z.input<typeof updateLocationClosureSchema>;

/** FR-011 (2), GA-6: removes a closure, or its part from today on; location.schedule_version. */
export const deleteLocationClosureSchema = z.strictObject({
  closureId,
  expectedVersion: expectedVersionSchema,
});

export type DeleteLocationClosureInput = z.input<typeof deleteLocationClosureSchema>;

/** FR-011 (3), D7, G-8, G-9: a new time off of the barber (no reason); barber.schedule_version. */
export const addBarberTimeOffSchema = z
  .strictObject({
    barberId: barberIdSchema,
    from,
    to,
    expectedVersion: expectedVersionSchema,
  })
  .refine(fromNotAfterTo, rangeError);

export type AddBarberTimeOffInput = z.input<typeof addBarberTimeOffSchema>;

/** GA-6, GT-2: replaces a time off, as updateLocationClosure without reason; barber.schedule_version. */
export const updateBarberTimeOffSchema = z
  .strictObject({
    timeOffId: closureId,
    from,
    to,
    expectedVersion: expectedVersionSchema,
  })
  .refine(fromNotAfterTo, rangeError);

export type UpdateBarberTimeOffInput = z.input<typeof updateBarberTimeOffSchema>;

/** FR-011 (3), GA-6: removes a time off, or its part from today on; barber.schedule_version. */
export const deleteBarberTimeOffSchema = z.strictObject({
  timeOffId: closureId,
  expectedVersion: expectedVersionSchema,
});

export type DeleteBarberTimeOffInput = z.input<typeof deleteBarberTimeOffSchema>;
