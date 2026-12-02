// loadScheduleData (T030; plan F1 "Tính khả dụng", FR-014 through the database, NFR-005, TM-17):
// the schedule data of one location for a range of days, read in ONE statement and returned
// indexed (prepareScheduleData) for computeAvailability / shiftsOfDay.
//
// Internal function for F3/F4 (plan "Giao diện": no actor, no permission check; listed in
// READ_OPS). It never returns names, reasons of closures or versions: only what availability needs
// (B-42 shape of ScheduleData).
//
// One read: the seven tables (location, opening_hours, location_closure, barber, shift_template,
// shift_exception, barber_time_off) are read by subqueries of a single SELECT that builds one JSON
// object. A single statement sees one snapshot of the database, so the data is consistent without
// a transaction (no BEGIN), and the cost is one round trip whatever the number of barbers.
import { getDbClient } from '../db/client';
import { AppError } from '../errors';
import { prepareScheduleData, type ScheduleData } from './availability';
import { isUuid } from './eligibility';
import { runRead } from './read';
import { isCalendarDate } from './schemas/schedule';
import type { ReadContext } from './types';

/** TM-17: a load covers at most this many days, both ends included (31 accepted, 32 refused). */
export const MAX_SCHEDULE_RANGE_DAYS = 31;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Day number of a real 'YYYY-MM-DD' calendar day (UTC midnight / 1 day), else null. */
function dayNumber(date: unknown): number | null {
  if (typeof date !== 'string') return null;
  const match = ISO_DATE.exec(date);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (!isCalendarDate(year, month, day)) return null;
  const at = new Date(0);
  // setUTCFullYear keeps years 0001-0099 as they are (Date.UTC would map them to 19xx).
  at.setUTCFullYear(year, month - 1, day);
  return Math.round(at.getTime() / MS_PER_DAY);
}

/**
 * Days from `from` to `to`, both included. Throws RangeError when either is not a real
 * 'YYYY-MM-DD' day, when `from` > `to`, or when the range is longer than MAX_SCHEDULE_RANGE_DAYS
 * (TM-17). These are programming errors of the caller (F3 validates the customer's dates first,
 * B-44), like the RangeError of computeAvailability (T029); no query is sent.
 */
export function scheduleRangeDays(from: string, to: string): number {
  const first = dayNumber(from);
  const last = dayNumber(to);
  if (first === null || last === null) {
    throw new RangeError('from and to must be real YYYY-MM-DD days');
  }
  if (first > last) throw new RangeError('from must not be after to');
  const days = last - first + 1;
  if (days > MAX_SCHEDULE_RANGE_DAYS) {
    throw new RangeError(`the range must not exceed ${MAX_SCHEDULE_RANGE_DAYS} days (TM-17)`);
  }
  return days;
}

/** ScheduleData as the statement returns it (not yet frozen and indexed). */
type RawScheduleData = Omit<ScheduleData, 'first' | 'last'>;

/**
 * Schedule data of location `locationId` for the days `from`..`to` ('YYYY-MM-DD', both included,
 * at most MAX_SCHEDULE_RANGE_DAYS days), in one statement (see the file comment):
 * - opening hours, every barber of the location (inactive ones included, B-42) and their weekly
 *   template;
 * - the exceptions dated within the range;
 * - the location closures and barber time off that overlap the range, including a range that
 *   starts before `from` or ends after `to`, as `{ first, last }` with both ends included
 *   (daterange [first, last + 1) of the database, as closures.ts reads it).
 * The location is read whatever its `active` state: an inactive location has no eligible barber
 * (eligibleBarbers), which is where F3/F4 filter (owner decision 2026-12-01: no field added to
 * ScheduleData).
 *
 * Returns prepared (frozen, indexed) data. Bad dates or a range over 31 days → RangeError with no
 * query; an id that is not a UUID → NOT_FOUND with no query; a location that does not exist →
 * NOT_FOUND (C2). Any database error → AppError (runRead, C1).
 */
export async function loadScheduleData(
  locationId: string,
  from: string,
  to: string,
  ctx: ReadContext = {},
): Promise<ScheduleData> {
  scheduleRangeDays(from, to);
  if (!isUuid(locationId)) {
    throw new AppError('NOT_FOUND');
  }
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const rows = await db.sql<{ data: RawScheduleData }[]>`
      SELECT json_build_object(
        'openingHours', (
          SELECT coalesce(json_agg(json_build_object(
                   'weekday', h.weekday, 'openMin', h.open_min, 'closeMin', h.close_min)
                   ORDER BY h.weekday), '[]'::json)
          FROM opening_hours h WHERE h.location_id = l.id),
        'locationClosures', (
          SELECT coalesce(json_agg(json_build_object(
                   'first', to_char(lower(c.days), 'YYYY-MM-DD'),
                   'last', to_char(upper(c.days) - 1, 'YYYY-MM-DD'))
                   ORDER BY lower(c.days)), '[]'::json)
          FROM location_closure c
          WHERE c.location_id = l.id
            AND c.days && daterange(${from}::date, ${to}::date, '[]')),
        'barbers', (
          SELECT coalesce(json_agg(json_build_object('id', b.id, 'active', b.active)
                   ORDER BY b.id), '[]'::json)
          FROM barber b WHERE b.location_id = l.id),
        'shiftTemplates', (
          SELECT coalesce(json_agg(json_build_object(
                   'barberId', t.barber_id, 'weekday', t.weekday,
                   'startMin', t.start_min, 'endMin', t.end_min)
                   ORDER BY t.barber_id, t.weekday, t.start_min), '[]'::json)
          FROM shift_template t JOIN barber b ON b.id = t.barber_id
          WHERE b.location_id = l.id),
        'shiftExceptions', (
          SELECT coalesce(json_agg(json_build_object(
                   'barberId', e.barber_id, 'workDate', to_char(e.work_date, 'YYYY-MM-DD'),
                   'startMin', e.start_min, 'endMin', e.end_min)
                   ORDER BY e.barber_id, e.work_date, e.start_min), '[]'::json)
          FROM shift_exception e JOIN barber b ON b.id = e.barber_id
          WHERE b.location_id = l.id
            AND e.work_date BETWEEN ${from}::date AND ${to}::date),
        'barberTimeOff', (
          SELECT coalesce(json_agg(json_build_object(
                   'barberId', o.barber_id,
                   'first', to_char(lower(o.days), 'YYYY-MM-DD'),
                   'last', to_char(upper(o.days) - 1, 'YYYY-MM-DD'))
                   ORDER BY o.barber_id, lower(o.days)), '[]'::json)
          FROM barber_time_off o JOIN barber b ON b.id = o.barber_id
          WHERE b.location_id = l.id
            AND o.days && daterange(${from}::date, ${to}::date, '[]'))
      ) AS data
      FROM location l
      WHERE l.id = ${locationId.toLowerCase()}`;
    const row = rows[0];
    if (row === undefined) throw new AppError('NOT_FOUND');
    return prepareScheduleData({ first: from, last: to, ...row.data });
  });
}
