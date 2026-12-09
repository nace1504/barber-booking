// T026: concurrency of the exceptions (NFR-007 (1): two saveException on the same date; NFR-007
// (d)), by the concurrency conventions of tasks.md ("Quy ước test đồng thời" 1-8): two sides on
// two clients (`max: 1` each) plus an observer, a barrier at afterResolveBeforeLock, a delay of
// at most 50 ms for the side that reaches the delay hook first, lock-wait evidence, fresh data and
// the invariant queries on every iteration, runs() iterations (5 by default, 50 with --full / CI).
//
// Same conditions as NFR-007 (c2) of T025 (QT-4, backlog B-22): with skipVersionCheck the barber
// row is neither locked nor bumped, so only withLocationLock keeps "replace every shift of that
// date". The evidence is the result (the final list is exactly one of the two, never the mix),
// not the lock wait: without the location lock the second call still waits on the row locks taken
// by the DELETE of the first one. The precondition cases check that the hook leaves no barber
// lock that would serialize the two calls on its own, and that the location lock is still taken.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { saveException } from '../../../src/server/catalog/index';
import type { DbClient } from '../../../src/server/db/client';
import { LOCATION_LOCK_SQL } from '../../../src/server/db/tx';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { checkInvariants } from '../helpers/invariants';
import {
  assertBothPassedBarrier,
  assertSawLockWait,
  createRace,
  openRaceClients,
  runs,
  waitForLockWait,
  type RaceClients,
  type RaceResult,
  type Settled,
} from '../helpers/race';
import { insertLocationFixture, TEST_OWNER } from '../write-ops/cases';

const db = useFreshDb();
let clients: RaceClients;
/** Migrator client: fixtures, lock holders and checks (not one of the race clients). */
let other: DbClient;

beforeAll(async () => {
  clients = await openRaceClients(db());
  other = db().client('migrator', { sessionLockTimeout: true });
});

afterEach(() => {
  testHooks.reset();
});

const N = runs();
const MONDAY = 1;
/**
 * Fixed clock (review T026): every call passes ctx.now = NOW (10:00 on 01/12/2026 in Vietnam) and
 * the invariant queries use TODAY, so DATE (the next Monday) stays "from today on" whatever the
 * real date is.
 */
const NOW = new Date('2026-12-01T03:00:00Z');
const TODAY = '2026-12-01';
const DATE = '2026-12-07';

type ShiftIn = { start: string; end: string };
type Row = [number, number];
const s = (start: string, end: string): ShiftIn => ({ start, end });

const LIST_09_12 = [s('09:00', '12:00')];
const LIST_13_15 = [s('13:00', '15:00')];
const ROWS: Record<string, Row[]> = {
  '09-12': [[540, 720]],
  '13-15': [[780, 900]],
};

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

type Fixture = { locationId: string; barberId: string };

/**
 * Location (versions 1) open Monday 08:00-20:00 only; barber "T" (versions 1) with the Monday
 * template [09:00-12:00] and an exception on DATE [13:00-18:00], so that a save replaces stored
 * rows. Fresh for every iteration (rule 6).
 */
