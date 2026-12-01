// T029: computeAvailability, possibleStarts (FR-014, R1, RP-1). Pure functions: no database, no
// clock. The numeric examples of the spec, the edges listed in tasks.md, and a comparison with a
// naive reference implementation on seeded random data (section "naive reference").
import { describe, expect, it } from 'vitest';
import { parseHHmm, toHHmm } from '../../src/lib/time';
import {
  computeAvailability,
  isPreparedScheduleData,
  possibleStarts,
  prepareScheduleData,
  shiftsOfDay,
  type DayRange,
  type Interval,
  type ScheduleData,
} from '../../src/server/catalog/availability';

// December 2026: 07/12 and 14/12 are Mondays, 08/12 and 15/12 Tuesdays, 13/12 a Sunday.
const MON = '2026-12-07';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const THU = '2026-12-10';
const FRI = '2026-12-11';
const SUN = '2026-12-13';
const NEXT_MON = '2026-12-14';
const NEXT_TUE = '2026-12-15';

const T = 'barber-t';
const T2 = 'barber-t2';

/** D3: every service duration. */
const DURATIONS = [30, 60, 90, 120, 150, 180, 210, 240];

function min(hhmm: string): number {
  const value = parseHHmm(hhmm);
  if (value === null) throw new Error(`bad time ${hhmm}`);
  return value;
}

/** "08:00-12:00" → one shift row field set (startMin, endMin). */
function span(text: string): { startMin: number; endMin: number } {
  const [start = '', end = ''] = text.split('-');
  return { startMin: min(start), endMin: min(end) };
}

/** Intervals as "HH:mm-HH:mm" for readable assertions. */
const show = (intervals: readonly Interval[]): string[] =>
  intervals.map((i) => `${toHHmm(i.start)}-${toHHmm(i.end)}`);

const showStarts = (starts: readonly number[]): string[] => starts.map(toHHmm);

/** Same weekday rows for Monday..Saturday (FR-014 examples: "B mở 08:00-20:00"); Sunday closed. */
function hoursMonToSat(text: string): ScheduleData['openingHours'] {
  const { startMin, endMin } = span(text);
  return [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openMin: startMin, closeMin: endMin }));
}

const template = (barberId: string, weekday: number, ...shifts: string[]) =>
  shifts.map((s) => ({ barberId, weekday, ...span(s) }));

const exception = (barberId: string, workDate: string, ...shifts: string[]) =>
  shifts.map((s) => ({ barberId, workDate, ...span(s) }));

/**
 * Location open 08:00-20:00 Monday..Saturday, closed Sunday; barbers T and T2 (active) with no
 * shift; data loaded for December 2026.
 */
function data(overrides: Partial<ScheduleData> = {}): ScheduleData {
  return {
    first: '2026-12-01',
    last: '2026-12-31',
    openingHours: hoursMonToSat('08:00-20:00'),
    locationClosures: [],
    barbers: [
      { id: T, active: true },
      { id: T2, active: true },
    ],
    shiftTemplates: [],
    shiftExceptions: [],
    barberTimeOff: [],
    ...overrides,
  };
}

/** Every day of the loaded range of `d`. */
function daysOf(d: ScheduleData): string[] {
  const days: string[] = [];
  for (let day = d.first; day <= d.last; day = addDays(day, 1)) days.push(day);
  return days;
}

function addDays(date: string, n: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + n);
  return at.toISOString().slice(0, 10);
}

/** T works Monday..Saturday 08:00-12:00 and 13:00-20:00; T2 Monday..Saturday 09:00-17:00. */
const weekShifts = [1, 2, 3, 4, 5, 6].flatMap((w) => [
  ...template(T, w, '08:00-12:00', '13:00-20:00'),
  ...template(T2, w, '09:00-17:00'),
]);
const T_DAY = ['08:00-12:00', '13:00-20:00'];
const T2_DAY = ['09:00-17:00'];

