// Availability of a barber on a day and the possible start marks of a service (FR-014, R1, RP-1;
// plan "Tính khả dụng", option 3A). Pure functions: no database, no clock. T030 loads the data of
// one location for a range of days in one read (loadScheduleData, schedule-data.ts), indexes it
// once with prepareScheduleData and passes it here; the caller names the day ("today" is never
// read here).
//
// Index (B-42, B-44; owner decision 2026-12-01): the lookups below go through a ScheduleIndex
// (Maps by barber, by barber and weekday, by barber and date) instead of scanning every array on
// each call. prepareScheduleData builds it once for a frozen copy of the data and keeps it in a
// WeakMap; for data that was not prepared (unit tests, any plain object) the index is built on
// the call, so both paths run the same code and give the same answer.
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
import { isCalendarDate, isoWeekdayOf } from './schemas/schedule';
import { DURATION_MAX, DURATION_MIN, DURATION_STEP } from './schemas/service';

/** Spec "Mốc 30 phút" (A4, D4): a possible start has minutes 00 or 30. */
export const MARK_STEP_MIN = 30;

/** A continuous range [start, end) of one day, in minutes since 00:00. */
export type Interval = { start: number; end: number };

/** A range of whole days, first and last day included, both 'YYYY-MM-DD' (as in closures.ts). */
export type DayRange = { readonly first: string; readonly last: string };

/**
 * Schedule data of one location for the days `first`..`last` (included), as loadScheduleData (T030)
 * reads it: one array per table, field names of src/server/db/schema.ts, ranges of
 * `location_closure.days` / `barber_time_off.days` read as their first and last day. Readonly
 * all the way down: loadScheduleData returns it deep-frozen (prepareScheduleData).
 */
