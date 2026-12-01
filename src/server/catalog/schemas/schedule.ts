// Input schemas of the schedule functions (FR-008; D4, D6, GA-3; RP-3). Strict objects: an
// unknown key is rejected (NFR-002). Times are "HH:mm" strings on a 30-minute mark from 00:00 to
// 23:30 (parseHHmm, T008) and come out as minutes since 00:00, as stored (plan: smallint minutes).
//
// setOpeningHours takes one weekday in one of two forms, told apart by the required `closed` key
// (a discriminated union, so the forms cannot be mixed):
//   { locationId, weekday, closed: true, expectedVersion }                 → closed that day
//   { locationId, weekday, closed: false, open, close, expectedVersion }   → one range [open, close)
// `open` / `close` sent with `closed: true` are unknown keys (rejected); with `closed: false` both
// are required (R7-3: every field has its key). One range per weekday (D6): there is no field for
// a second range, and `open` / `close` must be strings, so a list of ranges is rejected.
//
// saveTemplateDay takes the whole list of shifts of one (barber, weekday) (plan flow 1, FR-009):
//   { barberId, weekday, shifts: [{ start, end }, ...], expectedVersion }
// `shifts` is required (R7-3: a missing key would silently clear the day) and may be empty (no
// shift that day). Each shift is a strict object with start < end, both on 30-minute marks
// (FR-010 (1), D4). Overlaps inside the list and the opening hours (D5) are business rules,
// checked by the function under the location lock (409), not here.
//
// saveException / deleteException (T026, plan flow 2, D21) name one calendar date "YYYY-MM-DD":
//   { barberId, date, shifts: [{ start, end }, ...], expectedVersion }   (at least one shift)
//   { barberId, date, expectedVersion }
// The date must exist in the calendar (2026-02-30 is rejected) and fit the database `date` type
// (year 0001-9999). "From today on" (FR-011 (4)) needs the database clock: the function checks it.
import { z } from 'zod';
import { rawLimitFor } from '../../../lib/normalize';
import { parseHHmm } from '../../../lib/time';
import { expectedVersionSchema } from '../version';
import { barberIdSchema } from './barber';
import { locationIdSchema } from './location';
import { INPUT_MESSAGES } from './parse';

/**
 * Most shifts one day can hold: shifts do not overlap and last at least 30 minutes between 00:00
 * and 23:30 (D4), so 47. A longer list can never be valid; it is refused before its elements are
 * looked at (zod checks the array length first).
 */
export const MAX_SHIFTS_PER_DAY = 47;

/** "HH:mm" is exactly 5 characters (GA-3). */
const HH_MM_LENGTH = 5;
/** R6-2 raw limit of a time field: rawLimitFor(5) = 64 (the floor); the format is checked after. */
const TIME_RAW_MAX_LENGTH = rawLimitFor(HH_MM_LENGTH);
/** "YYYY-MM-DD" is exactly 10 characters. */
const ISO_DATE_LENGTH = 10;
/** R6-2 raw limit of a date field: rawLimitFor(10) = 64 (the floor); the format is checked after. */
const DATE_RAW_MAX_LENGTH = rawLimitFor(ISO_DATE_LENGTH);

export const SCHEDULE_MESSAGES = {
  weekdayRequired: 'Thiếu thứ trong tuần',
  weekdayInvalid: 'Thứ trong tuần không hợp lệ (từ Thứ Hai đến Chủ Nhật)',
  closedRequired: 'Hãy chọn mở cửa hoặc đóng cửa cho ngày này',
  openRequired: 'Thiếu giờ mở cửa',
  openInvalid: 'Giờ mở cửa phải có dạng HH:mm, là mốc 30 phút, từ 00:00 đến 23:30',
  closeRequired: 'Thiếu giờ đóng cửa',
  closeInvalid: 'Giờ đóng cửa phải có dạng HH:mm, là mốc 30 phút, từ 00:00 đến 23:30',
  openNotBeforeClose: 'Giờ mở cửa phải sớm hơn giờ đóng cửa',
} as const;

/** Input messages of the shift lists (saveTemplateDay, T024; saveException, T026). */
export const SHIFT_INPUT_MESSAGES = {
  // R7-3: the key is required; an empty list clears the day.
  shiftsRequired: 'Thiếu danh sách ca (gửi danh sách rỗng nếu thợ không làm ngày này)',
  shiftsInvalid:
    'Danh sách ca không hợp lệ, hãy gửi danh sách các ca, mỗi ca gồm giờ bắt đầu và giờ kết thúc',
  shiftsTooMany: `Một ngày có tối đa ${MAX_SHIFTS_PER_DAY} ca`,
  shiftStartRequired: 'Thiếu giờ bắt đầu ca',
  shiftStartInvalid: 'Giờ bắt đầu ca phải có dạng HH:mm, là mốc 30 phút, từ 00:00 đến 23:30',
  shiftEndRequired: 'Thiếu giờ kết thúc ca',
  shiftEndInvalid: 'Giờ kết thúc ca phải có dạng HH:mm, là mốc 30 phút, từ 00:00 đến 23:30',
  // FR-010 (1), D4: e.g. 17:00-09:00 (a shift never crosses midnight).
  shiftStartNotBeforeEnd: 'Giờ bắt đầu ca phải sớm hơn giờ kết thúc ca',
} as const;