describe('T029 computeAvailability: spec examples', () => {
  it('FR-014 (1) open 08-20, shifts 08-12 & 13-20 → 08:00-12:00, 13:00-20:00', () => {
    const d = data({ shiftTemplates: template(T, 1, '08:00-12:00', '13:00-20:00') });
    expect(show(computeAvailability(d, T, MON))).toEqual(['08:00-12:00', '13:00-20:00']);
  });

  it('FR-014 (2) exception 14-18 → 14:00-18:00 (D21: replaces the whole template of D)', () => {
    const d = data({
      shiftTemplates: template(T, 1, '08:00-12:00', '13:00-20:00'),
      shiftExceptions: exception(T, MON, '14:00-18:00'),
    });
    expect(show(computeAvailability(d, T, MON))).toEqual(['14:00-18:00']);
    // The same weekday one week later keeps the template (D2).
    expect(show(computeAvailability(d, T, NEXT_MON))).toEqual(['08:00-12:00', '13:00-20:00']);
  });

  it('FR-014 (3) location closed on D → empty for every barber', () => {
    const d = data({ shiftTemplates: weekShifts, locationClosures: [{ first: MON, last: MON }] });
    expect(computeAvailability(d, T, MON)).toEqual([]);
    expect(computeAvailability(d, T2, MON)).toEqual([]);
  });

  it('FR-014 (3) barber off on D → empty for that barber only', () => {
    const d = data({
      shiftTemplates: weekShifts,
      barberTimeOff: [{ barberId: T, first: MON, last: MON }],
    });
    expect(computeAvailability(d, T, MON)).toEqual([]);
    expect(show(computeAvailability(d, T2, MON))).toEqual(T2_DAY);
  });

  it('FR-014 (3) inactive barber → empty on every day, the other barber unchanged', () => {
    const d = data({
      shiftTemplates: weekShifts,
      barbers: [
        { id: T, active: false },
        { id: T2, active: true },
      ],
    });
    for (const day of daysOf(d)) expect(computeAvailability(d, T, day), day).toEqual([]);
    expect(show(computeAvailability(d, T2, MON))).toEqual(T2_DAY);
  });

  it('FR-008 (5) location without opening hours → empty for every barber on every day', () => {
    const d = data({ openingHours: [], shiftTemplates: weekShifts });
    for (const day of daysOf(d)) {
      expect(computeAvailability(d, T, day), day).toEqual([]);
      expect(computeAvailability(d, T2, day), day).toEqual([]);
    }
  });

  it('FR-009 (5) barber without template → empty on every day', () => {
    const d = data({ shiftTemplates: template(T2, 1, '09:00-17:00') });
    for (const day of daysOf(d)) expect(computeAvailability(d, T, day), day).toEqual([]);
    expect(show(computeAvailability(d, T2, MON))).toEqual(T2_DAY);
  });

  it('FR-009 (2) exception on 08/12 changes 08/12 only; 15/12 (same weekday) keeps the template', () => {
    const d = data({
      shiftTemplates: template(T, 2, '09:00-18:00'),
      shiftExceptions: exception(T, TUE, '13:00-18:00'),
    });
    expect(show(computeAvailability(d, T, TUE))).toEqual(['13:00-18:00']);
    expect(show(computeAvailability(d, T, NEXT_TUE))).toEqual(['09:00-18:00']);
  });

  it('D21 exception of another barber does not change T', () => {
    const d = data({
      shiftTemplates: weekShifts,
      shiftExceptions: exception(T2, MON, '14:00-15:00'),
    });
    expect(show(computeAvailability(d, T, MON))).toEqual(T_DAY);
    expect(show(computeAvailability(d, T2, MON))).toEqual(['14:00-15:00']);
  });

  it('D21 exception with several shifts, one partly outside opening hours, is clipped too', () => {
    const d = data({
      shiftTemplates: template(T, 1, '08:00-20:00'),
      shiftExceptions: exception(T, MON, '07:00-09:00', '15:00-16:00'),
    });
    expect(show(computeAvailability(d, T, MON))).toEqual(['08:00-09:00', '15:00-16:00']);
  });

  it('D21 exception whose shifts are all outside opening hours → empty (no fallback to the template)', () => {
    const d = data({
      shiftTemplates: template(T, 1, '08:00-20:00'),
      shiftExceptions: exception(T, MON, '06:00-08:00', '20:00-22:00'),
    });
    expect(computeAvailability(d, T, MON)).toEqual([]);
  });

  it('D21 shiftsOfDay: the exception of the date replaces the template; else the weekday template', () => {
    const d = data({
      shiftTemplates: template(T, 1, '08:00-12:00', '13:00-20:00'),
      shiftExceptions: exception(T, MON, '14:00-18:00'),
    });
    expect(shiftsOfDay(d, T, MON)).toEqual({
      shifts: [span('14:00-18:00')].map((x) => ({ barberId: T, workDate: MON, ...x })),
      fromException: true,
    });
    expect(shiftsOfDay(d, T, NEXT_MON).fromException).toBe(false);
    expect(shiftsOfDay(d, T, NEXT_MON).shifts.map((x) => [x.startMin, x.endMin])).toEqual([
      [min('08:00'), min('12:00')],
      [min('13:00'), min('20:00')],
    ]);
    expect(shiftsOfDay(d, T2, MON)).toEqual({ shifts: [], fromException: false });
  });

  it('D2 a template applies to its weekday only', () => {
    const d = data({ shiftTemplates: template(T, 1, '08:00-12:00') });
    expect(show(computeAvailability(d, T, MON))).toEqual(['08:00-12:00']);
    expect(show(computeAvailability(d, T, NEXT_MON))).toEqual(['08:00-12:00']);
    for (const day of [TUE, WED, THU, FRI, SUN]) {
      expect(computeAvailability(d, T, day), day).toEqual([]);
    }
  });

  it('G-7 a location closure wins over an exception saved on that day', () => {
    const d = data({
      shiftExceptions: exception(T, MON, '14:00-18:00'),
      locationClosures: [{ first: MON, last: MON }],
    });
    expect(computeAvailability(d, T, MON)).toEqual([]);
  });

  it('G-7 a barber time off wins over an exception saved on that day', () => {
    const d = data({
      shiftExceptions: exception(T, MON, '14:00-18:00'),
      barberTimeOff: [{ barberId: T, first: MON, last: MON }],
    });
    expect(computeAvailability(d, T, MON)).toEqual([]);
  });
});

