// T025: concurrency of the weekly template (saveTemplateDay) and of opening hours ↔ shifts
// (NFR-007 (1) (b), (c1), (c2), (d); VC-5 (c); VC-8 (3); VC-9; QĐ-G2-1; RP-2; TM-07), by the
// concurrency conventions of tasks.md ("Quy ước test đồng thời" 1-8): two sides on two clients
// (`max: 1` each) plus an observer, a barrier at afterResolveBeforeLock, a delay of at most 50 ms
// for the side that reaches the delay hook first, lock-wait evidence, the exact error of the
// loser, fresh data and the invariant queries on every iteration, runs() iterations (5 by
// default, 50 with --full / CI).
//
// (c2) proves the location lock (QT-4, backlog B-22): with skipVersionCheck the barber row is
// neither locked nor bumped, so only withLocationLock keeps the "replace the whole weekday"
// semantics. Its evidence is the result (the final set is exactly one of the two lists, never the
// mix), not the lock wait: without the location lock the second call still waits on the
// shift_template row lock taken by the DELETE of the first one.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { saveTemplateDay, setOpeningHours } from '../../../src/server/catalog/index';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { LOCATION_LOCK_SQL } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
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
  vi.unstubAllEnvs();
});

const N = runs();
const MONDAY = 1;
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';
/** VC-9 (ii) / D19: the exact words of spec FR-008 (6) inside the message. */
const D19_ITEM = 'T, Thứ Hai, 08:00-12:00';
const D19_MESSAGE =
  'Không thể đổi giờ mở cửa Thứ Hai thành 09:00-20:00 vì các ca sau đây nằm ngoài giờ mới: ' +
  'T, Thứ Hai, 08:00-12:00 (mẫu tuần). Hãy sửa hoặc xóa các ca này trước rồi lưu lại';
/** VC-9 (i) / D5: saving [08:00-12:00] once Monday is 09:00-20:00. */
const D5_MESSAGE =
  'Ca 08:00-12:00 nằm ngoài giờ mở cửa Thứ Hai của cơ sở (09:00-20:00). ' +
  'Hãy chọn ca nằm trong giờ mở cửa';

type ShiftIn = { start: string; end: string };
type Row = [number, number];
const s = (start: string, end: string): ShiftIn => ({ start, end });

const LIST_09_12 = [s('09:00', '12:00')];
const LIST_11_14 = [s('11:00', '14:00')];
const LIST_13_15 = [s('13:00', '15:00')];
const ROWS: Record<string, Row[]> = {
  '09-12': [[540, 720]],
  '11-14': [[660, 840]],
  '13-15': [[780, 900]],
  '08-12': [[480, 720]],
  '13-18': [[780, 1080]],
};

