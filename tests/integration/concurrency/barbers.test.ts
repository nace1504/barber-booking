// T019, NFR-007 (1) and VC-5 (a) for barbers, T020 VC-5 (d) (deleteBarber ↔ renameBarber),
// by the concurrency conventions of tasks.md ("Quy ước test đồng thời" 1-8): two sides on two
// clients (`max: 1` each) plus an observer, a barrier at afterResolveBeforeLock, a 50 ms delay
// at betweenCheckAndWrite for the side that gets the lock first, lock-wait evidence, the exact
// error of the loser, fresh data and an invariant query on every iteration, runs() iterations
// (5 by default, 50 with --full / CI).
//
// Note (tasks.md T019): the duplicate-name and delete-location ↔ add-barber cases are also held
// by UNIQUE / the RESTRICT foreign key without any lock, so they check the constraints and the
// error mapping under concurrency; the evidence that createBarber takes its lock is
// rp02-lock-required (write-ops/).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createBarber,
  deleteBarber,
  deleteLocation,
  renameBarber,
} from '../../../src/server/catalog/index';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { barbersOfDeletedLocation } from '../helpers/invariants';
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
import { insertBarberFixture, insertLocationFixture, TEST_OWNER } from '../write-ops/cases';

const db = useFreshDb();
let clients: RaceClients;
/** Migrator client: fixtures and checks (not one of the race clients). */
let other: DbClient;

beforeAll(async () => {
  clients = await openRaceClients(db());
  other = db().client('migrator', { sessionLockTimeout: true });
});

afterEach(() => {
  testHooks.reset();
});

const N = runs();
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';
const DELAY = { hook: 'betweenCheckAndWrite', ms: 50 } as const;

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

/** Deferred promise: `wait` resolves when `open()` is called. */
function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

/** Settles a promise into a Settled value (never rejects). */
function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

