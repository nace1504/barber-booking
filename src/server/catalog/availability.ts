// Availability of a barber on a day and the possible start marks of a service (FR-014, R1, RP-1;
// plan "Tính khả dụng", option 3A). Pure functions: no database, no clock. T030 loads the data of
// one location for a range of days in one read (loadScheduleData) and passes it here as is; the
// caller names the day ("today" is never read here).
//
// Spec definitions (spec "Định nghĩa dùng trong đặc tả"):
// - Shifts of barber T on day D: the shifts of T's exception for D if there is one (D21: an
//   exception replaces every template shift of that day), else the template shifts of D's weekday
//   (D2).
// - Availability of T on D: empty if T is not active, T's location is closed on D or T is off on D
//   (FR-011: a closure or time off wins over opening hours, template and exceptions; G-7: also over
//   an exception saved on that day; B-39: both kinds may cover the same day). Otherwise the
//   intersection of T's shifts on D with the opening hours of D's weekday. No opening hours row for
//   that weekday means closed (FR-008 (5)); no shift means empty (FR-009 (5)).
// - A start t is possible for a service of duration d when t is a 30-minute mark and [t, t + d)
//   lies inside one continuous segment of availability; two adjacent shifts form one segment
//   (FR-014 (4)-(6)). Whether T is eligible for the service (assigned, service and location active)
//   is not decided here: eligibleBarbers (T030) filters barbers before these functions are called.
//
// Times are minutes since 00:00 on 30-minute marks, ranges are half-open [start, end), all within
// one day (D4: nothing crosses midnight; the last mark is 23:30, so every end is at most 23:30).
import { isoWeekdayOf } from './schemas/schedule';
import { DURATION_MAX, DURATION_MIN, DURATION_STEP } from './schemas/service';

/** Spec "Mốc 30 phút" (A4, D4): a possible start has minutes 00 or 30. */
export const MARK_STEP_MIN = 30;

/** A continuous range [start, end) of one day, in minutes since 00:00. */
export type Interval = { start: number; end: number };

/** A range of whole days, first and last day included, both 'YYYY-MM-DD' (as in closures.ts). */
export type DayRange = { first: string; last: string };

/**
 * Schedule data of one location for the days `first`..`last` (included), as loadScheduleData (T030)
 * reads it: one array per table, field names of src/server/db/schema.ts, ranges of
 * `location_closure.days` / `barber_time_off.days` read as their first and last day.
 */
export type ScheduleData = {
  /** First day of the loaded range, 'YYYY-MM-DD'. */
  first: string;
  /** Last day of the loaded range (included), 'YYYY-MM-DD'. */
  last: string;
  /** opening_hours rows; a weekday (1 = Monday .. 7 = Sunday) without a row is closed. */
  openingHours: readonly { weekday: number; openMin: number; closeMin: number }[];
  /** location_closure rows overlapping the range. */
  locationClosures: readonly DayRange[];
  /** Barbers of the location (inactive ones included). */
  barbers: readonly { id: string; active: boolean }[];
  /** shift_template rows of those barbers. */
  shiftTemplates: readonly {
    barberId: string;
    weekday: number;
    startMin: number;
    endMin: number;
  }[];
  /** shift_exception rows of those barbers within the range. */
  shiftExceptions: readonly {
    barberId: string;
    workDate: string;
    startMin: number;
    endMin: number;
  }[];
  /** barber_time_off rows of those barbers overlapping the range. */
  barberTimeOff: readonly ({ barberId: string } & DayRange)[];
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const covers = (range: DayRange, date: string): boolean =>
  range.first <= date && date <= range.last;

/**
 * Sorts the intervals and joins the ones that overlap or touch (FR-014 (5): adjacent shifts are one
 * segment). Empty intervals are dropped. Returns new objects; the input is not changed.
 */
function joinIntervals(intervals: readonly Interval[]): Interval[] {
  const sorted = intervals
    .filter((i) => i.start < i.end)
    .map((i) => ({ start: i.start, end: i.end }))
    .sort((a, b) => a.start - b.start);
  const joined: Interval[] = [];
  for (const next of sorted) {
    const last = joined.at(-1);
    if (last !== undefined && next.start <= last.end) {
      last.end = Math.max(last.end, next.end);
    } else {
      joined.push(next);
    }
  }
  return joined;
}

/**
 * FR-014 (1)-(3): availability of `barberId` on `date` ('YYYY-MM-DD'), sorted, with adjacent or
 * overlapping parts joined into one interval. A barber not in `data` (not of this location) has
 * none. Throws RangeError when `date` is not 'YYYY-MM-DD' or lies outside `data.first`..`data.last`
 * (the closures and exceptions of that day were not loaded, so the answer would be wrong).
 */
export function computeAvailability(
  data: ScheduleData,
  barberId: string,
  date: string,
): Interval[] {
  if (!ISO_DATE.test(date)) throw new RangeError('date must be YYYY-MM-DD');
  if (date < data.first || date > data.last) {
    throw new RangeError('date is outside the loaded schedule range');
  }
  const barber = data.barbers.find((b) => b.id === barberId);
  if (barber === undefined || !barber.active) return [];
  // FR-011 (1)(3), G-7, B-39: a closure or time off empties the day, whatever else is declared.
  if (data.locationClosures.some((r) => covers(r, date))) return [];
  if (data.barberTimeOff.some((r) => r.barberId === barberId && covers(r, date))) return [];

  const weekday = isoWeekdayOf(date);
  const hours = data.openingHours.find((h) => h.weekday === weekday);
  if (hours === undefined) return []; // FR-008 (5): no row = closed

  // D21: the exception of the day replaces the whole template of that day.
  const exception = data.shiftExceptions.filter(
    (s) => s.barberId === barberId && s.workDate === date,
  );
  const shifts =
    exception.length > 0
      ? exception
      : data.shiftTemplates.filter((s) => s.barberId === barberId && s.weekday === weekday);

  return joinIntervals(
    shifts.map((s) => ({
      start: Math.max(s.startMin, hours.openMin),
      end: Math.min(s.endMin, hours.closeMin),
    })),
  );
}

/** D3: 30, 60, ..., 240 minutes. */
function isServiceDuration(durationMin: number): boolean {
  return (
    Number.isInteger(durationMin) &&
    durationMin >= DURATION_MIN &&
    durationMin <= DURATION_MAX &&
    durationMin % DURATION_STEP === 0
  );
}

/**
 * FR-014 (4)-(6): every 30-minute mark t (ascending) with [t, t + durationMin) inside one
 * continuous segment of `availability`. The intervals are joined first, so adjacent intervals
 * count as one segment whatever their order. Throws RangeError when `durationMin` is not a service
 * duration of D3 (a multiple of 30 from 30 to 240): such a value never comes from a valid service.
 */
export function possibleStarts(availability: readonly Interval[], durationMin: number): number[] {
  if (!isServiceDuration(durationMin)) {
    throw new RangeError('durationMin must be a multiple of 30 from 30 to 240 (D3)');
  }
  const starts: number[] = [];
  for (const segment of joinIntervals(availability)) {
    const firstMark = Math.ceil(segment.start / MARK_STEP_MIN) * MARK_STEP_MIN;
    for (let t = firstMark; t + durationMin <= segment.end; t += MARK_STEP_MIN) {
      starts.push(t);
    }
  }
  return starts;
}