/** The loser's error: an AppError with this code and message, never a raw DB error or a 500. */
function expectAppError(side: Settled<unknown>, code: string, message: string, where: string) {
  if (side.ok) throw new Error(`${where}: expected ${code}, got success`);
  if (!(side.error instanceof AppError)) {
    throw new Error(`${where}: expected AppError ${code}, got a non-AppError`, {
      cause: side.error,
    });
  }
  expect({ code: side.error.code, message: side.error.message }, where).toEqual({ code, message });
}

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
 * VC-9 fixture (plan): location B (versions 1) open Monday 08:00-20:00 only; barber "T"
 * (versions 1) with the Monday template [13:00-18:00]. Fresh for every iteration (rule 6).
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
    VALUES (${barber!.id}, ${MONDAY}, 780, 1080)`;
  return { locationId, barberId: barber!.id };
}

const save = (
  barberId: string,
  shifts: ShiftIn[],
  db: DbClient,
  callTag: string,
  extra: { expectedVersion?: number; lockTimeoutMs?: number } = {},
) =>
  saveTemplateDay(
    TEST_OWNER,
    { barberId, weekday: MONDAY, shifts, expectedVersion: extra.expectedVersion ?? 1 },
    {
      db,
      callTag,
      ...(extra.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: extra.lockTimeoutMs }),
    },
  );

const setMonday = (
  locationId: string,
  open: string,
  close: string,
  db: DbClient,
  callTag: string,
) =>
  setOpeningHours(
    TEST_OWNER,
    { locationId, weekday: MONDAY, closed: false, open, close, expectedVersion: 1 },
    { db, callTag },
  );

/** Monday template shifts of a barber: [start_min, end_min], ordered. */
async function mondayOf(barberId: string): Promise<Row[]> {
  const rows = await other.sql<{ start_min: number; end_min: number }[]>`
    SELECT start_min, end_min FROM shift_template
    WHERE barber_id = ${barberId} AND weekday = ${MONDAY} ORDER BY start_min`;
  return rows.map((r) => [r.start_min, r.end_min]);
}

async function mondayHoursOf(locationId: string): Promise<Row | undefined> {
  const [row] = await other.sql<{ open_min: number; close_min: number }[]>`
    SELECT open_min, close_min FROM opening_hours
    WHERE location_id = ${locationId} AND weekday = ${MONDAY}`;
  return row ? [row.open_min, row.close_min] : undefined;
}

async function versionsOf(locationId: string, barberId: string) {
  const [row] = await other.sql<{ location: number; barber: number }[]>`
    SELECT (SELECT schedule_version FROM location WHERE id = ${locationId}) AS location,
           (SELECT schedule_version FROM barber WHERE id = ${barberId}) AS barber`;
  return row!;
}

/**
 * Holds a row lock on `table`/`id` from the migrator client until release(). FOR NO KEY UPDATE
 * on barber (B-22): it conflicts with the FOR UPDATE of step 6 and with the UPDATE of step 9, not
 * with the FOR KEY SHARE that the foreign-key check of INSERT INTO shift_template takes.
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
 * Deterministic order: `first` (client A) is paused at betweenCheckAndWrite (hook filtered by its
 * op), `second` (client B) is started and observed waiting on the location lock statement
 * (waitForLockWait, never inferred from elapsed time); then `first` is released.
 */
async function inOrder<A, B>(
  firstOp: string,
  first: () => Promise<A>,
  second: () => Promise<B>,
): Promise<{ first: Settled<A>; second: Settled<B> }> {
  const paused = gate();
  const release = gate();
  testHooks.register(
    'betweenCheckAndWrite',
    async () => {
      paused.open();
      await release.wait;
    },
    { op: firstOp },
  );
  const a = settle(first());
  let b: Promise<Settled<B>> | undefined;
  try {
    const early = await Promise.race([
      paused.wait.then(() => undefined),
      a.then((settled) => ({ settled })),
    ]);
    if (early) {
      const { settled } = early;
      throw new Error(
        `first side settled before the hook: ${
          settled.ok ? `ok ${JSON.stringify(settled.value)}` : `error ${String(settled.error)}`
        }`,
        settled.ok ? undefined : { cause: settled.error },
      );
    }
    b = settle(second());
    const waiters = await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.b] });
    expect(waiters.map((w) => w.query)).toEqual([LOCATION_LOCK_SQL]);
    release.open();
    return { first: await a, second: await b };
  } finally {
    // Never leave a call running into the next test.
    release.open();
    await a;
    if (b) await b;
  }
}

/**
 * Rule 6: the invariant queries after each iteration, restricted to this fixture's location and
 * barber. Every test of the file shares one database, so a violation left by another (failing)
 * test must not turn this one red for the wrong reason.
 */
async function expectCleanInvariants(f: Fixture, where: string): Promise<void> {
  const report = await checkInvariants(other.sql);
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

function checkEvidence(results: readonly RaceResult<unknown, unknown>[]): void {
  expect(results).toHaveLength(N);
  expect(clients.pids.a).not.toBe(clients.pids.b);
  assertBothPassedBarrier(results);
  assertSawLockWait(results);
}

describe('NFR-007 (b) opening hours ↔ shift, deterministic', () => {
  it('NFR-007 (b) concrete: T1 holds lock in setOpeningHours (hook betweenCheckAndWrite), T2 saveTemplateDay observed waiting on lock (waitForLockWait), T1 commits, T2 sees new hours and is rejected (D5)', async () => {
    const f = await fixture();
    // [09:00-12:00] is inside the hours T2 could read before T1 commits (08:00-20:00), outside
    // the new ones (10:00-18:00): only the lock makes T2 read the new hours.
    const r = await inOrder(
      'setOpeningHours',
      () => setMonday(f.locationId, '10:00', '18:00', clients.a, 'A'),
      () => save(f.barberId, LIST_09_12, clients.b, 'B'),
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
    const message =
      'Ca 09:00-12:00 nằm ngoài giờ mở cửa Thứ Hai của cơ sở (10:00-18:00). ' +
      'Hãy chọn ca nằm trong giờ mở cửa';
    expect(message).toContain('10:00-18:00');
    expectAppError(r.second, 'RULE_VIOLATION', message, 'T2');
    expect(await mondayHoursOf(f.locationId)).toEqual([600, 1080]);
    expect(await mondayOf(f.barberId)).toEqual(ROWS['13-18']);
    expect(await versionsOf(f.locationId, f.barberId)).toEqual({ location: 2, barber: 1 });
    await expectCleanInvariants(f, 'after');
  });
});

describe('NFR-007 (c1) / VC-5 (c): two saveTemplateDay, same version', () => {
  it(`NFR-007 (1)(c1) 50x Promise.all saveTemplateDay [09:00-12:00] vs [11:00-14:00] same version (${N} runs) → never both saved; loser 409 VERSION_CONFLICT or RULE_VIOLATION`, async () => {
    const race = createRace(clients, {
      op: 'saveTemplateDay',
      delay: { hook: 'betweenCheckAndWrite', ms: 50 },
    });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const where = `run ${i + 1}`;
      const f = await fixture();
      const r = await race.run(
        (tag) => save(f.barberId, LIST_09_12, clients.a, tag),
        (tag) => save(f.barberId, LIST_11_14, clients.b, tag),
      );
      results.push(r);
      expect([r.a.ok, r.b.ok].filter(Boolean), where).toHaveLength(1);
      const winner = r.a.ok ? r.a : r.b;
      const loser = r.a.ok ? r.b : r.a;
      expect(winner, where).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
      const code = !loser.ok && loser.error instanceof AppError ? loser.error.code : undefined;
      expectAppError(
        loser,
        code === 'RULE_VIOLATION' ? 'RULE_VIOLATION' : 'VERSION_CONFLICT',
        code === 'RULE_VIOLATION' ? DB_MESSAGES.shiftOverlap : VERSION_CONFLICT_MESSAGE,
        where,
      );
      // The final set is exactly the winner's list.
      expect(await mondayOf(f.barberId), where).toEqual(r.a.ok ? ROWS['09-12'] : ROWS['11-14']);
      expect(await versionsOf(f.locationId, f.barberId), where).toEqual({
        location: 1,
        barber: 2,
      });
      await expectCleanInvariants(f, where);
    }
    checkEvidence(results);
  });

  it(`VC-5 (c) 50x same version, non-overlapping lists, version check on (${N} runs) → one ok, one 409, version +1, no mix`, async () => {
    const race = createRace(clients, {
      op: 'saveTemplateDay',
      delay: { hook: 'betweenCheckAndWrite', ms: 50 },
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
      expect([r.a.ok, r.b.ok].filter(Boolean), where).toHaveLength(1);
      const winner = r.a.ok ? r.a : r.b;
      expect(winner, where).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
      expectAppError(r.a.ok ? r.b : r.a, 'VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE, where);
      expect(await mondayOf(f.barberId), where).toEqual(r.a.ok ? ROWS['09-12'] : ROWS['13-15']);
      expect(await versionsOf(f.locationId, f.barberId), where).toEqual({
        location: 1,
        barber: 2,
      });
      await expectCleanInvariants(f, where);
    }
    checkEvidence(results);
  });
});

describe('NFR-007 (c2): the location lock alone keeps "replace the whole weekday"', () => {
  it('(c2) precondition: with skipVersionCheck on, saveTemplateDay takes no barber lock that conflicts with another saveTemplateDay', async () => {
    const f = await fixture();
    testHooks.enableSkipVersionCheck({ op: 'saveTemplateDay' });
    const holder = await holdRowLock('barber', f.barberId, 'FOR NO KEY UPDATE');
    try {
      // A non-empty list, so the INSERT (and its FOR KEY SHARE foreign-key check) runs. With
      // lock_timeout 300 ms any wait on the held row would end in BUSY; the wrong version is
      // ignored and not bumped.
      await expect(
        save(f.barberId, LIST_09_12, clients.a, 'A', { expectedVersion: 999, lockTimeoutMs: 300 }),
      ).resolves.toEqual({ ok: true, newVersion: 999 });
    } finally {
      await holder.release();
    }
    expect(await mondayOf(f.barberId)).toEqual(ROWS['09-12']);
    expect(await versionsOf(f.locationId, f.barberId)).toEqual({ location: 1, barber: 1 });
  });

  it('(c2) precondition control: with skipVersionCheck off, the same holder blocks saveTemplateDay on the step-6 row lock', async () => {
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

  it('(c2) precondition: with skipVersionCheck on, saveTemplateDay still waits on the location lock', async () => {
    const f = await fixture();
    testHooks.enableSkipVersionCheck({ op: 'saveTemplateDay' });
    const holder = await holdRowLock('location', f.locationId, 'FOR UPDATE');
    let call: Promise<Settled<unknown>> | undefined;
    try {
      call = settle(save(f.barberId, LIST_09_12, clients.a, 'A', { expectedVersion: 999 }));
      const waiters = await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.a] });
      expect(waiters.map((w) => w.query)).toEqual([LOCATION_LOCK_SQL]);
    } finally {
      await holder.release();
      // Never leave the call running into the next test.
      await call;
    }
    expect(await call).toEqual({ ok: true, value: { ok: true, newVersion: 999 } });
    expect(await mondayOf(f.barberId)).toEqual(ROWS['09-12']);
  });

  it('TH-1 skipVersionCheck has no effect without TEST_HOOKS=1 (version still compared and bumped)', async () => {
    const f = await fixture();
    testHooks.enableSkipVersionCheck({ op: 'saveTemplateDay' });
    vi.stubEnv('TEST_HOOKS', '0');
    const stale = await settle(
      save(f.barberId, LIST_09_12, clients.a, 'A', { expectedVersion: 999 }),
    );
    expectAppError(stale, 'VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE, 'expectedVersion 999');
    expect(await mondayOf(f.barberId)).toEqual(ROWS['13-18']);
    await expect(save(f.barberId, LIST_09_12, clients.a, 'A')).resolves.toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await versionsOf(f.locationId, f.barberId)).toEqual({ location: 1, barber: 2 });
  });

  it(`NFR-007 (c2) 50x with skipVersionCheck + delay betweenDeleteAndInsert, [09:00-12:00] vs [13:00-15:00] (${N} runs) → final set equals exactly one list, never the mix`, async () => {
    testHooks.enableSkipVersionCheck({ op: 'saveTemplateDay' });
    const race = createRace(clients, {
      op: 'saveTemplateDay',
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
      const final = await mondayOf(f.barberId);
      expect(
        [ROWS['09-12'], ROWS['13-15']],
        `${where}: final ${JSON.stringify(final)}`,
      ).toContainEqual(final);
      // The side delayed between DELETE and INSERT held the location lock first, so the other
      // one wrote last.
      expect(r.delayed, where).toBeDefined();
      expect(final, where).toEqual(r.delayed === 'A' ? ROWS['13-15'] : ROWS['09-12']);
      expect(await versionsOf(f.locationId, f.barberId), where).toEqual({
        location: 1,
        barber: 1,
      });
      await expectCleanInvariants(f, where);
    }
    checkEvidence(results);
  });
});

describe('VC-8 (3) rule checked after the version', () => {
  it('VC-8 (3) correct version but shift outside opening hours → 409 RULE_VIOLATION, version unchanged', async () => {
    const f = await fixture();
    const r = await settle(save(f.barberId, [s('07:00', '12:00')], clients.a, 'A'));
    expectAppError(
      r,
      'RULE_VIOLATION',
      'Ca 07:00-12:00 nằm ngoài giờ mở cửa Thứ Hai của cơ sở (08:00-20:00). ' +
        'Hãy chọn ca nằm trong giờ mở cửa',
      'save',
    );
    expect(await mondayOf(f.barberId)).toEqual(ROWS['13-18']);
    expect(await versionsOf(f.locationId, f.barberId)).toEqual({ location: 1, barber: 1 });
  });
});

describe('VC-9 opening hours ↔ weekly template under the location lock', () => {
  it('VC-9 deterministic (i): setOpeningHours(Mon 09:00-20:00) paused at betweenCheckAndWrite, saveTemplateDay(T, Mon, [08:00-12:00]) observed waiting; release → hours ok, save 409 RULE_VIOLATION D5 naming "09:00-20:00"', async () => {
    const f = await fixture();
    const r = await inOrder(
      'setOpeningHours',
      () => setMonday(f.locationId, '09:00', '20:00', clients.a, 'A'),
      () => save(f.barberId, [s('08:00', '12:00')], clients.b, 'B'),
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
    expect(D5_MESSAGE).toContain('09:00-20:00');
    expectAppError(r.second, 'RULE_VIOLATION', D5_MESSAGE, 'saveTemplateDay');
    expect(await mondayHoursOf(f.locationId)).toEqual([540, 1200]);
    expect(await mondayOf(f.barberId)).toEqual(ROWS['13-18']);
    expect(await versionsOf(f.locationId, f.barberId)).toEqual({ location: 2, barber: 1 });
    await expectCleanInvariants(f, 'after');
  });

  it('VC-9 deterministic (ii): saveTemplateDay(T, Mon, [08:00-12:00]) paused at betweenCheckAndWrite, setOpeningHours(Mon 09:00-20:00) observed waiting; release → save ok, hours 409 RULE_VIOLATION D19 listing "T, Thứ Hai, 08:00-12:00"', async () => {
    const f = await fixture();
    const r = await inOrder(
      'saveTemplateDay',
      () => save(f.barberId, [s('08:00', '12:00')], clients.a, 'A'),
      () => setMonday(f.locationId, '09:00', '20:00', clients.b, 'B'),
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
    expect(D19_MESSAGE).toContain(D19_ITEM);
    expectAppError(r.second, 'RULE_VIOLATION', D19_MESSAGE, 'setOpeningHours');
    expect(await mondayHoursOf(f.locationId)).toEqual([480, 1200]);
    expect(await mondayOf(f.barberId)).toEqual(ROWS['08-12']);
    expect(await versionsOf(f.locationId, f.barberId)).toEqual({ location: 1, barber: 2 });
    await expectCleanInvariants(f, 'after');
  });

  it(`VC-9 50x setOpeningHours(Mon 09:00-20:00) vs saveTemplateDay(T, Mon, [08:00-12:00]) with correct versions (${N} runs) → exactly one ok; loser gets RULE_VIOLATION of the right kind (D5 or D19 listing "T, Thứ Hai, 08:00-12:00"); invariant clean after each run`, async () => {
    // No op filter: the two sides are different functions; the barrier and the delay apply to
    // both (by callTag).
    const race = createRace(clients, { delay: { hook: 'betweenCheckAndWrite', ms: 50 } });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const where = `run ${i + 1}`;
      const f = await fixture();
      const r = await race.run(
        (tag) => setMonday(f.locationId, '09:00', '20:00', clients.a, tag),
        (tag) => save(f.barberId, [s('08:00', '12:00')], clients.b, tag),
      );
      results.push(r);
      expect([r.a.ok, r.b.ok].filter(Boolean), where).toHaveLength(1);
      if (r.a.ok) {
        // Opening hours won: the shift is refused by D5.
        expect(r.a, where).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
        expectAppError(r.b, 'RULE_VIOLATION', D5_MESSAGE, where);
        expect(await mondayHoursOf(f.locationId), where).toEqual([540, 1200]);
        expect(await mondayOf(f.barberId), where).toEqual(ROWS['13-18']);
        expect(await versionsOf(f.locationId, f.barberId), where).toEqual({
          location: 2,
          barber: 1,
        });
      } else {
        // The shift won: the narrowing is refused by D19.
        expect(r.b, where).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
        expectAppError(r.a, 'RULE_VIOLATION', D19_MESSAGE, where);
        expect(await mondayHoursOf(f.locationId), where).toEqual([480, 1200]);
        expect(await mondayOf(f.barberId), where).toEqual(ROWS['08-12']);
        expect(await versionsOf(f.locationId, f.barberId), where).toEqual({
          location: 1,
          barber: 2,
        });
      }
      await expectCleanInvariants(f, where);
    }
    checkEvidence(results);
  });
});
