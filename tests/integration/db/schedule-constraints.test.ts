// T006: constraints of migration 0002_schedule, exercised with plain SQL (no service layer).
import { randomBytes } from 'node:crypto';
import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { freshDb, useFreshDb } from '../helpers/db';
import { expectDownUpRoundTrip, expectPgError } from '../helpers/schema';

const db = useFreshDb();
// One migrator client for the whole file (owner role; app_runtime grants come with 0003).
let shared: Sql | undefined;
const sql = (): Sql => (shared ??= db().client('migrator', { sessionLockTimeout: true }).sql);

const H = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};

async function newLocation(s: Sql): Promise<string> {
  const [row] = await s`
    INSERT INTO location (name, address, phone)
    VALUES (${`Cơ sở ${randomBytes(4).toString('hex')}`}, '1 Lê Lợi', '0281234567')
    RETURNING id`;
  return String(row!.id);
}

async function newBarber(s: Sql, locationId?: string): Promise<{ id: string; locationId: string }> {
  const loc = locationId ?? (await newLocation(s));
  const [row] = await s`
    INSERT INTO barber (location_id, display_name)
    VALUES (${loc}, ${`Thợ ${randomBytes(4).toString('hex')}`}) RETURNING id`;
  return { id: String(row!.id), locationId: loc };
}

function addTemplate(s: Sql, barberId: string, weekday: number, from: string, to: string) {
  return s`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${barberId}, ${weekday}, ${H(from)}, ${H(to)})`;
}

function addException(s: Sql, barberId: string, day: string, from: string, to: string) {
  return s`
    INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
    VALUES (${barberId}, ${day}, ${H(from)}, ${H(to)})`;
}

function addOpening(s: Sql, locationId: string, weekday: number, open: number, close: number) {
  return s`
    INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
    VALUES (${locationId}, ${weekday}, ${open}, ${close})`;
}

async function count(s: Sql, table: string, column: string, id: string): Promise<number> {
  const [row] = await s.unsafe(`SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`, [
    id,
  ]);
  return Number(row!.n);
}