async function fixture(): Promise<Fixture> {
  const { locationId } = await insertLocationFixture(other);
  await other.sql`
    INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
    VALUES (${locationId}, ${MONDAY}, 480, 1200)`;
  const [barber] = await other.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name) VALUES (${locationId}, 'T') RETURNING id`;
  await other.sql`
    INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
    VALUES (${barber!.id}, ${MONDAY}, 540, 720)`;
  await other.sql`
    INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
    VALUES (${barber!.id}, ${DATE}, 780, 1080)`;
  return { locationId, barberId: barber!.id };
}

const save = (
  barberId: string,
  shifts: ShiftIn[],
  db: DbClient,
  callTag: string,
  extra: { expectedVersion?: number; lockTimeoutMs?: number } = {},
) =>
  saveException(
    TEST_OWNER,
    { barberId, date: DATE, shifts, expectedVersion: extra.expectedVersion ?? 1 },
    {
      db,
      callTag,
      now: NOW,
      ...(extra.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: extra.lockTimeoutMs }),
    },
  );

/** Exception shifts of a barber on DATE: [start_min, end_min], ordered. */
async function exceptionOf(barberId: string): Promise<Row[]> {
  const rows = await other.sql<{ start_min: number; end_min: number }[]>`
    SELECT start_min, end_min FROM shift_exception
    WHERE barber_id = ${barberId} AND work_date = ${DATE} ORDER BY start_min`;
  return rows.map((r) => [r.start_min, r.end_min]);
}

async function scheduleVersionOf(barberId: string): Promise<number | undefined> {
  const [row] = await other.sql<{ v: number }[]>`
    SELECT schedule_version AS v FROM barber WHERE id = ${barberId}`;
  return row?.v;
}

/**
 * Holds a row lock on `table`/`id` from the migrator client until release(). FOR NO KEY UPDATE
 * on barber (B-22): it conflicts with the FOR UPDATE of step 6 and with the UPDATE of step 9, not
 * with the FOR KEY SHARE that the foreign-key check of INSERT INTO shift_exception takes.
 */
async function holdRowLock(
  table: 'location' | 'barber',
  id: string,
  mode: 'FOR UPDATE' | 'FOR NO KEY UPDATE',
) {
  const locked = gate();
  const release = gate();
  const done = other.sql.begin(async (tx) => {
    if (mode === 'FOR UPDATE') {
      await tx`SELECT id FROM ${tx(table)} WHERE id = ${id} FOR UPDATE`;
    } else {
      await tx`SELECT id FROM ${tx(table)} WHERE id = ${id} FOR NO KEY UPDATE`;
    }
    locked.open();
    await release.wait;
  });
  // A failing lock statement rejects `done` before `locked` opens: fail instead of hanging.
  await Promise.race([locked.wait, done]);
  return {
    async release() {
      release.open();
      await done;
    },
  };
}

/**
 * Rule 6: the invariant queries after each iteration, restricted to this fixture's location and
 * barber (every test of the file shares one database, backlog B-24).
 */
async function expectCleanInvariants(f: Fixture, where: string): Promise<void> {
  const report = await checkInvariants(other.sql, { today: TODAY });
  expect(
    {
      shiftsOutsideOpeningHours: report.shiftsOutsideOpeningHours.filter(
        (r) => r.location_id === f.locationId,
      ),
      barbersOfDeletedLocation: report.barbersOfDeletedLocation.filter(
        (r) => r.location_id === f.locationId,
      ),
      exceptionsWithoutShift: report.exceptionsWithoutShift.filter(
        (r) => r.barber_id === f.barberId,
      ),
    },
    `${where}: invariants`,
  ).toEqual({
    shiftsOutsideOpeningHours: [],
    barbersOfDeletedLocation: [],
    exceptionsWithoutShift: [],
  });
}

describe('NFR-007: two saveException on the same date, the location lock alone', () => {
  it('precondition: with skipVersionCheck on, saveException takes no barber lock that conflicts with another saveException', async () => {
    const f = await fixture();
    testHooks.enableSkipVersionCheck({ op: 'saveException' });
    const holder = await holdRowLock('barber', f.barberId, 'FOR NO KEY UPDATE');
    try {
      // The INSERT (and its FOR KEY SHARE foreign-key check) runs. With lock_timeout 300 ms any
      // wait on the held row would end in BUSY; the wrong version is ignored and not bumped.
      await expect(
        save(f.barberId, LIST_09_12, clients.a, 'A', { expectedVersion: 999, lockTimeoutMs: 300 }),
      ).resolves.toEqual({ ok: true, newVersion: 999 });
    } finally {
      await holder.release();
    }
    expect(await exceptionOf(f.barberId)).toEqual(ROWS['09-12']);
    expect(await scheduleVersionOf(f.barberId)).toBe(1);
  });

  it('precondition control: with skipVersionCheck off, the same holder blocks saveException on the step-6 row lock', async () => {
    const f = await fixture();
    const holder = await holdRowLock('barber', f.barberId, 'FOR NO KEY UPDATE');
    let call: Promise<Settled<unknown>> | undefined;
    try {
      call = settle(save(f.barberId, LIST_09_12, clients.a, 'A'));
      const waiters = await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.a] });
      expect(waiters[0]!.query).toMatch(/FROM "barber" WHERE id = \$1 FOR UPDATE/);
    } finally {
      await holder.release();
      // Never leave the call running into the next test.
      await call;
    }
    expect(await call).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
  });

  it('precondition: with skipVersionCheck on, saveException still waits on the location lock', async () => {
    const f = await fixture();
    testHooks.enableSkipVersionCheck({ op: 'saveException' });
    const holder = await holdRowLock('location', f.locationId, 'FOR UPDATE');
    let call: Promise<Settled<unknown>> | undefined;
    try {
      call = settle(save(f.barberId, LIST_09_12, clients.a, 'A', { expectedVersion: 999 }));
      const waiters = await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.a] });
      expect(waiters.map((w) => w.query)).toEqual([LOCATION_LOCK_SQL]);
    } finally {
      await holder.release();
      await call;
    }
    expect(await call).toEqual({ ok: true, value: { ok: true, newVersion: 999 } });
    expect(await exceptionOf(f.barberId)).toEqual(ROWS['09-12']);
  });

  it(`NFR-007 50x two saveException same date, non-overlapping lists, skipVersionCheck + delay (${N} runs) → never mixed`, async () => {
    testHooks.enableSkipVersionCheck({ op: 'saveException' });
    const race = createRace(clients, {
      op: 'saveException',
      delay: { hook: 'betweenDeleteAndInsert', ms: 50 },
    });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const where = `run ${i + 1}`;
      const f = await fixture();
      const r = await race.run(
        (tag) => save(f.barberId, LIST_09_12, clients.a, tag),
        (tag) => save(f.barberId, LIST_13_15, clients.b, tag),
      );
      results.push(r);
      // No version check: both calls succeed, the second replaces the first.
      expect(r.a, where).toEqual({ ok: true, value: { ok: true, newVersion: 1 } });
      expect(r.b, where).toEqual({ ok: true, value: { ok: true, newVersion: 1 } });
      const final = await exceptionOf(f.barberId);
      expect(
        [ROWS['09-12'], ROWS['13-15']],
        `${where}: final ${JSON.stringify(final)}`,
      ).toContainEqual(final);
      // The side delayed between DELETE and INSERT held the location lock first, so the other
      // one wrote last.
      expect(r.delayed, where).toBeDefined();
      expect(final, where).toEqual(r.delayed === 'A' ? ROWS['13-15'] : ROWS['09-12']);
      expect(await scheduleVersionOf(f.barberId), where).toBe(1);
      await expectCleanInvariants(f, where);
    }
    expect(results).toHaveLength(N);
    expect(clients.pids.a).not.toBe(clients.pids.b);
    assertBothPassedBarrier(results);
    assertSawLockWait(results);
  });
});
