// T022: input schema of setOpeningHours (FR-008 (2)(3)(4), D4, D6, GA-3, R6-2, R7-3). Messages are
// compared word for word (C3).
import { describe, expect, it } from 'vitest';
import {
  SCHEDULE_MESSAGES,
  setOpeningHoursSchema,
} from '../../../src/server/catalog/schemas/schedule';

const LOCATION_ID = '11111111-1111-4111-8111-111111111111';
const open = (o: unknown, c: unknown) => ({
  locationId: LOCATION_ID,
  weekday: 1,
  closed: false,
  open: o,
  close: c,
  expectedVersion: 1,
});

/** A copy of `input` without the given keys (a missing key, R7-3). */
function without<T extends object>(input: T, ...keys: (keyof T)[]): Record<string, unknown> {
  const copy = { ...input } as Record<string, unknown>;
  for (const key of keys) delete copy[key as string];
  return copy;
}

function firstIssue(input: unknown) {
  const result = setOpeningHoursSchema.safeParse(input);
  return result.error?.issues[0] as { code: string; message: string; path: unknown[] } | undefined;
}

describe('T022 opening hours schema', () => {
  it('messages, word for word (C3)', () => {
    expect(SCHEDULE_MESSAGES).toEqual({
      weekdayRequired: 'Thiếu thứ trong tuần',
      weekdayInvalid: 'Thứ trong tuần không hợp lệ (từ Thứ Hai đến Chủ Nhật)',
      closedRequired: 'Hãy chọn mở cửa hoặc đóng cửa cho ngày này',
      openRequired: 'Thiếu giờ mở cửa',
      openInvalid: 'Giờ mở cửa phải có dạng HH:mm, là mốc 30 phút, từ 00:00 đến 23:30',
      closeRequired: 'Thiếu giờ đóng cửa',
      closeInvalid: 'Giờ đóng cửa phải có dạng HH:mm, là mốc 30 phút, từ 00:00 đến 23:30',
      openNotBeforeClose: 'Giờ mở cửa phải sớm hơn giờ đóng cửa',
    });
  });

  it('FR-008 (1) a range comes out as minutes; closed comes out as closed', () => {
    expect(setOpeningHoursSchema.parse(open('08:00', '20:00'))).toEqual({
      locationId: LOCATION_ID,
      weekday: 1,
      closed: false,
      open: 480,
      close: 1200,
      expectedVersion: 1,
    });
    const closed = { locationId: LOCATION_ID, weekday: 7, closed: true, expectedVersion: 1 };
    expect(setOpeningHoursSchema.parse(closed)).toEqual(closed);
  });

  it('FR-008 (2) rejects 20:00-08:00', () => {
    expect(firstIssue(open('20:00', '08:00'))).toMatchObject({
      path: ['close'],
      message: SCHEDULE_MESSAGES.openNotBeforeClose,
    });
  });

  it('FR-008 (3) rejects 08:15, 20:45', () => {
    expect(firstIssue(open('08:15', '20:00'))).toMatchObject({
      path: ['open'],
      message: SCHEDULE_MESSAGES.openInvalid,
    });
    expect(firstIssue(open('08:00', '20:45'))).toMatchObject({
      path: ['close'],
      message: SCHEDULE_MESSAGES.closeInvalid,
    });
  });

  it('FR-008 (4) schema accepts exactly one interval per weekday (two intervals rejected)', () => {
    // A list of ranges in place of one time.
    expect(firstIssue(open(['08:00', '13:00'], ['12:00', '20:00']))).toMatchObject({
      path: ['open'],
      message: SCHEDULE_MESSAGES.openInvalid,
    });
    // A second range in extra keys, or a list of ranges under another key: unknown keys.
    for (const extra of [
      { open2: '13:00', close2: '20:00' },
      {
        intervals: [
          { open: '08:00', close: '12:00' },
          { open: '13:00', close: '20:00' },
        ],
      },
    ]) {
      expect(
        firstIssue({ ...open('08:00', '12:00'), ...extra }),
        JSON.stringify(extra),
      ).toMatchObject({ code: 'unrecognized_keys', path: [] });
    }
    // "08:00-12:00,13:00-20:00" in one field.
    expect(firstIssue(open('08:00-12:00,13:00-20:00', '20:00'))).toMatchObject({
      path: ['open'],
      message: SCHEDULE_MESSAGES.openInvalid,
    });
  });

  it('boundary: open == close (08:00-08:00) rejected', () => {
    expect(firstIssue(open('08:00', '08:00'))).toMatchObject({
      path: ['close'],
      message: SCHEDULE_MESSAGES.openNotBeforeClose,
    });
  });

  it('boundary: 00:00-23:30 accepted (GA-3, matches the CHECK close_min <= 1410)', () => {
    expect(setOpeningHoursSchema.parse(open('00:00', '23:30'))).toMatchObject({
      open: 0,
      close: 1410,
    });
  });

  it('boundary: close 24:00 rejected; other malformed times rejected', () => {
    expect(firstIssue(open('08:00', '24:00'))).toMatchObject({
      path: ['close'],
      message: SCHEDULE_MESSAGES.closeInvalid,
    });
    for (const value of ['23:45', '8:00', '08:00 ', '0800', '', 480, null, '08:000']) {
      expect(firstIssue(open(value, '20:00')), JSON.stringify(value)).toMatchObject({
        path: ['open'],
        message: SCHEDULE_MESSAGES.openInvalid,
      });
    }
    // R6-2: a long string is refused by its raw length (64, the floor of rawLimitFor).
    expect(firstIssue(open('08:00', '2'.repeat(10_000)))).toMatchObject({
      code: 'too_big',
      path: ['close'],
      message: SCHEDULE_MESSAGES.closeInvalid,
    });
    // Up to 64 units the format check answers (same message); from 65 the raw limit does.
    expect(firstIssue(open('08:00', '2'.repeat(64)))).toMatchObject({
      code: 'custom',
      message: SCHEDULE_MESSAGES.closeInvalid,
    });
    expect(firstIssue(open('08:00', '2'.repeat(65)))).toMatchObject({
      code: 'too_big',
      message: SCHEDULE_MESSAGES.closeInvalid,
    });
  });

  it('boundary: weekday outside 1..7 rejected', () => {
    for (const weekday of [0, 8, -1, 1.5, '1', null]) {
      expect(firstIssue({ ...open('08:00', '20:00'), weekday }), String(weekday)).toMatchObject({
        path: ['weekday'],
        message: SCHEDULE_MESSAGES.weekdayInvalid,
      });
    }
    for (const weekday of [1, 7]) {
      expect(setOpeningHoursSchema.safeParse({ ...open('08:00', '20:00'), weekday }).success).toBe(
        true,
      );
    }
    const noWeekday = without(open('08:00', '20:00'), 'weekday');
    expect(firstIssue(noWeekday)).toMatchObject({
      path: ['weekday'],
      message: SCHEDULE_MESSAGES.weekdayRequired,
    });
  });

  it('R7-3 every field has its key: closed required; open and close required when open', () => {
    const noClosed = without(open('08:00', '20:00'), 'closed');
    for (const input of [
      noClosed,
      { ...noClosed, closed: 'false' },
      { ...noClosed, closed: null },
    ]) {
      expect(firstIssue(input), JSON.stringify(input.closed)).toMatchObject({
        path: ['closed'],
        message: SCHEDULE_MESSAGES.closedRequired,
      });
    }
    const noOpen = without(open('08:00', '20:00'), 'open');
    expect(firstIssue(noOpen)).toMatchObject({
      path: ['open'],
      message: SCHEDULE_MESSAGES.openRequired,
    });
    const noClose = without(open('08:00', '20:00'), 'close');
    expect(firstIssue(noClose)).toMatchObject({
      path: ['close'],
      message: SCHEDULE_MESSAGES.closeRequired,
    });
  });

  it('the two forms cannot be mixed: closed: true with open/close → unknown keys', () => {
    expect(firstIssue({ ...open('08:00', '20:00'), closed: true })).toMatchObject({
      code: 'unrecognized_keys',
      path: [],
    });
    const closedOnly = without(open('08:00', '20:00'), 'open', 'close');
    expect(firstIssue({ ...closedOnly, closed: true, close: '20:00' })).toMatchObject({
      code: 'unrecognized_keys',
      path: [],
    });
  });
});