describe('T029 computeAvailability: closures and time off (FR-011)', () => {
  it('FR-011 (1) closure on 07/12 empties every barber that day; 14/12 unchanged; other location unchanged', () => {
    const d = data({ shiftTemplates: weekShifts, locationClosures: [{ first: MON, last: MON }] });
    expect(computeAvailability(d, T, MON)).toEqual([]);
    expect(computeAvailability(d, T2, MON)).toEqual([]);
    expect(show(computeAvailability(d, T, NEXT_MON))).toEqual(T_DAY);
    // Another location: its own data, without the closure.
    const other = data({ shiftTemplates: weekShifts });
    expect(show(computeAvailability(other, T, MON))).toEqual(T_DAY);
  });

  it('FR-011 (1) one-day closure on D: D empty, D-1 and D+1 unchanged', () => {
    const d = data({ shiftTemplates: weekShifts, locationClosures: [{ first: WED, last: WED }] });
    expect(show(computeAvailability(d, T, TUE))).toEqual(T_DAY);
    expect(computeAvailability(d, T, WED)).toEqual([]);
    expect(show(computeAvailability(d, T, THU))).toEqual(T_DAY);
  });

  it('FR-011 (1) multi-day closure: first, middle and last day empty; D-1 and D+1 unchanged', () => {
    const d = data({ shiftTemplates: weekShifts, locationClosures: [{ first: TUE, last: THU }] });
    expect(show(computeAvailability(d, T, MON))).toEqual(T_DAY);
    for (const day of [TUE, WED, THU]) expect(computeAvailability(d, T2, day), day).toEqual([]);
    expect(show(computeAvailability(d, T, FRI))).toEqual(T_DAY);
  });

  it('FR-011 (2) without the closure the day is back to what it was', () => {
    const before = data({ shiftTemplates: weekShifts });
    const closed = data({
      shiftTemplates: weekShifts,
      locationClosures: [{ first: MON, last: MON }],
    });
    const after = data({ shiftTemplates: weekShifts, locationClosures: [] });
    expect(computeAvailability(closed, T, MON)).toEqual([]);
    expect(computeAvailability(after, T, MON)).toEqual(computeAvailability(before, T, MON));
  });

  it('FR-011 (3) time off 08/12-09/12 empties T on both days; T2 unchanged; 07/12 and 10/12 unchanged', () => {
    const d = data({
      shiftTemplates: weekShifts,
      barberTimeOff: [{ barberId: T, first: TUE, last: WED }],
    });
    expect(show(computeAvailability(d, T, MON))).toEqual(T_DAY);
    expect(computeAvailability(d, T, TUE)).toEqual([]);
    expect(computeAvailability(d, T, WED)).toEqual([]);
    expect(show(computeAvailability(d, T, THU))).toEqual(T_DAY);
    for (const day of [TUE, WED])
      expect(show(computeAvailability(d, T2, day)), day).toEqual(T2_DAY);
  });

  it('FR-011 (3) three-day time off: first, middle and last day empty', () => {
    const d = data({
      shiftTemplates: weekShifts,
      barberTimeOff: [{ barberId: T, first: TUE, last: THU }],
    });
    for (const day of [TUE, WED, THU]) expect(computeAvailability(d, T, day), day).toEqual([]);
    expect(show(computeAvailability(d, T, MON))).toEqual(T_DAY);
    expect(show(computeAvailability(d, T, FRI))).toEqual(T_DAY);
  });

  it('B-39 time off overlapping a location closure: every day of the union is empty, nothing else', () => {
    const d = data({
      shiftTemplates: weekShifts,
      locationClosures: [{ first: TUE, last: WED }],
      barberTimeOff: [{ barberId: T, first: WED, last: THU }],
    });
    expect(show(computeAvailability(d, T, MON))).toEqual(T_DAY);
    for (const day of [TUE, WED, THU]) expect(computeAvailability(d, T, day), day).toEqual([]);
    expect(show(computeAvailability(d, T, FRI))).toEqual(T_DAY);
    // T2 only follows the closure.
    expect(computeAvailability(d, T2, WED)).toEqual([]);
    expect(show(computeAvailability(d, T2, THU))).toEqual(T2_DAY);
  });

  it('FR-011 a range starting before the loaded range still covers its days inside it', () => {
    const d = data({
      shiftTemplates: weekShifts,
      locationClosures: [{ first: '2026-11-25', last: '2026-12-02' }],
    });
    expect(computeAvailability(d, T, '2026-12-01')).toEqual([]);
    expect(computeAvailability(d, T, '2026-12-02')).toEqual([]);
    expect(show(computeAvailability(d, T, '2026-12-03'))).toEqual(T_DAY);
  });
});