/**
 * Deterministic order: `first` (on client A) is paused at betweenCheckAndWrite (hook filtered by
 * its op, so the other function is never paused), `second` (on client B) is started and observed
 * waiting on a lock, then `first` is released.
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
  try {
    await paused.wait;
    const b = settle(second());
    try {
      const waiters = await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.b] });
      expect(waiters).toHaveLength(1);
    } finally {
      release.open();
    }
    return { first: await a, second: await b };
  } finally {
    // Always let the first side finish, so that a failure here cannot block the other tests.
    release.open();
    await a;
  }
}

function checkEvidence(results: readonly RaceResult<unknown, unknown>[]): void {
  expect(results).toHaveLength(N);
  expect(clients.pids.a).not.toBe(clients.pids.b);
  assertBothPassedBarrier(results);
  assertSawLockWait(results);
}

describe('NFR-007 / VC-5 barbers under concurrency', () => {
  it(`NFR-007 50x concurrent createBarber same name same location (${N} runs) → exactly one created; loser RULE_VIOLATION "tên đã tồn tại" (no raw DB error)`, async () => {
    const race = createRace(clients, { op: 'createBarber', delay: DELAY });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const { locationId } = await insertLocationFixture(other);
      const r = await race.run(
        (callTag) =>
          createBarber(TEST_OWNER, { locationId, displayName: 'Minh' }, { db: clients.a, callTag }),
        (callTag) =>
          createBarber(TEST_OWNER, { locationId, displayName: 'minh' }, { db: clients.b, callTag }),
      );
      results.push(r);
      const where = `run ${i + 1}`;
      expect([r.a.ok, r.b.ok].filter(Boolean), where).toHaveLength(1);
      const loser = r.a.ok ? r.b : r.a;
      expectAppError(loser, 'RULE_VIOLATION', DB_MESSAGES.barberNameTaken, where);
      const rows = await other.sql<{ display_name: string }[]>`
        SELECT display_name FROM barber WHERE location_id = ${locationId}`;
      expect(
        rows.map((x) => x.display_name),
        where,
      ).toEqual([r.a.ok ? 'Minh' : 'minh']);
    }
    checkEvidence(results);
  });

  it(`VC-5 (a) 50x renameBarber x2 with the same version (${N} runs) → exactly one ok, one 409 VERSION_CONFLICT, version +1, final name = winner's`, async () => {
    const race = createRace(clients, { op: 'renameBarber', delay: DELAY });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const { barberId } = await insertBarberFixture(other);
      const r = await race.run(
        (callTag) =>
          renameBarber(
            TEST_OWNER,
            { barberId, displayName: 'Minh A', expectedVersion: 1 },
            { db: clients.a, callTag },
          ),
        (callTag) =>
          renameBarber(
            TEST_OWNER,
            { barberId, displayName: 'Minh B', expectedVersion: 1 },
            { db: clients.b, callTag },
          ),
      );
      results.push(r);
      const where = `run ${i + 1}`;
      expect([r.a.ok, r.b.ok].filter(Boolean), where).toHaveLength(1);
      const winner = r.a.ok ? r.a : r.b;
      expect(winner, where).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
      expectAppError(
        r.a.ok ? r.b : r.a,
        'VERSION_CONFLICT',
        'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại',
        where,
      );
      const [row] = await other.sql<{ display_name: string; version: number }[]>`
        SELECT display_name, version FROM barber WHERE id = ${barberId}`;
      expect(row, where).toEqual({ display_name: r.a.ok ? 'Minh A' : 'Minh B', version: 2 });
    }
    checkEvidence(results);
  });

  it(`NFR-007 50x deleteLocation (B without barbers) vs createBarber(B) (${N} runs) → never both ok; delete wins → create 404; create wins → delete "phải xóa thợ trước", B kept; invariant clean`, async () => {
    // No op filter: the barrier and the delay apply to both functions (sides tagged A / B).
    const race = createRace(clients, { delay: DELAY });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const { locationId } = await insertLocationFixture(other);
      const r = await race.run(
        (callTag) =>
          deleteLocation(
            TEST_OWNER,
            { locationId, expectedVersion: 1 },
            { db: clients.a, callTag },
          ),
        (callTag) =>
          createBarber(TEST_OWNER, { locationId, displayName: 'Minh' }, { db: clients.b, callTag }),
      );
      results.push(r);
      const where = `run ${i + 1}`;
      expect([r.a.ok, r.b.ok].filter(Boolean), where).toHaveLength(1);
      const [location] = await other.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM location WHERE id = ${locationId}`;
      const [barbers] = await other.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM barber WHERE location_id = ${locationId}`;
      if (r.a.ok) {
        // Not "phải xóa thợ trước" and not a raw 23503: the location lock found no row.
        expectAppError(r.b, 'NOT_FOUND', 'Dữ liệu không còn tồn tại, vui lòng tải lại', where);
        expect([location!.n, barbers!.n], where).toEqual([0, 0]);
      } else {
        expectAppError(r.a, 'RULE_VIOLATION', DB_MESSAGES.deleteBarbersFirst, where);
        expect([location!.n, barbers!.n], where).toEqual([1, 1]);
      }
      expect(await barbersOfDeletedLocation(other.sql), where).toEqual([]);
    }
    checkEvidence(results);
  });

  it('NFR-007 deterministic (i): deleteLocation paused at betweenCheckAndWrite, createBarber observed waiting on the lock, release → delete ok, create 404, no barber', async () => {
    const { locationId } = await insertLocationFixture(other);
    const r = await inOrder(
      'deleteLocation',
      () =>
        deleteLocation(
          TEST_OWNER,
          { locationId, expectedVersion: 1 },
          { db: clients.a, callTag: 'A' },
        ),
      () =>
        createBarber(
          TEST_OWNER,
          { locationId, displayName: 'Minh' },
          { db: clients.b, callTag: 'B' },
        ),
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true } });
    expectAppError(r.second, 'NOT_FOUND', 'Dữ liệu không còn tồn tại, vui lòng tải lại', 'create');
    const [counts] = await other.sql<{ locations: number; barbers: number }[]>`
      SELECT (SELECT count(*)::int FROM location WHERE id = ${locationId}) AS locations,
             (SELECT count(*)::int FROM barber WHERE location_id = ${locationId}) AS barbers`;
    expect(counts).toEqual({ locations: 0, barbers: 0 });
  });

  it('NFR-007 deterministic (ii): createBarber paused at betweenCheckAndWrite, deleteLocation observed waiting on the lock, release → create ok, delete RULE_VIOLATION "phải xóa thợ trước", location kept', async () => {
    const { locationId } = await insertLocationFixture(other);
    const r = await inOrder(
      'createBarber',
      () =>
        createBarber(
          TEST_OWNER,
          { locationId, displayName: 'Minh' },
          { db: clients.a, callTag: 'A' },
        ),
      () =>
        deleteLocation(
          TEST_OWNER,
          { locationId, expectedVersion: 1 },
          { db: clients.b, callTag: 'B' },
        ),
    );
    expect(r.first.ok).toBe(true);
    expectAppError(r.second, 'RULE_VIOLATION', DB_MESSAGES.deleteBarbersFirst, 'delete');
    const [counts] = await other.sql<{ locations: number; barbers: number; version: number }[]>`
      SELECT (SELECT count(*)::int FROM location WHERE id = ${locationId}) AS locations,
             (SELECT count(*)::int FROM barber WHERE location_id = ${locationId}) AS barbers,
             (SELECT version FROM location WHERE id = ${locationId}) AS version`;
    expect(counts).toEqual({ locations: 1, barbers: 1, version: 1 });
  });

  it(`VC-5 (d) 50x deleteBarber vs renameBarber on the same barber (${N} runs) → exactly one ok; delete wins → rename 404/409, barber gone; rename wins → delete 409, new name, version +1; never both`, async () => {
    // No op filter: the barrier and the delay apply to both functions (sides tagged A / B).
    const race = createRace(clients, { delay: DELAY });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const { barberId, locationId } = await insertBarberFixture(other);
      const r = await race.run(
        (callTag) =>
          deleteBarber(TEST_OWNER, { barberId, expectedVersion: 1 }, { db: clients.a, callTag }),
        (callTag) =>
          renameBarber(
            TEST_OWNER,
            { barberId, displayName: 'Minh mới', expectedVersion: 1 },
            { db: clients.b, callTag },
          ),
      );
      results.push(r);
      const where = `run ${i + 1}`;
      expect([r.a.ok, r.b.ok].filter(Boolean), where).toHaveLength(1);
      const rows = await other.sql<{ display_name: string; version: number }[]>`
        SELECT display_name, version FROM barber WHERE location_id = ${locationId}`;
      if (r.a.ok) {
        expect(r.a.value, where).toEqual({ ok: true });
        if (r.b.ok) throw new Error(`${where}: both sides succeeded`);
        const code = r.b.error instanceof AppError ? r.b.error.code : 'non-AppError';
        if (code === 'VERSION_CONFLICT') {
          expectAppError(r.b, 'VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE, where);
        } else {
          expectAppError(r.b, 'NOT_FOUND', NOT_FOUND_MESSAGE, where);
        }
        expect(rows, where).toEqual([]);
      } else {
        expect(r.b, where).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
        expectAppError(r.a, 'VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE, where);
        expect(rows, where).toEqual([{ display_name: 'Minh mới', version: 2 }]);
      }
    }
    checkEvidence(results);
  });

  it('VC-5 (d) deterministic (i): renameBarber paused at betweenCheckAndWrite, deleteBarber observed waiting on the lock, release → rename ok, delete 409, barber renamed', async () => {
    const { barberId } = await insertBarberFixture(other);
    const r = await inOrder(
      'renameBarber',
      () =>
        renameBarber(
          TEST_OWNER,
          { barberId, displayName: 'Minh mới', expectedVersion: 1 },
          { db: clients.a, callTag: 'A' },
        ),
      () =>
        deleteBarber(TEST_OWNER, { barberId, expectedVersion: 1 }, { db: clients.b, callTag: 'B' }),
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
    expectAppError(r.second, 'VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE, 'delete');
    const rows = await other.sql<{ display_name: string; version: number }[]>`
      SELECT display_name, version FROM barber WHERE id = ${barberId}`;
    expect(rows).toEqual([{ display_name: 'Minh mới', version: 2 }]);
  });

  it('VC-5 (d) deterministic (ii): deleteBarber paused at betweenCheckAndWrite, renameBarber observed waiting on the lock, release → delete ok, rename 404, barber gone', async () => {
    const { barberId } = await insertBarberFixture(other);
    const r = await inOrder(
      'deleteBarber',
      () =>
        deleteBarber(TEST_OWNER, { barberId, expectedVersion: 1 }, { db: clients.a, callTag: 'A' }),
      () =>
        renameBarber(
          TEST_OWNER,
          { barberId, displayName: 'Minh mới', expectedVersion: 1 },
          { db: clients.b, callTag: 'B' },
        ),
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true } });
    expectAppError(r.second, 'NOT_FOUND', NOT_FOUND_MESSAGE, 'rename');
    const [row] = await other.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM barber WHERE id = ${barberId}`;
    expect(row!.n).toBe(0);
  });
});
