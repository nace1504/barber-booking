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
import { z } from 'zod';
import { RAW_MAX_LENGTH } from '../../../lib/normalize';
import { parseHHmm } from '../../../lib/time';
import { expectedVersionSchema } from '../version';
import { LOCATION_MESSAGES } from './location';

/** "HH:mm" is exactly 5 characters (GA-3); also the raw limit of a time field (R6-2). */
const HH_MM_LENGTH = 5;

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

// Missing → "Thiếu mã cơ sở"; present but not a string → "Mã cơ sở không hợp lệ" (R6-G8).
const locationId = z
  .string({
    error: (issue) =>
      issue.input === undefined ? LOCATION_MESSAGES.idRequired : LOCATION_MESSAGES.idInvalid,
  })
  .max(RAW_MAX_LENGTH.id, { error: LOCATION_MESSAGES.idInvalid });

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
    .max(HH_MM_LENGTH, { error: invalid })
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
  locationId,
  weekday,
  closed: z.literal(true),
  expectedVersion: expectedVersionSchema,
});

const openDay = z
  .strictObject({
    locationId,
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