describe('T029 computeAvailability: edges', () => {
  it('FR-014 shift partially outside opening hours is clipped; a shift fully outside is dropped', () => {
    const d = data({
      shiftTemplates: [
        ...template(T, 1, '07:00-09:00', '19:00-21:00'),
        ...template(T, 2, '06:00-22:00'),
        ...template(T, 3, '05:00-07:00', '06:00-08:00', '20:00-22:00'),
      ],
    });
    expect(show(computeAvailability(d, T, MON))).toEqual(['08:00-09:00', '19:00-20:00']);
    expect(show(computeAvailability(d, T, TUE))).toEqual(['08:00-20:00']);
    // 06:00-08:00 only touches the opening at 08:00: [06:00, 08:00) ∩ [08:00, 20:00) is empty.
    expect(computeAvailability(d, T, WED)).toEqual([]);
  });

  it('FR-014 shift exactly equal to the opening hours → the whole opening', () => {
    const d = data({ shiftTemplates: template(T, 1, '08:00-20:00') });
    expect(show(computeAvailability(d, T, MON))).toEqual(['08:00-20:00']);
  });

  it('FR-008 exception on a weekday that is closed (Sunday) → empty', () => {
    const d = data({ shiftExceptions: exception(T, SUN, '09:00-12:00') });
    expect(computeAvailability(d, T, SUN)).toEqual([]);
  });

  it('FR-014 (5) adjacent shifts are joined into one interval', () => {
    const d = data({ shiftTemplates: template(T, 1, '10:00-12:00', '08:00-10:00', '12:00-14:00') });
    expect(show(computeAvailability(d, T, MON))).toEqual(['08:00-14:00']);
  });

  it('FR-014 rows in any order → sorted result', () => {
    const d = data({ shiftTemplates: template(T, 1, '15:00-16:00', '08:00-09:00', '11:00-12:00') });
    expect(show(computeAvailability(d, T, MON))).toEqual([
      '08:00-09:00',
      '11:00-12:00',
      '15:00-16:00',
    ]);
  });

  it('FR-014 overlapping rows (refused by the database, D5) still give their union', () => {
    const d = data({ shiftTemplates: template(T, 1, '08:00-12:00', '10:00-14:00', '09:00-10:00') });
    expect(show(computeAvailability(d, T, MON))).toEqual(['08:00-14:00']);
  });

  it('D4 shift ending 23:30 (the last mark) is kept to 23:30', () => {
    const d = data({
      openingHours: [{ weekday: 1, openMin: 0, closeMin: min('23:30') }],
      shiftTemplates: template(T, 1, '20:00-23:30'),
    });
    expect(show(computeAvailability(d, T, MON))).toEqual(['20:00-23:30']);
  });

  it('FR-014 unknown barber (not of this location) → empty, no throw', () => {
    const d = data({ shiftTemplates: weekShifts });
    expect(computeAvailability(d, 'barber-of-another-location', MON)).toEqual([]);
  });

  it('FR-014 empty input → empty output, no throw', () => {
    const empty: ScheduleData = {
      first: MON,
      last: MON,
      openingHours: [],
      locationClosures: [],
      barbers: [],
      shiftTemplates: [],
      shiftExceptions: [],
      barberTimeOff: [],
    };
    expect(computeAvailability(empty, T, MON)).toEqual([]);
    expect(possibleStarts([], 60)).toEqual([]);
  });

  it('RP-1 date on the first and last day of the loaded range accepted; outside or malformed → RangeError', () => {
    const d = data({ shiftTemplates: template(T, 2, '08:00-12:00', '13:00-20:00') });
    expect(show(computeAvailability(d, T, '2026-12-01'))).toEqual(T_DAY); // Tuesday
    expect(computeAvailability(d, T, '2026-12-31')).toEqual([]); // Thursday, no shift
    for (const bad of ['2026-11-30', '2027-01-01', '2026-12-1', '01/12/2026', '']) {
      expect(() => computeAvailability(d, T, bad), bad).toThrow(RangeError);
    }
  });

  it('RP-1 impossible days (2026-02-30, 2026-12-32, 2026-12-99, 2026-13-01) → RangeError, also inside a range crossing the year', () => {
    const d = data({ first: '2026-12-15', last: '2027-01-14', shiftTemplates: weekShifts });
    for (const bad of ['2026-12-32', '2026-12-99', '2026-13-01', '2026-12-00']) {
      expect(() => computeAvailability(d, T, bad), bad).toThrow(RangeError);
    }
    const feb = data({ first: '2026-02-01', last: '2026-03-31', shiftTemplates: weekShifts });
    expect(() => computeAvailability(feb, T, '2026-02-30')).toThrow(RangeError);
    expect(() => computeAvailability(feb, T, '2026-02-29')).toThrow(RangeError); // 2026 not leap
    expect(show(computeAvailability(feb, T, '2026-02-28'))).toEqual(T_DAY); // a real Saturday
  });

  it('RP-1 loaded range must be two real days with first <= last → else RangeError', () => {
    for (const [first, last] of [
      ['2026-12-31', '2026-12-01'],
      ['2026-12-00', '2026-12-31'],
      ['2026-12-01', '2026-12-32'],
      ['', '2026-12-31'],
    ] as const) {
      const d = data({ first, last });
      expect(() => computeAvailability(d, T, '2026-12-10'), `${first}..${last}`).toThrow(
        RangeError,
      );
    }
  });

  it('RP-1 does not change its input (frozen data)', () => {
    const freeze = <V>(rows: readonly V[]): readonly V[] =>
      Object.freeze(rows.map((r) => Object.freeze({ ...r })));
    const d = data({ shiftTemplates: template(T, 1, '10:00-12:00', '08:00-10:00') });
    const frozen: ScheduleData = Object.freeze({
      ...d,
      openingHours: freeze(d.openingHours),
      barbers: freeze(d.barbers),
      shiftTemplates: freeze(d.shiftTemplates),
    });
    const availability = Object.freeze(
      computeAvailability(frozen, T, MON).map((i) => Object.freeze(i)),
    );
    expect(show(availability)).toEqual(['08:00-12:00']);
    expect(possibleStarts(availability, 60)).toHaveLength(7);
  });
});