describe('0002_schedule constraints', () => {
  it('NFR-007 (a) two overlapping shift_template INSERTs: second fails 23P01; same for shift_exception', async () => {
    const s = sql();
    const { id } = await newBarber(s);
    await addTemplate(s, id, 1, '09:00', '12:00');
    await expectPgError(
      addTemplate(s, id, 1, '11:00', '14:00'),
      '23P01',
      'shift_template_no_overlap',
    );
    // Same hours on another weekday or for another barber are fine.
    await addTemplate(s, id, 2, '11:00', '14:00');
    const other = await newBarber(s);
    await addTemplate(s, other.id, 1, '11:00', '14:00');

    await addException(s, id, '2026-12-08', '09:00', '12:00');
    await expectPgError(
      addException(s, id, '2026-12-08', '11:00', '14:00'),
      '23P01',
      'shift_exception_no_overlap',
    );
    await addException(s, id, '2026-12-09', '11:00', '14:00');
  });

  it('FR-010 (3) adjacent shifts 09:00-12:00 and 12:00-15:00 are allowed', async () => {
    const s = sql();
    const { id } = await newBarber(s);
    await addTemplate(s, id, 3, '09:00', '12:00');
    await addTemplate(s, id, 3, '12:00', '15:00');
    await addException(s, id, '2026-12-10', '09:00', '12:00');
    await addException(s, id, '2026-12-10', '12:00', '15:00');
    expect(await count(s, 'shift_template', 'barber_id', id)).toBe(2);
    expect(await count(s, 'shift_exception', 'barber_id', id)).toBe(2);
  });

  it('FR-010 (1) CHECK rejects 17:00-09:00 and 09:15-12:00', async () => {
    const s = sql();
    const { id } = await newBarber(s);
    for (const [from, to] of [
      ['17:00', '09:00'],
      ['09:15', '12:00'],
      ['09:00', '12:45'],
      ['10:00', '10:00'],
    ] as const) {
      await expectPgError(addTemplate(s, id, 1, from, to), '23514', 'shift_template_time_check');
      await expectPgError(
        addException(s, id, '2026-12-08', from, to),
        '23514',
        'shift_exception_time_check',
      );
    }
    // Past 23:30 or a negative start is outside the day.
    await expectPgError(
      addTemplate(s, id, 1, '23:00', '24:00'),
      '23514',
      'shift_template_time_check',
    );
    await expectPgError(
      s`INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
        VALUES (${id}, 1, -30, 60)`,
      '23514',
      'shift_template_time_check',
    );
    for (const weekday of [0, 8]) {
      await expectPgError(
        addTemplate(s, id, weekday, '09:00', '12:00'),
        '23514',
        'shift_template_weekday_check',
      );
    }
  });

  it('FR-008 (2)(3) CHECK open<close, %30, close<=1410', async () => {
    const s = sql();
    const loc = await newLocation(s);
    const bad: [number, number][] = [
      [H('20:00'), H('08:00')],
      [H('08:00'), H('08:00')],
      [H('08:15'), H('20:00')],
      [H('08:00'), H('20:10')],
      [H('08:00'), 1440],
      [-30, H('08:00')],
    ];
    for (const [open, close] of bad) {
      await expectPgError(addOpening(s, loc, 1, open, close), '23514', 'opening_hours_time_check');
    }
    for (const weekday of [0, 8]) {
      await expectPgError(
        addOpening(s, loc, weekday, H('08:00'), H('20:00')),
        '23514',
        'opening_hours_weekday_check',
      );
    }
    // Boundaries: 00:00-23:30 is the widest valid day.
    await addOpening(s, loc, 1, 0, 1410);
  });

  it('FR-008 (4) second opening_hours row for same weekday violates PK', async () => {
    const s = sql();
    const loc = await newLocation(s);
    await addOpening(s, loc, 2, H('08:00'), H('12:00'));
    await expectPgError(
      addOpening(s, loc, 2, H('13:00'), H('20:00')),
      '23505',
      'opening_hours_pkey',
    );
    await addOpening(s, loc, 3, H('13:00'), H('20:00'));
  });

  it('FR-011 location_closure/barber_time_off reject overlapping ranges 23P01; reject empty/infinite daterange', async () => {
    const s = sql();
    const { id: barberId, locationId } = await newBarber(s);
    const closure = (days: string) =>
      s`INSERT INTO location_closure (location_id, days, reason)
        VALUES (${locationId}, ${days}::daterange, 'sửa điện')`;
    const timeOff = (days: string) =>
      s`INSERT INTO barber_time_off (barber_id, days) VALUES (${barberId}, ${days}::daterange)`;

    // Closed ranges on both ends, as the service layer writes them (D7).
    await closure('[2026-12-07,2026-12-09]');
    await expectPgError(closure('[2026-12-09,2026-12-10]'), '23P01', 'location_closure_no_overlap');
    await closure('[2026-12-10,2026-12-10]'); // the next day is adjacent, not overlapping
    await timeOff('[2026-12-08,2026-12-09]');
    await expectPgError(timeOff('[2026-12-07,2026-12-08]'), '23P01', 'barber_time_off_no_overlap');
    await timeOff('[2026-12-10,2026-12-11]');

    for (const days of ['empty', '[2026-12-20,)', '(,2026-12-20]', '(,)']) {
      await expectPgError(closure(days), '23514', 'location_closure_days_check');
      await expectPgError(timeOff(days), '23514', 'barber_time_off_days_check');
    }
    // Another location and another barber are independent.
    const other = await newBarber(s);
    await s`INSERT INTO location_closure (location_id, days)
            VALUES (${other.locationId}, '[2026-12-07,2026-12-09]')`;
    await s`INSERT INTO barber_time_off (barber_id, days)
            VALUES (${other.id}, '[2026-12-08,2026-12-09]')`;
  });

  it('FR-007 (1) deleting location cascades opening_hours and location_closure', async () => {
    const s = sql();
    const loc = await newLocation(s);
    await addOpening(s, loc, 1, H('08:00'), H('20:00'));
    await s`INSERT INTO location_closure (location_id, days)
            VALUES (${loc}, '[2026-12-24,2026-12-26]')`;
    await s`DELETE FROM location WHERE id = ${loc}`;
    expect(await count(s, 'opening_hours', 'location_id', loc)).toBe(0);
    expect(await count(s, 'location_closure', 'location_id', loc)).toBe(0);
  });

  it('FR-007 (4) deleting barber cascades shifts, exceptions, time off', async () => {
    const s = sql();
    const { id, locationId } = await newBarber(s);
    const keep = await newBarber(s, locationId);
    for (const b of [id, keep.id]) {
      await addTemplate(s, b, 1, '09:00', '12:00');
      await addException(s, b, '2026-12-08', '09:00', '12:00');
      await s`INSERT INTO barber_time_off (barber_id, days) VALUES (${b}, '[2026-12-20,2026-12-21]')`;
    }
    await s`DELETE FROM barber WHERE id = ${id}`;
    for (const table of ['shift_template', 'shift_exception', 'barber_time_off']) {
      expect(await count(s, table, 'barber_id', id)).toBe(0);
      expect(await count(s, table, 'barber_id', keep.id)).toBe(1);
    }
  });

  it('T006 migration 0002 applies up then down then up cleanly', async () => {
    const scratch = await freshDb();
    try {
      await expectDownUpRoundTrip(
        scratch.client('migrator', { sessionLockTimeout: true }).sql,
        '0002',
        {
          relations: [
            'opening_hours',
            'shift_template',
            'shift_exception',
            'location_closure',
            'barber_time_off',
          ],
        },
      );
    } finally {
      await scratch.drop();
    }
  });
});