export type ScheduleData = {
  /** First day of the loaded range, 'YYYY-MM-DD'. */
  readonly first: string;
  /** Last day of the loaded range (included), 'YYYY-MM-DD'. */
  readonly last: string;
  /** opening_hours rows; a weekday (1 = Monday .. 7 = Sunday) without a row is closed. */
  readonly openingHours: readonly {
    readonly weekday: number;
    readonly openMin: number;
    readonly closeMin: number;
  }[];
  /** location_closure rows overlapping the range. */
  readonly locationClosures: readonly DayRange[];
  /** Barbers of the location (inactive ones included). */
  readonly barbers: readonly { readonly id: string; readonly active: boolean }[];
  /** shift_template rows of those barbers. */
  readonly shiftTemplates: readonly {
    readonly barberId: string;
    readonly weekday: number;
    readonly startMin: number;
    readonly endMin: number;
  }[];
  /** shift_exception rows of those barbers within the range. */
  readonly shiftExceptions: readonly {
    readonly barberId: string;
    readonly workDate: string;
    readonly startMin: number;
    readonly endMin: number;
  }[];
  /** barber_time_off rows of those barbers overlapping the range. */
  readonly barberTimeOff: readonly ({ readonly barberId: string } & DayRange)[];
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MINUTES_PER_DAY = 24 * 60;

/** A real calendar day written 'YYYY-MM-DD' ('2026-02-30', '2026-12-32' are not). */
function isCalendarDay(value: string): boolean {
  const match = ISO_DATE.exec(value);
  return match !== null && isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

const covers = (range: DayRange, date: string): boolean =>
  range.first <= date && date <= range.last;

type Shift = { readonly startMin: number; readonly endMin: number };

/** Lookups of one ScheduleData; the arrays keep the order of the source rows. */
type ScheduleIndex = {
  /** barberId → active (first row wins, like Array.find). */
  barbers: ReadonlyMap<string, boolean>;
  /** weekday → opening hours (first row wins). */
  hours: ReadonlyMap<number, { openMin: number; closeMin: number }>;
  closures: readonly DayRange[];
  /** barberId → time off ranges. */
  timeOff: ReadonlyMap<string, readonly DayRange[]>;
  /** barberId → weekday → template shifts. */
  templates: ReadonlyMap<string, ReadonlyMap<number, readonly Shift[]>>;
  /** barberId → date → exception shifts. */
  exceptions: ReadonlyMap<string, ReadonlyMap<string, readonly Shift[]>>;
};

/** Appends `value` to the list of `outer` → `inner` (creating both levels on the way). */
function push2<K1, K2, V>(map: Map<K1, Map<K2, V[]>>, outer: K1, inner: K2, value: V): void {
  let byInner = map.get(outer);
  if (byInner === undefined) {
    byInner = new Map();
    map.set(outer, byInner);
  }
  const list = byInner.get(inner);
  if (list === undefined) byInner.set(inner, [value]);
  else list.push(value);
}

function buildIndex(data: ScheduleData): ScheduleIndex {
  const barbers = new Map<string, boolean>();
  for (const b of data.barbers) if (!barbers.has(b.id)) barbers.set(b.id, b.active);
  const hours = new Map<number, { openMin: number; closeMin: number }>();
  for (const h of data.openingHours) if (!hours.has(h.weekday)) hours.set(h.weekday, h);
  const timeOff = new Map<string, DayRange[]>();
  for (const r of data.barberTimeOff) {
    const list = timeOff.get(r.barberId);
    if (list === undefined) timeOff.set(r.barberId, [r]);
    else list.push(r);
  }
  const templates = new Map<string, Map<number, Shift[]>>();
  for (const s of data.shiftTemplates) push2(templates, s.barberId, s.weekday, s);
  const exceptions = new Map<string, Map<string, Shift[]>>();
  for (const s of data.shiftExceptions) push2(exceptions, s.barberId, s.workDate, s);
  return { barbers, hours, closures: data.locationClosures, timeOff, templates, exceptions };
}

/** Indexes of the data returned by prepareScheduleData (frozen, so an index never goes stale). */
const prepared = new WeakMap<ScheduleData, ScheduleIndex>();

const indexOf = (data: ScheduleData): ScheduleIndex => prepared.get(data) ?? buildIndex(data);

/** Whether `data` was returned by prepareScheduleData (its index is built once and reused). */
export function isPreparedScheduleData(data: ScheduleData): boolean {
  return prepared.has(data);
}

/**
 * B-44: a deep-frozen copy of `data` whose lookups are indexed once (by barber, by barber and
 * weekday, by barber and date), so that computing a whole location over the loaded range does not
 * rescan every array on each call. Results are the same as with `data` itself. loadScheduleData
 * (T030) returns prepared data.
 */
export function prepareScheduleData(data: ScheduleData): ScheduleData {
  const rows = <T extends object>(list: readonly T[]): readonly T[] =>
    Object.freeze(list.map((row) => Object.freeze({ ...row })));
  const copy: ScheduleData = Object.freeze({
    first: data.first,
    last: data.last,
    openingHours: rows(data.openingHours),
    locationClosures: rows(data.locationClosures),
    barbers: rows(data.barbers),
    shiftTemplates: rows(data.shiftTemplates),
    shiftExceptions: rows(data.shiftExceptions),
    barberTimeOff: rows(data.barberTimeOff),
  });
  prepared.set(copy, buildIndex(copy));
  return copy;
}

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

/** Shifts of a barber on one day, with whether they come from an exception. */
export type ShiftsOfDay = {
  readonly shifts: readonly { readonly startMin: number; readonly endMin: number }[];
  readonly fromException: boolean;
};

/**
 * Spec "Ca làm của thợ T trong ngày D" (D2, D21): the shifts of T's exception for `date` if there is
 * one (they replace every template shift of that day), else the template shifts of the weekday of
 * `date`. Not clipped to opening hours and not joined; closures and time off are not looked at.
 * Shared rule for computeAvailability and the week schedule (T032). `date` must be a real
 * 'YYYY-MM-DD' day (checked by the callers).
 */
export function shiftsOfDay(data: ScheduleData, barberId: string, date: string): ShiftsOfDay {
  return shiftsFromIndex(indexOf(data), barberId, date);
}

function shiftsFromIndex(index: ScheduleIndex, barberId: string, date: string): ShiftsOfDay {
  const exception = index.exceptions.get(barberId)?.get(date);
  if (exception !== undefined && exception.length > 0) {
    return { shifts: [...exception], fromException: true };
  }
  const template = index.templates.get(barberId)?.get(isoWeekdayOf(date));
  return { shifts: template === undefined ? [] : [...template], fromException: false };
}

/**
 * FR-014 (1)-(3): availability of `barberId` on `date` ('YYYY-MM-DD'), sorted, with adjacent or
 * overlapping parts joined into one interval. A barber not in `data` (not of this location) has
 * none. Throws RangeError when `date`, `data.first` or `data.last` is not a real 'YYYY-MM-DD' day,
 * when `data.first` > `data.last`, or when `date` lies outside `data.first`..`data.last` (the
 * closures and exceptions of that day were not loaded, so the answer would be wrong).
 */
export function computeAvailability(
  data: ScheduleData,
  barberId: string,
  date: string,
): Interval[] {
  if (!isCalendarDay(date)) throw new RangeError('date must be a real YYYY-MM-DD day');
  if (!isCalendarDay(data.first) || !isCalendarDay(data.last)) {
    throw new RangeError('the loaded schedule range must be two real days');
  }
  // first > last needs no own check: no date can then lie inside the range (next check).
  if (date < data.first || date > data.last) {
    throw new RangeError('date is outside the loaded schedule range');
  }
  const index = indexOf(data);
  if (index.barbers.get(barberId) !== true) return []; // unknown or inactive barber
  // FR-011 (1)(3), G-7, B-39: a closure or time off empties the day, whatever else is declared.
  if (index.closures.some((r) => covers(r, date))) return [];
  if (index.timeOff.get(barberId)?.some((r) => covers(r, date)) === true) return [];

  const hours = index.hours.get(isoWeekdayOf(date));
  if (hours === undefined) return []; // FR-008 (5): no row = closed

  // D21: the exception of the day replaces the whole template of that day.
  return joinIntervals(
    shiftsFromIndex(index, barberId, date).shifts.map((s) => ({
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

const isMinuteOfDay = (value: number): boolean =>
  Number.isInteger(value) && value >= 0 && value <= MINUTES_PER_DAY;

/**
 * FR-014 (4)-(6): every 30-minute mark t (ascending) with [t, t + durationMin) inside one
 * continuous segment of `availability`. The intervals are joined first, so adjacent intervals
 * count as one segment whatever their order. Throws RangeError when `durationMin` is not a service
 * duration of D3 (a multiple of 30 from 30 to 240): such a value never comes from a valid service;
 * also when an interval bound is not an integer from 0 to 1440 (e.g. Infinity would never end).
 */
export function possibleStarts(availability: readonly Interval[], durationMin: number): number[] {
  if (!isServiceDuration(durationMin)) {
    throw new RangeError('durationMin must be a multiple of 30 from 30 to 240 (D3)');
  }
  for (const i of availability) {
    if (!isMinuteOfDay(i.start) || !isMinuteOfDay(i.end)) {
      throw new RangeError('interval bounds must be integers from 0 to 1440');
    }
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