describe('T029 possibleStarts', () => {
  const at = (...texts: string[]): Interval[] =>
    texts.map((t) => {
      const { startMin, endMin } = span(t);
      return { start: startMin, end: endMin };
    });

  it('FR-014 (4) 08-12, 60 min → 08:00..11:00 (7 starts), no 11:30', () => {
    const starts = showStarts(possibleStarts(at('08:00-12:00'), 60));
    expect(starts).toEqual(['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00']);
    expect(starts).not.toContain('11:30');
  });

  it('FR-014 (5) 08-10 + 10-12 adjacent shifts, 60 min → includes 09:30 (through computeAvailability)', () => {
    const d = data({ shiftTemplates: template(T, 1, '08:00-10:00', '10:00-12:00') });
    const starts = showStarts(possibleStarts(computeAvailability(d, T, MON), 60));
    expect(starts).toContain('09:30');
    expect(starts).toEqual(['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00']);
  });

  it('FR-014 (5) adjacent intervals given directly (out of order) count as one segment', () => {
    expect(showStarts(possibleStarts(at('10:00-12:00', '08:00-10:00'), 60))).toContain('09:30');
  });

  it('FR-014 (6) 08-12 & 13-20, 90 min → no 11:00, 11:30', () => {
    const starts = showStarts(possibleStarts(at('08:00-12:00', '13:00-20:00'), 90));
    expect(starts).not.toContain('11:00');
    expect(starts).not.toContain('11:30');
    expect(starts).toEqual([
      ...['08:00', '08:30', '09:00', '09:30', '10:00', '10:30'],
      ...['13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30'],
      '18:00',
      '18:30',
    ]);
  });

  it('FR-002 (8) the same availability gives other starts when the duration changes 30 → 60', () => {
    expect(showStarts(possibleStarts(at('08:00-09:30'), 30))).toEqual(['08:00', '08:30', '09:00']);
    expect(showStarts(possibleStarts(at('08:00-09:30'), 60))).toEqual(['08:00', '08:30']);
  });

  it('D4 shift 23:00-23:30 with 30 min → single start 23:00', () => {
    const d = data({
      openingHours: [{ weekday: 1, openMin: 0, closeMin: min('23:30') }],
      shiftTemplates: template(T, 1, '23:00-23:30'),
    });
    expect(showStarts(possibleStarts(computeAvailability(d, T, MON), 30))).toEqual(['23:00']);
  });

  it('D4 shift ending 23:30, 60 min → last start 22:30; no 23:00, 23:30', () => {
    expect(showStarts(possibleStarts(at('20:00-23:30'), 60))).toEqual([
      '20:00',
      '20:30',
      '21:00',
      '21:30',
      '22:00',
      '22:30',
    ]);
  });

  it('D3 duration 240: exactly 240 min available → one start; 210 min → none', () => {
    expect(showStarts(possibleStarts(at('08:00-12:00'), 240))).toEqual(['08:00']);
    expect(possibleStarts(at('08:00-11:30'), 240)).toEqual([]);
  });

  it('D3 duration 30 (the shortest): every mark of the segment', () => {
    expect(showStarts(possibleStarts(at('08:00-09:30'), 30))).toEqual(['08:00', '08:30', '09:00']);
  });

  it('FR-014 (5) three adjacent shifts 08-10, 10-12, 12-14 with 240 min → 08:00 ... 10:00', () => {
    const d = data({ shiftTemplates: template(T, 1, '08:00-10:00', '10:00-12:00', '12:00-14:00') });
    expect(showStarts(possibleStarts(computeAvailability(d, T, MON), 240))).toEqual([
      '08:00',
      '08:30',
      '09:00',
      '09:30',
      '10:00',
    ]);
  });

  it('FR-014 duration longer than any segment → no starts', () => {
    expect(possibleStarts(at('08:00-10:00', '10:30-12:30'), 150)).toEqual([]);
  });

  it('FR-014 a start is never in a gap: [t, t + d) spanning a 30-min break is refused', () => {
    const starts = showStarts(possibleStarts(at('08:00-10:00', '10:30-12:30'), 60));
    expect(starts).toEqual(['08:00', '08:30', '09:00', '10:30', '11:00', '11:30']);
  });

  it('FR-014 starts are 30-minute marks even if a segment does not start on one', () => {
    expect(
      showStarts(possibleStarts([{ start: min('08:00') + 10, end: min('10:00') }], 60)),
    ).toEqual(['08:30', '09:00']);
  });

  it('D4 no start crosses midnight: open and work 00:00-23:30, every duration', () => {
    const d = data({
      openingHours: [{ weekday: 1, openMin: 0, closeMin: min('23:30') }],
      shiftTemplates: template(T, 1, '00:00-23:30'),
    });
    const availability = computeAvailability(d, T, MON);
    expect(show(availability)).toEqual(['00:00-23:30']);
    for (const duration of DURATIONS) {
      const starts = possibleStarts(availability, duration);
      expect(starts[0], String(duration)).toBe(0);
      expect(starts.at(-1), String(duration)).toBe(min('23:30') - duration);
      expect(starts, String(duration)).toHaveLength((min('23:30') - duration) / 30 + 1);
      for (const t of starts) expect(t + duration).toBeLessThanOrEqual(min('23:30'));
    }
  });

  it('D3 durations not in 30..240 step 30 (45, 75, 15, 0, -30, 270, 60.5, NaN, Infinity) → RangeError', () => {
    for (const bad of [45, 75, 15, 0, -30, 270, 60.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => possibleStarts(at('08:00-20:00'), bad), String(bad)).toThrow(RangeError);
    }
  });

  it('RP-1 interval bounds not integers in 0..1440 (Infinity, NaN, 60.5, -30, 1470) → RangeError', () => {
    const bad: Interval[] = [
      { start: 480, end: Number.POSITIVE_INFINITY },
      { start: Number.NaN, end: 600 },
      { start: 480, end: 600.5 },
      { start: -30, end: 600 },
      { start: 480, end: 1470 },
    ];
    for (const interval of bad) {
      expect(() => possibleStarts([interval], 60), JSON.stringify(interval)).toThrow(RangeError);
    }
    expect(possibleStarts([{ start: 1380, end: 1440 }], 60)).toEqual([1380]);
  });
});