/** Input messages of the exception functions (saveException, deleteException; T026). */
export const EXCEPTION_INPUT_MESSAGES = {
  dateRequired: 'Thiếu ngày của ngoại lệ',
  dateInvalid: 'Ngày của ngoại lệ không hợp lệ, hãy chọn lại ngày trên lịch',
  // R7-3: the key is required; D21, FR-009 (4): an empty list is refused.
  shiftsRequired: 'Thiếu danh sách ca của ngày ngoại lệ',
  shiftsEmpty:
    'Ngoại lệ phải có ít nhất một ca. Nếu thợ nghỉ cả ngày, hãy khai báo ngày nghỉ cho thợ',
} as const;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Proleptic Gregorian calendar, like the Postgres `date` type. */
export function isCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  return day <= days;
}

/** ISO weekday (1 = Monday .. 7 = Sunday) of a valid "YYYY-MM-DD" calendar date. */
export function isoWeekdayOf(date: string): number {
  const match = ISO_DATE.exec(date);
  if (!match) throw new RangeError('date must be YYYY-MM-DD');
  const at = new Date(0);
  // setUTCFullYear keeps years 0001-0099 as they are (Date.UTC would map them to 19xx).
  at.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return at.getUTCDay() === 0 ? 7 : at.getUTCDay();
}

/**
 * A calendar date "YYYY-MM-DD" (kept as that string, the form Postgres reads and returns);
 * `required` is the message of a missing key, `invalid` of any other bad value. Shared with the
 * closure schemas (T027, T028).
 */
export function calendarDateSchema(required: string, invalid: string) {
  return z
    .string({ error: (issue) => (issue.input === undefined ? required : invalid) })
    .max(DATE_RAW_MAX_LENGTH, { error: invalid })
    .refine(
      (raw) => {
        const match = ISO_DATE.exec(raw);
        return (
          match !== null && isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))
        );
      },
      { error: invalid },
    );
}

const calendarDate = calendarDateSchema(
  EXCEPTION_INPUT_MESSAGES.dateRequired,
  EXCEPTION_INPUT_MESSAGES.dateInvalid,
);

/** ISO weekday: 1 = Monday ... 7 = Sunday (plan data model). */
const weekday = z
  .number({
    error: (issue) =>
      issue.input === undefined
        ? SCHEDULE_MESSAGES.weekdayRequired
        : SCHEDULE_MESSAGES.weekdayInvalid,
  })
  .int({ error: SCHEDULE_MESSAGES.weekdayInvalid })
  .min(1, { error: SCHEDULE_MESSAGES.weekdayInvalid })
  .max(7, { error: SCHEDULE_MESSAGES.weekdayInvalid });

/** A time of day "HH:mm" → minutes since 00:00 (30-minute marks, 00:00..23:30; no "24:00"). */
function timeOfDay(required: string, invalid: string) {
  return z
    .string({ error: (issue) => (issue.input === undefined ? required : invalid) })
    .max(TIME_RAW_MAX_LENGTH, { error: invalid })
    .transform((raw, ctx) => {
      const minutes = parseHHmm(raw);
      if (minutes === null) {
        ctx.addIssue({ code: 'custom', message: invalid });
        return z.NEVER;
      }
      return minutes;
    });
}

const closedDay = z.strictObject({
  locationId: locationIdSchema,
  weekday,
  closed: z.literal(true),
  expectedVersion: expectedVersionSchema,
});

const openDay = z
  .strictObject({
    locationId: locationIdSchema,
    weekday,
    closed: z.literal(false),
    open: timeOfDay(SCHEDULE_MESSAGES.openRequired, SCHEDULE_MESSAGES.openInvalid),
    close: timeOfDay(SCHEDULE_MESSAGES.closeRequired, SCHEDULE_MESSAGES.closeInvalid),
    expectedVersion: expectedVersionSchema,
  })
  // FR-008 (2), D4: open strictly before close, same day (open == close is an empty range).
  .refine((day) => day.open < day.close, {
    error: SCHEDULE_MESSAGES.openNotBeforeClose,
    path: ['close'],
  });

/** FR-008: one weekday of a location, closed or one range; checked against schedule_version. */
export const setOpeningHoursSchema = z.discriminatedUnion('closed', [closedDay, openDay], {
  error: SCHEDULE_MESSAGES.closedRequired,
});

export type SetOpeningHoursInput = z.input<typeof setOpeningHoursSchema>;

