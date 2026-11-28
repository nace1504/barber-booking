// T013: invariant queries used after concurrency tests. Clean data → empty; each violation is
// inserted with SQL (dropping the guarding constraint when one exists) inside a transaction that
// is rolled back, so the other cases keep clean data.
import type { Sql, TransactionSql } from 'postgres';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DbClient } from '../../../src/server/db/client';
import { useFreshDb } from './db';
import {
  assertInvariants,
  assignmentsToInactiveServiceCreatedAfterDeactivation,
  barbersOfDeletedLocation,
  checkInvariants,
  exceptionsWithoutShift,
  shiftsOutsideOpeningHours,
} from './invariants';

const db = useFreshDb();
let migrator: DbClient;

const TODAY = '2026-12-01'; // Tuesday
const NEXT_MONDAY = '2026-12-07';
const PAST_MONDAY = '2026-11-23';

/** Fixture ids of the clean data set. */
let L: string;
let B: string;
let S_INACTIVE: string;

class Rollback extends Error {}

/** Runs `fn` in a transaction that is always rolled back. */
async function inRolledBackTx(fn: (tx: TransactionSql) => Promise<void>): Promise<void> {
  await migrator.sql
    .begin(async (tx) => {
      await fn(tx);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

const asSql = (tx: TransactionSql) => tx as unknown as Sql;
const idOf = (rows: readonly { id: string }[]) => rows[0]!.id;

beforeAll(async () => {
  migrator = db().client('migrator');
  const sql = migrator.sql;
  L = idOf(
    await sql<{ id: string }[]>`
    INSERT INTO location (name, address, phone) VALUES ('Cơ sở 1', 'A', '0281234567') RETURNING id`,
  );
  // Monday 08:00-20:00 only.
  await sql`INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
            VALUES (${L}, 1, 480, 1200)`;
  B = idOf(
    await sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name) VALUES (${L}, 'Minh') RETURNING id`,
  );
  // Shifts exactly at the opening-hour bounds and inside them.
  await sql`INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
            VALUES (${B}, 1, 480, 720), (${B}, 1, 780, 1200)`;
  await sql`INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
            VALUES (${B}, ${NEXT_MONDAY}, 540, 600)`;
  // Past exception outside today's hours: not re-checked (plan flow 3).
  await sql`INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
            VALUES (${B}, ${PAST_MONDAY}, 420, 480)`;
  // Assignment created before the service was deactivated.
  S_INACTIVE = idOf(
    await sql<{ id: string }[]>`
    INSERT INTO service (name, duration_min, price_vnd) VALUES ('Cạo mặt', 30, 50000) RETURNING id`,
  );
  await sql`INSERT INTO barber_service (barber_id, service_id, created_at)
            VALUES (${B}, ${S_INACTIVE}, now() - interval '1 hour')`;
  await sql`UPDATE service SET active = false WHERE id = ${S_INACTIVE}`;
});

describe('invariant queries', () => {
  it('clean data → every invariant query is empty, assertInvariants passes', async () => {
    expect(await checkInvariants(migrator.sql, { today: TODAY })).toEqual({
      shiftsOutsideOpeningHours: [],
      barbersOfDeletedLocation: [],
      assignmentsToInactiveServiceCreatedAfterDeactivation: [],
      exceptionsWithoutShift: [],
    });
    await expect(assertInvariants(migrator.sql, { today: TODAY })).resolves.toBeUndefined();
  });

  it('D5/D19 shift outside opening hours (closed weekday, after close, before open) is reported', async () => {
    await inRolledBackTx(async (tx) => {
      const [tuesday] = await tx<{ id: string }[]>`
        INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
        VALUES (${B}, 2, 540, 600) RETURNING id`;
      // Monday after closing (20:00-21:00).
      const [late] = await tx<{ id: string }[]>`
        INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
        VALUES (${B}, 1, 1200, 1260) RETURNING id`;
      const [early] = await tx<{ id: string }[]>`
        INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
        VALUES (${B}, ${NEXT_MONDAY}, 420, 480) RETURNING id`;
      const rows = await shiftsOutsideOpeningHours(asSql(tx), { today: TODAY });
      expect(rows.map((r) => [r.source, r.shift_id]).sort()).toEqual(
        [
          ['exception', early!.id],
          ['template', late!.id],
          ['template', tuesday!.id],
        ].sort(),
      );
      const exception = rows.find((r) => r.shift_id === early!.id)!;
      expect(exception).toMatchObject({
        barber_id: B,
        location_id: L,
        weekday: 1,
        work_date: NEXT_MONDAY,
        start_min: 420,
        end_min: 480,
      });
      // The past exception (2026-11-23, 07:00-08:00) counts once "today" is that day.
      const fromPast = await shiftsOutsideOpeningHours(asSql(tx), { today: PAST_MONDAY });
      expect(fromPast.filter((r) => r.work_date === PAST_MONDAY)).toHaveLength(1);
      await expect(assertInvariants(asSql(tx), { today: TODAY })).rejects.toThrow(
        /invariants violated: shiftsOutsideOpeningHours/,
      );
    });
  });

  it('FR-007 barber of a deleted location is reported (FK dropped in the test transaction)', async () => {
    await inRolledBackTx(async (tx) => {
      await tx`ALTER TABLE barber DROP CONSTRAINT barber_location_id_fkey`;
      await tx`DELETE FROM location WHERE id = ${L}`;
      expect(await barbersOfDeletedLocation(asSql(tx))).toEqual([{ barber_id: B, location_id: L }]);
    });
    // Rolled back: the constraint and the location are back.
    expect(await barbersOfDeletedLocation(migrator.sql)).toEqual([]);
  });

  it('FR-005 assignment to an inactive service created after its deactivation is reported', async () => {
    await inRolledBackTx(async (tx) => {
      const b2 = idOf(
        await tx<{ id: string }[]>`
        INSERT INTO barber (location_id, display_name) VALUES (${L}, 'Hùng') RETURNING id`,
      );
      const active = idOf(
        await tx<{ id: string }[]>`
        INSERT INTO service (name, duration_min, price_vnd) VALUES ('Gội', 30, 40000)
        RETURNING id`,
      );
      await tx`
        INSERT INTO barber_service (barber_id, service_id, created_at)
        SELECT ${b2}, id, updated_at + interval '1 second' FROM service
        WHERE id IN (${S_INACTIVE}, ${active})`;
      expect(await assignmentsToInactiveServiceCreatedAfterDeactivation(asSql(tx))).toEqual([
        { barber_id: b2, service_id: S_INACTIVE },
      ]);
    });
  });

  it('D21 exception day without a real shift is reported (CHECK dropped in the test transaction)', async () => {
    await inRolledBackTx(async (tx) => {
      await tx`ALTER TABLE shift_exception DROP CONSTRAINT shift_exception_time_check`;
      await tx`
        INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
        VALUES (${B}, '2026-12-14', 600, 600),
               (${B}, '2026-12-21', 600, 600), (${B}, '2026-12-21', 660, 720)`;
      expect(await exceptionsWithoutShift(asSql(tx))).toEqual([
        { barber_id: B, work_date: '2026-12-14' },
      ]);
    });
  });
});