// ---------------------------------------------------------------------------------------------
// Naive reference: minute by minute, written independently of availability.ts (own weekday and
// date range arithmetic, no interval joining), compared on seeded random data. A failure prints the
// seed; set AVAILABILITY_SEED=<seed> to replay that seed alone.

/** mulberry32: small seeded PRNG (no dependency). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MINUTES_PER_DAY = 24 * 60;
const LAST_MARK_INDEX = 47; // 23:30 = 47 * 30

/** Available minutes of the day, by brute force over the spec definition. */
function naiveMinutes(d: ScheduleData, barberId: string, date: string): boolean[] {
  const free = new Array<boolean>(MINUTES_PER_DAY).fill(false);
  const barber = d.barbers.find((b) => b.id === barberId);
  if (!barber || !barber.active) return free;
  const dayList = (first: string, last: string): string[] => {
    const days: string[] = [];
    for (let day = first; day <= last; day = addDays(day, 1)) days.push(day);
    return days;
  };
  if (d.locationClosures.some((r) => dayList(r.first, r.last).includes(date))) return free;
  const off = d.barberTimeOff.filter((r) => r.barberId === barberId);
  if (off.some((r) => dayList(r.first, r.last).includes(date))) return free;
  const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekday = jsDay === 0 ? 7 : jsDay;
  const hours = d.openingHours.filter((h) => h.weekday === weekday);
  const own = d.shiftExceptions.filter((s) => s.barberId === barberId && s.workDate === date);
  const shifts =
    own.length > 0
      ? own
      : d.shiftTemplates.filter((s) => s.barberId === barberId && s.weekday === weekday);
  for (let m = 0; m < MINUTES_PER_DAY; m += 1) {
    const open = hours.some((h) => h.openMin <= m && m < h.closeMin);
    const working = shifts.some((s) => s.startMin <= m && m < s.endMin);
    free[m] = open && working;
  }
  return free;
}

/**
 * Independent oracle of shiftsOfDay (D2, D21), written as plain filters over the source arrays:
 * the exception rows of (barber, date) in source order if any, else the template rows of
 * (barber, weekday of date) in source order. Weekday by getUTCDay, not isoWeekdayOf.
 */
function naiveShiftsOfDay(d: ScheduleData, barberId: string, date: string) {
  const own = d.shiftExceptions.filter((s) => s.barberId === barberId && s.workDate === date);
  if (own.length > 0) return { shifts: own, fromException: true };
  const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekday = jsDay === 0 ? 7 : jsDay;
  return {
    shifts: d.shiftTemplates.filter((s) => s.barberId === barberId && s.weekday === weekday),
    fromException: false,
  };
}

/** Maximal runs of available minutes. */
function naiveIntervals(free: readonly boolean[]): Interval[] {
  const out: Interval[] = [];
  for (let m = 0; m < MINUTES_PER_DAY; m += 1) {
    if (!free[m]) continue;
    const start = m;
    while (m < MINUTES_PER_DAY && free[m]) m += 1;
    out.push({ start, end: m });
  }
  return out;
}