/** One shift [start, end) of a day, in minutes since 00:00 (FR-010 (1), D4). */
const shift = z
  .strictObject(
    {
      start: timeOfDay(
        SHIFT_INPUT_MESSAGES.shiftStartRequired,
        SHIFT_INPUT_MESSAGES.shiftStartInvalid,
      ),
      end: timeOfDay(SHIFT_INPUT_MESSAGES.shiftEndRequired, SHIFT_INPUT_MESSAGES.shiftEndInvalid),
    },
    {
      // Not an object → "Danh sách ca không hợp lệ"; an unknown key → the generic message.
      error: (issue) =>
        issue.code === 'unrecognized_keys'
          ? INPUT_MESSAGES.unknownField
          : SHIFT_INPUT_MESSAGES.shiftsInvalid,
    },
  )
  .refine((s) => s.start < s.end, {
    error: SHIFT_INPUT_MESSAGES.shiftStartNotBeforeEnd,
    path: ['end'],
  });

/** A list of shifts of one day; `required` is the message of a missing key (R7-3). */
const shiftList = (required: string) =>
  z
    .array(shift, {
      error: (issue) => (issue.input === undefined ? required : SHIFT_INPUT_MESSAGES.shiftsInvalid),
    })
    .max(MAX_SHIFTS_PER_DAY, { error: SHIFT_INPUT_MESSAGES.shiftsTooMany });

const shifts = shiftList(SHIFT_INPUT_MESSAGES.shiftsRequired);

/** FR-009, plan flow 1: the whole list of shifts of (barber, weekday); barber.schedule_version. */
export const saveTemplateDaySchema = z.strictObject({
  barberId: barberIdSchema,
  weekday,
  shifts,
  expectedVersion: expectedVersionSchema,
});

export type SaveTemplateDayInput = z.input<typeof saveTemplateDaySchema>;

/** FR-009 (2)(4), D21, plan flow 2: every shift of (barber, date), at least one. */
export const saveExceptionSchema = z.strictObject({
  barberId: barberIdSchema,
  date: calendarDate,
  shifts: shiftList(EXCEPTION_INPUT_MESSAGES.shiftsRequired).min(1, {
    error: EXCEPTION_INPUT_MESSAGES.shiftsEmpty,
  }),
  expectedVersion: expectedVersionSchema,
});

export type SaveExceptionInput = z.input<typeof saveExceptionSchema>;

/** FR-009 (3): removes the exception of (barber, date); the day goes back to the template. */
export const deleteExceptionSchema = z.strictObject({
  barberId: barberIdSchema,
  date: calendarDate,
  expectedVersion: expectedVersionSchema,
});

export type DeleteExceptionInput = z.input<typeof deleteExceptionSchema>;

/** Input messages of the week schedule (getWeekSchedule, T032). */
export const WEEK_SCHEDULE_MESSAGES = {
  weekStartRequired: 'Thiếu ngày đầu tuần, hãy chọn tuần trên lịch',
  weekStartInvalid: 'Ngày đầu tuần không hợp lệ, hãy chọn lại ngày trên lịch',
  // A week runs Monday to Sunday (ISO); the screens send the Monday of the week shown.
  weekStartNotMonday: 'Ngày đầu tuần phải là Thứ Hai',
} as const;

/**
 * Latest first day of a week whose 7 days stay within year 9999 (the last date the schemas
 * accept): 9999-12-25 + 6 days = 9999-12-31. Any later Monday is refused as invalid.
 */
const LAST_WEEK_START = '9999-12-25';

/** A Monday 'YYYY-MM-DD' (T032: the week is always Monday to Sunday, never normalized). */
const weekStart = calendarDateSchema(
  WEEK_SCHEDULE_MESSAGES.weekStartRequired,
  WEEK_SCHEDULE_MESSAGES.weekStartInvalid,
).superRefine((date, ctx) => {
  // Not a real date: already reported by calendarDateSchema (its issue comes first).
  const match = ISO_DATE.exec(date);
  if (!match || !isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))) return;
  if (date > LAST_WEEK_START) {
    ctx.addIssue({ code: 'custom', message: WEEK_SCHEDULE_MESSAGES.weekStartInvalid });
  } else if (isoWeekdayOf(date) !== 1) {
    ctx.addIssue({ code: 'custom', message: WEEK_SCHEDULE_MESSAGES.weekStartNotMonday });
  }
});

/** FR-012: the week of a whole location. */
export const weekScheduleByLocationSchema = z.strictObject({
  locationId: locationIdSchema,
  weekStart,
});

/** FR-012: the week of one barber (with the opening hours and closures of their location). */
export const weekScheduleByBarberSchema = z.strictObject({
  barberId: barberIdSchema,
  weekStart,
});

/**
 * getWeekSchedule names either a location or a barber (plan: `locationId | barberId`). An input
 * with a `barberId` key is read as the barber form, so sending both keys is an unknown key there.
 */
export type GetWeekScheduleInput =
  z.input<typeof weekScheduleByLocationSchema> | z.input<typeof weekScheduleByBarberSchema>;
