// getWeekSchedule (T032; FR-012 (1)(2), FR-009 (1) display, FR-008 (1), FR-011, D21, G-7, A4,
// FR-016 matrix D1 "Xem cơ sở, thợ, lịch làm việc", TM-03, TM-17, QĐ-G2-1): the work schedule of one
// location, or of one barber, for one week (Monday to Sunday), as the admin screens show it.
//
// Admin read: actor required (401), the target (location or barber) is resolved in the database
// first (404) and only then authorized (403, QĐ-G2-2): owner on any location, a manager on their
// own. The location of a barber always comes from the database, never from the client (TM-03).
//
// What it returns, per day and per barber, as entered (not clipped to opening hours, not joined,
// unlike computeAvailability; B-42):
//   - the shifts of the day after D21 (an exception replaces every template shift of that day),
//     from shiftsOfDay, with the flag "the day has an exception" (plan "Giao diện": label
//     "Ngoại lệ");
//   - the barber's time off covering the day;
//   - per day of the location: the opening hours of the weekday (null = closed, FR-008 (5)) and
//     the closure covering the day with its reason (staff only: FR-016 (5) keeps reasons out of
//     publicCatalog, not out of admin reads).
// Nothing is hidden: an exception on a closure or time off day is still shown (G-7: it stays
// stored; the closure / time off wins for availability). The screen shows the closure or time off
// in place of the shifts.
// Versions (QĐ-G2-1): location.schedule_version and each barber's schedule_version, read in the
// same statement as the data they guard, so a screen never holds a version newer than what it
// shows.
//
// Reads (B-50): one READ ONLY transaction with a local statement_timeout (STATEMENT_TIMEOUT_MS, or
// ctx.statementTimeoutMs in tests): the target lookup, then ONE statement for the whole week
// whatever the number of barbers (TM-17: always 7 days).
import { compareVi } from '../../lib/normalize';
import { toHHmm } from '../../lib/time';
import type { Actor } from '../auth/actor';
import { requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { getDbClient } from '../db/client';
import { AppError } from '../errors';
import { type DayRange, prepareScheduleData, type ScheduleData, shiftsOfDay } from './availability';
import { runRead, statementTimeoutMs } from './read';
import { parseInput } from './schemas/parse';
import {
  type GetWeekScheduleInput,
  isoWeekdayOf,
  weekScheduleByBarberSchema,
  weekScheduleByLocationSchema,
} from './schemas/schedule';
import type { ReadContext } from './types';

/** Days of one call (FR-012: the screens move week by week). */
export const WEEK_DAYS = 7;

/** A shift as entered, "HH:mm" (the form saveTemplateDay / saveException take). */
export type WeekShift = { start: string; end: string };

/** One day of the location. */
export type WeekLocationDay = {
  /** 'YYYY-MM-DD'. */
  date: string;
  /** ISO weekday, 1 = Monday .. 7 = Sunday. */
  weekday: number;
  /** Opening hours of the weekday; null = closed that weekday (FR-008 (5)). */
  openingHours: { open: string; close: string } | null;
  /** The location closure covering the day (FR-011 (1)), with its internal reason; else null. */
  closure: { first: string; last: string; reason: string | null } | null;
};

/** One day of one barber. */
export type WeekBarberDay = {
  date: string;
  /** Shifts of the day (D21: the exception if there is one, else the template), as entered. */
  shifts: WeekShift[];
  /** The day has an exception (its shifts replace the template; plan label "Ngoại lệ"). */
  exception: boolean;
  /** The barber's time off covering the day (FR-011 (3)); else null. */
  timeOff: { first: string; last: string } | null;
  /**
   * Why the barber does not work that day, derived for the screens (FR-012 (1), FR-008 (1) "shows
   * the closure instead"): 'closure' when the location is closed (wins, as in computeAvailability),
   * else 'timeOff' when the barber is off, else null. The raw fields above are kept as they are,
   * so an exception saved on such a day is still visible (G-7).
   */
  off: 'closure' | 'timeOff' | null;
};

export type WeekBarber = {
  id: string;
  displayName: string;
  /** Inactive barbers are listed too (the admin screens show them, greyed). */
  active: boolean;
  /** `barber.schedule_version`: weekly template, exceptions, time off. */
  scheduleVersion: number;
  /** The 7 days, Monday first. */
  days: WeekBarberDay[];
};

export type WeekSchedule = {
  /** Monday, 'YYYY-MM-DD'. */
  weekStart: string;
  /** Sunday, 'YYYY-MM-DD'. */
  weekEnd: string;
  location: {
    id: string;
    name: string;
    active: boolean;
    /** `location.schedule_version`: opening hours and closures. */
    scheduleVersion: number;
  };
  /** The 7 days of the location, Monday first. */
  days: WeekLocationDay[];
  /** Every barber of the location (or only the one asked for), by name in Vietnamese order. */
  barbers: WeekBarber[];
};

/** The statement's JSON (ids are lowercase text, versions numbers). */
type WeekRow = {
  location: { id: string; name: string; active: boolean; scheduleVersion: number };
  openingHours: { weekday: number; openMin: number; closeMin: number }[];
  locationClosures: (DayRange & { reason: string | null })[];
  barbers: { id: string; displayName: string; active: boolean; scheduleVersion: number }[];
  shiftTemplates: ScheduleData['shiftTemplates'];
  shiftExceptions: ScheduleData['shiftExceptions'];
  barberTimeOff: ScheduleData['barberTimeOff'];
};

/** `date` + `days` ('YYYY-MM-DD', UTC calendar arithmetic; years kept as 4 digits). */
function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const at = new Date(0);
  // setUTCFullYear keeps years 0001-0099 as they are (Date.UTC would map them to 19xx).
  at.setUTCFullYear(year, month - 1, day + days);
  const yyyy = String(at.getUTCFullYear()).padStart(4, '0');
  const mm = String(at.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(at.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const covering = <R extends DayRange>(ranges: readonly R[], date: string): R | undefined =>
  ranges.find((r) => r.first <= date && date <= r.last);

const toShift = (s: { startMin: number; endMin: number }): WeekShift => ({
  start: toHHmm(s.startMin),
  end: toHHmm(s.endMin),
});

function toWeek(row: WeekRow, dates: readonly string[]): WeekSchedule {
  // The rule of D21 is shiftsOfDay's (shared with computeAvailability), on the same data shape.
  const data = prepareScheduleData({
    first: dates[0]!,
    last: dates[WEEK_DAYS - 1]!,
    openingHours: row.openingHours,
    locationClosures: row.locationClosures.map(({ first, last }) => ({ first, last })),
    barbers: row.barbers.map(({ id, active }) => ({ id, active })),
    shiftTemplates: row.shiftTemplates,
    shiftExceptions: row.shiftExceptions,
    barberTimeOff: row.barberTimeOff,
  });
  const hours = new Map(row.openingHours.map((h) => [h.weekday, h]));
  const days = dates.map((date): WeekLocationDay => {
    const weekday = isoWeekdayOf(date);
    const open = hours.get(weekday);
    const closure = covering(row.locationClosures, date);
    return {
      date,
      weekday,
      openingHours:
        open === undefined ? null : { open: toHHmm(open.openMin), close: toHHmm(open.closeMin) },
      closure:
        closure === undefined
          ? null
          : { first: closure.first, last: closure.last, reason: closure.reason },
    };
  });
  const closedDates = new Set(days.filter((d) => d.closure !== null).map((d) => d.date));
  const barbers = row.barbers
    .map((b): WeekBarber => {
      const timeOff = row.barberTimeOff.filter((r) => r.barberId === b.id);
      return {
        id: b.id,
        displayName: b.displayName,
        active: b.active,
        scheduleVersion: b.scheduleVersion,
        days: dates.map((date): WeekBarberDay => {
          const { shifts, fromException } = shiftsOfDay(data, b.id, date);
          const away = covering(timeOff, date);
          const closed = closedDates.has(date);
          return {
            date,
            shifts: shifts.map(toShift),
            exception: fromException,
            timeOff: away === undefined ? null : { first: away.first, last: away.last },
            off: closed ? 'closure' : away !== undefined ? 'timeOff' : null,
          };
        }),
      };
    })
    .sort((a, b) => compareVi(a.displayName, b.displayName) || (a.id < b.id ? -1 : 1));
  return {
    weekStart: dates[0]!,
    weekEnd: dates[WEEK_DAYS - 1]!,
    location: { ...row.location },
    days,
    barbers,
  };
}

/** Input of the barber form: an object with an own `barberId` key. */
const isBarberForm = (input: unknown): boolean =>
  typeof input === 'object' && input !== null && Object.hasOwn(input, 'barberId');

/**
 * FR-012: the schedule of the week starting `weekStart` (a Monday, 'YYYY-MM-DD'; any other day →
 * VALIDATION_ERROR "Ngày đầu tuần phải là Thứ Hai", the week is not normalized) of the location
 * `locationId`, or of the barber `barberId` only (with the hours and closures of their location).
 * Any week is readable, past or future (FR-012 (2): at least up to day 30 from today; A4): the
 * template applies to every day without an exception (D2), and writes stop at today + 365 (B-27).
 *
 * Order: no actor → 401 before anything; input → 422; target missing (or deleted before the data
 * is read, C2) → 404 before 403; a manager of another location → 403. A timeout → 503 BUSY, any
 * other database error → INTERNAL_ERROR (runRead, C1). Never cached (NFR-004).
 */
export async function getWeekSchedule(
  actor: Actor | null,
  input: GetWeekScheduleInput,
  ctx: ReadContext = {},
): Promise<WeekSchedule> {
  const who = requireActor(actor);
  const byBarber = isBarberForm(input);
  let id: string;
  let weekStart: string;
  if (byBarber) {
    ({ barberId: id, weekStart } = parseInput(weekScheduleByBarberSchema, input));
  } else {
    ({ locationId: id, weekStart } = parseInput(weekScheduleByLocationSchema, input));
  }
  const timeout = `${statementTimeoutMs(ctx)}ms`;
  const dates = Array.from({ length: WEEK_DAYS }, (_, i) => addDays(weekStart, i));
  const [from, to] = [dates[0]!, dates[WEEK_DAYS - 1]!];
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const row = (await db.sql.begin('read only', async (sql) => {
      await sql`SELECT set_config('statement_timeout', ${timeout}, true)`;
      const target = await resolveAndAuthorize(
        { sql },
        who,
        'getWeekSchedule',
        byBarber ? 'barber' : 'location',
        id,
      );
      // A barber always has a location (NOT NULL); for a location, its own id.
      const locationId = target.locationId!;
      const only = byBarber ? target.id : null;
      const rows = await sql<{ data: WeekRow }[]>`
        SELECT json_build_object(
          'location', json_build_object(
            'id', l.id, 'name', l.name, 'active', l.active,
            'scheduleVersion', l.schedule_version),
          'openingHours', (
            SELECT coalesce(json_agg(json_build_object(
                     'weekday', h.weekday, 'openMin', h.open_min, 'closeMin', h.close_min)
                     ORDER BY h.weekday), '[]'::json)
            FROM opening_hours h WHERE h.location_id = l.id),
          'locationClosures', (
            SELECT coalesce(json_agg(json_build_object(
                     'first', to_char(lower(c.days), 'YYYY-MM-DD'),
                     'last', to_char(upper(c.days) - 1, 'YYYY-MM-DD'),
                     'reason', c.reason)
                     ORDER BY lower(c.days)), '[]'::json)
            FROM location_closure c
            WHERE c.location_id = l.id
              AND c.days && daterange(${from}::date, ${to}::date, '[]')),
          'barbers', (
            SELECT coalesce(json_agg(json_build_object(
                     'id', b.id, 'displayName', b.display_name, 'active', b.active,
                     'scheduleVersion', b.schedule_version)
                     ORDER BY b.id), '[]'::json)
            FROM barber b
            WHERE b.location_id = l.id AND (${only}::uuid IS NULL OR b.id = ${only}::uuid)),
          'shiftTemplates', (
            SELECT coalesce(json_agg(json_build_object(
                     'barberId', t.barber_id, 'weekday', t.weekday,
                     'startMin', t.start_min, 'endMin', t.end_min)
                     ORDER BY t.barber_id, t.weekday, t.start_min), '[]'::json)
            FROM shift_template t JOIN barber b ON b.id = t.barber_id
            WHERE b.location_id = l.id AND (${only}::uuid IS NULL OR b.id = ${only}::uuid)),
          'shiftExceptions', (
            SELECT coalesce(json_agg(json_build_object(
                     'barberId', e.barber_id, 'workDate', to_char(e.work_date, 'YYYY-MM-DD'),
                     'startMin', e.start_min, 'endMin', e.end_min)
                     ORDER BY e.barber_id, e.work_date, e.start_min), '[]'::json)
            FROM shift_exception e JOIN barber b ON b.id = e.barber_id
            WHERE b.location_id = l.id AND (${only}::uuid IS NULL OR b.id = ${only}::uuid)
              AND e.work_date BETWEEN ${from}::date AND ${to}::date),
          'barberTimeOff', (
            SELECT coalesce(json_agg(json_build_object(
                     'barberId', o.barber_id,
                     'first', to_char(lower(o.days), 'YYYY-MM-DD'),
                     'last', to_char(upper(o.days) - 1, 'YYYY-MM-DD'))
                     ORDER BY o.barber_id, lower(o.days)), '[]'::json)
            FROM barber_time_off o JOIN barber b ON b.id = o.barber_id
            WHERE b.location_id = l.id AND (${only}::uuid IS NULL OR b.id = ${only}::uuid)
              AND o.days && daterange(${from}::date, ${to}::date, '[]'))
        ) AS data
        FROM location l
        WHERE l.id = ${locationId}`;
      return rows[0]?.data;
    })) as WeekRow | undefined;
    // Deleted between the lookup and this read (C2): the location, or the barber asked for.
    if (row === undefined || (byBarber && row.barbers.length === 0)) {
      throw new AppError('NOT_FOUND');
    }
    return toWeek(row, dates);
  });
}