/** Every mark t of the day with each minute of [t, t + duration) available. */
function naiveStarts(free: readonly boolean[], duration: number): number[] {
  const out: number[] = [];
  for (let t = 0; t < MINUTES_PER_DAY; t += 30) {
    if (t + duration > MINUTES_PER_DAY) break;
    let ok = true;
    for (let m = t; m < t + duration && ok; m += 1) ok = free[m] === true;
    if (ok) out.push(t);
  }
  return out;
}

/** Random schedule data of one location for 14 days (crossing months and years). */
function randomData(rand: () => number): ScheduleData {
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const chance = (p: number) => rand() < p;
  const first = addDays('2026-12-15', int(0, 30));
  const last = addDays(first, 13);
  const randomRange = (): DayRange => {
    const start = addDays(first, int(-5, 16));
    return { first: start, last: addDays(start, int(0, 3)) };
  };
  /** Shifts on marks, mostly ordered and often adjacent; sometimes one overlapping extra. */
  const randomShifts = (): { startMin: number; endMin: number }[] => {
    const shifts: { startMin: number; endMin: number }[] = [];
    let cursor = int(10, 30);
    const count = chance(0.15) ? 0 : int(1, 3);
    for (let i = 0; i < count; i += 1) {
      const start = cursor + (chance(0.4) ? 0 : int(1, 6));
      const end = start + int(1, 12);
      if (end > LAST_MARK_INDEX) break;
      shifts.push({ startMin: start * 30, endMin: end * 30 });
      cursor = end;
    }
    if (chance(0.1)) {
      const start = int(0, 44);
      shifts.push({ startMin: start * 30, endMin: int(start + 1, LAST_MARK_INDEX) * 30 });
    }
    return shifts;
  };

  const openingHours: { weekday: number; openMin: number; closeMin: number }[] = [];
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    if (chance(0.15)) continue;
    // Mostly a usual day (open by 12:00, close from 15:00), sometimes any range.
    const usual = chance(0.8);
    const open = usual ? int(8, 24) : int(0, LAST_MARK_INDEX - 1);
    const close = usual ? int(30, LAST_MARK_INDEX) : int(open + 1, LAST_MARK_INDEX);
    openingHours.push({ weekday, openMin: open * 30, closeMin: close * 30 });
  }
  const barbers = Array.from({ length: int(1, 3) }, (_, i) => ({
    id: `b${i}`,
    active: chance(0.85),
  }));
  const shiftTemplates: ScheduleData['shiftTemplates'][number][] = [];
  const shiftExceptions: ScheduleData['shiftExceptions'][number][] = [];
  const barberTimeOff: ScheduleData['barberTimeOff'][number][] = [];
  for (const { id } of barbers) {
    for (let weekday = 1; weekday <= 7; weekday += 1) {
      for (const s of randomShifts()) shiftTemplates.push({ barberId: id, weekday, ...s });
    }
    const exceptionDays = new Set(
      Array.from({ length: int(0, 3) }, () => addDays(first, int(0, 13))),
    );
    for (const workDate of exceptionDays) {
      const shifts = randomShifts();
      if (shifts.length === 0) shifts.push({ startMin: 540, endMin: 720 }); // D21: at least one
      for (const s of shifts) shiftExceptions.push({ barberId: id, workDate, ...s });
    }
    for (let i = int(0, 2); i > 0; i -= 1) barberTimeOff.push({ barberId: id, ...randomRange() });
  }
  return {
    first,
    last,
    openingHours,
    locationClosures: Array.from({ length: int(0, 2) }, randomRange),
    barbers,
    shiftTemplates,
    shiftExceptions,
    barberTimeOff,
  };
}

const BASE_SEED = 20261201;

/** AVAILABILITY_SEED must be a whole number (a typo would silently run another seed). */
function parseSeed(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new Error(`AVAILABILITY_SEED must be a whole number, got "${raw}"`);
  return Number(raw);
}
const ROUNDS = 500;

describe('T029 naive reference on seeded random data', () => {
  it('AVAILABILITY_SEED that is not a whole number → clear error', () => {
    for (const bad of ['abc', '12.5', '-1', '1e3', ' 7']) {
      expect(() => parseSeed(bad), bad).toThrow(/AVAILABILITY_SEED must be a whole number/);
    }
    expect(parseSeed('20261201')).toBe(20261201);
  });

  it(`R1 RP-1 computeAvailability, possibleStarts and shiftsOfDay equal the naive reference (${ROUNDS} seeds)`, () => {
    const only = process.env.AVAILABILITY_SEED;
    const seeds =
      only !== undefined && only !== ''
        ? [parseSeed(only)]
        : Array.from({ length: ROUNDS }, (_, i) => BASE_SEED + i);
    let checkedDays = 0;
    let nonEmptyDays = 0;
    let checkedStarts = 0;
    let exceptionDays = 0;
    let multiShiftDays = 0;
    for (const seed of seeds) {
      const d = randomData(mulberry32(seed));
      // T030 (B-44): the indexed copy loadScheduleData returns must give the same answers.
      const p = prepareScheduleData(d);
      for (const barberId of [...d.barbers.map((b) => b.id), 'unknown']) {
        for (const date of daysOf(d)) {
          const where = `seed=${seed} barber=${barberId} date=${date} (replay: AVAILABILITY_SEED=${seed})`;
          const free = naiveMinutes(d, barberId, date);
          const availability = computeAvailability(d, barberId, date);
          expect(availability, where).toEqual(naiveIntervals(free));
          expect(computeAvailability(p, barberId, date), `${where} prepared`).toEqual(availability);
          // shiftsOfDay against its own oracle (rows, their order, fromException), on both.
          const oracle = naiveShiftsOfDay(d, barberId, date);
          expect(shiftsOfDay(d, barberId, date), `${where} shiftsOfDay`).toEqual(oracle);
          expect(shiftsOfDay(p, barberId, date), `${where} shiftsOfDay prepared`).toEqual(oracle);
          if (oracle.fromException) exceptionDays += 1;
          else if (oracle.shifts.length > 1) multiShiftDays += 1;
          checkedDays += 1;
          if (availability.length > 0) nonEmptyDays += 1;
          for (const duration of DURATIONS) {
            const starts = possibleStarts(availability, duration);
            expect(starts, `${where} duration=${duration}`).toEqual(naiveStarts(free, duration));
            checkedStarts += starts.length;
          }
        }
      }
    }
    // The generator must produce real work, not only empty days.
    if (seeds.length === ROUNDS) {
      expect(nonEmptyDays).toBeGreaterThan(checkedDays / 5);
      expect(checkedStarts).toBeGreaterThan(10_000);
      expect(exceptionDays).toBeGreaterThan(500);
      expect(multiShiftDays).toBeGreaterThan(1_000);
    }
  });
});

type ShiftsList = ReturnType<typeof shiftsOfDay>['shifts'];

describe('T030 prepareScheduleData (B-44: indexed once)', () => {
  const source = (): ScheduleData => ({
    first: MON,
    last: NEXT_TUE,
    openingHours: hoursMonToSat('08:00-20:00'),
    locationClosures: [{ first: WED, last: WED }],
    barbers: [
      { id: T, active: true },
      { id: T2, active: true },
    ],
    shiftTemplates: [
      ...template(T, 1, '08:00-12:00', '13:00-20:00'),
      ...template(T2, 2, '09:00-11:00'),
    ],
    shiftExceptions: exception(T, TUE, '14:00-18:00'),
    barberTimeOff: [{ barberId: T2, first: NEXT_TUE, last: NEXT_TUE }],
  });

  it('gives the same results as the plain data for every barber and day', () => {
    const d = source();
    const p = prepareScheduleData(d);
    for (const barberId of [T, T2, 'unknown']) {
      for (const date of [MON, TUE, WED, THU, FRI, SUN, NEXT_MON, NEXT_TUE]) {
        expect(computeAvailability(p, barberId, date), `${barberId} ${date}`).toEqual(
          computeAvailability(d, barberId, date),
        );
      }
    }
    expect(show(computeAvailability(p, T, TUE))).toEqual(['14:00-18:00']);
    expect(computeAvailability(p, T, WED)).toEqual([]);
    expect(computeAvailability(p, T2, NEXT_TUE)).toEqual([]);
  });

  it('returns a deep-frozen copy equal to the input; the input stays mutable and unchanged', () => {
    const d = source();
    const before = structuredClone(d);
    const p = prepareScheduleData(d);
    expect(p).toEqual(before);
    expect(p).not.toBe(d);
    expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(p.shiftTemplates)).toBe(true);
    expect(Object.isFrozen(p.shiftTemplates[0])).toBe(true);
    expect(Object.isFrozen(p.barberTimeOff[0])).toBe(true);
    expect(Object.isFrozen(d)).toBe(false);
    expect(d).toEqual(before);
    // The index is kept for the copy only.
    expect(isPreparedScheduleData(p)).toBe(true);
    expect(isPreparedScheduleData(d)).toBe(false);
  });

  it('keeps the RangeError of a day outside the loaded range', () => {
    const p = prepareScheduleData(source());
    expect(() => computeAvailability(p, T, '2026-12-16')).toThrow(RangeError);
  });

  it('shiftsOfDay on prepared data: exception replaces the template; returned lists are copies', () => {
    const p = prepareScheduleData(source());
    const day = shiftsOfDay(p, T, TUE);
    const bounds = (list: ShiftsList) =>
      list.map((x) => ({ startMin: x.startMin, endMin: x.endMin }));
    expect(day.fromException).toBe(true);
    expect(bounds(day.shifts)).toEqual([span('14:00-18:00')]);
    (day.shifts as { startMin: number; endMin: number }[]).length = 0;
    expect(shiftsOfDay(p, T, TUE).shifts).toHaveLength(1);
    const monday = shiftsOfDay(p, T, MON);
    expect(monday.fromException).toBe(false);
    expect(bounds(monday.shifts)).toEqual([span('08:00-12:00'), span('13:00-20:00')]);
  });
});
