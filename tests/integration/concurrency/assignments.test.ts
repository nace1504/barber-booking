// T021, NFR-007 (1) "gán dịch vụ ↔ ngừng dịch vụ" and B-05 "gán dịch vụ ↔ xóa dịch vụ", by the
// concurrency conventions of tasks.md ("Quy ước test đồng thời" 1-8): two sides on two clients
// (`max: 1` each) plus an observer, a barrier at afterResolveBeforeLock, a 50 ms delay at
// betweenCheckAndWrite for the side that gets there first, lock-wait evidence, the exact error
// of the loser, fresh data on every iteration, runs() iterations (5 by default, 50 with --full).
//
// Review N2 (tasks.md T021): the invariant "no assignment to an inactive service created after
// the deactivation" cannot be seen from the final state (the valid order "assign, then
// deactivate" and the faulty "deactivate commits while assign is checking" leave the same rows),
// so the tests check the loser's result directly, the deterministic orders observe which lock
// statement waits, and the 50x cases log the order of the betweenCheckAndWrite hooks: when both
// sides succeed, the assignment must have passed its check before the other side reached its
// write (it could not while the service was locked FOR SHARE).
//
// Expected results (plan step 5, B-05):
// - assign vs deactivate S: deactivate first → assign RULE_VIOLATION (inactive service), no row;
//   assign first → both ok, the assignment stays (FR-006 (3)).
// - assign vs delete S: delete first → assign 404 (FOR SHARE finds no row), no row; assign first →
//   both ok, the assignment goes with S (CASCADE). Never a raw 23503 / 40P01 or BUSY.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  deleteService,
  setBarberServices,
  setServiceActive,
} from '../../../src/server/catalog/index';
import { ASSIGNMENT_MESSAGES } from '../../../src/server/catalog/schemas/assignment';
import type { DbClient } from '../../../src/server/db/client';
import { SERVICE_LOCK_SQL, SERVICES_SHARED_LOCK_SQL } from '../../../src/server/db/tx';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { checkInvariants } from '../helpers/invariants';
import {
  assertBothPassedBarrier,
  assertSawLockWait,
  createRace,
  lockWaiters,
  openRaceClients,
  runs,
  waitForLockWait,
  type RaceClients,
  type RaceResult,
  type Settled,
} from '../helpers/race';
import { insertBarberFixture, insertServiceFixture, TEST_OWNER } from '../write-ops/cases';

const db = useFreshDb();
let clients: RaceClients;
/** Migrator client: fixtures and checks (not one of the race clients). */
let other: DbClient;

beforeAll(async () => {
  clients = await openRaceClients(db());
  other = db().client('migrator');
});

afterEach(() => {
  testHooks.reset();
});

const N = runs();
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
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

/**
 * Deterministic order: `first` (client A) is paused at betweenCheckAndWrite (hook filtered by its
 * op), `second` (client B) is started and observed waiting on a lock, and the statement it waits
 * on must be `waitingSql` (the lock helper's own statement, not a later write or FK check); then
 * `first` is released.
 */
async function inOrder<A, B>(
  firstOp: string,
  first: () => Promise<A>,
  second: () => Promise<B>,
  waitingSql: string,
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
      expect(waiters.map((w) => w.query)).toEqual([waitingSql]);
    } finally {
      release.open();
    }
    return { first: await a, second: await b };
  } finally {
    release.open();
    await a;
  }
}

/** A barber without assignments and an active service S (fresh for each iteration). */
async function fixture() {
  const t = await insertBarberFixture(other);
  const s = await insertServiceFixture(other);
  return { barberId: t.barberId, serviceId: s.serviceId, serviceName: s.name };
}

const assign = (barberId: string, serviceId: string, db: DbClient, callTag: string) =>
  setBarberServices(
    TEST_OWNER,
    { barberId, serviceIds: [serviceId], expectedVersion: 1 },
    { db, callTag },
  );
const deactivate = (serviceId: string, db: DbClient, callTag: string) =>
  setServiceActive(TEST_OWNER, { serviceId, active: false, expectedVersion: 1 }, { db, callTag });
const remove = (serviceId: string, db: DbClient, callTag: string) =>
  deleteService(TEST_OWNER, { serviceId, expectedVersion: 1 }, { db, callTag });

async function stateOf(barberId: string, serviceId: string) {
  const [row] = await other.sql<{ assigned: number; service: boolean | null }[]>`
    SELECT (SELECT count(*)::int FROM barber_service
            WHERE barber_id = ${barberId} AND service_id = ${serviceId}) AS assigned,
           (SELECT active FROM service WHERE id = ${serviceId}) AS service`;
  return row!;
}

/** Order of the betweenCheckAndWrite hooks of the race sides ("A" / "B"), last attempt counts. */
function hookLog() {
  const events: string[] = [];
  testHooks.register('betweenCheckAndWrite', ({ callTag }) => {
    if (callTag === 'A' || callTag === 'B') events.push(callTag);
  });
  return {
    clear: () => {
      events.length = 0;
    },
    /** True when the last event of `before` comes before the last event of `after`. */
    lastBefore: (before: string, after: string) =>
      events.lastIndexOf(before) >= 0 && events.lastIndexOf(before) < events.lastIndexOf(after),
    events: () => [...events],
  };
}

/**
 * Statements side A (client A) was seen waiting on while `during` runs, polled by the observer
 * next to the race's own watcher (the observer client queues the two loops).
 */
async function watchSideAWaits<T>(
  during: () => Promise<T>,
): Promise<{ value: T; waits: string[] }> {
  const waits: string[] = [];
  let done = false;
  const watch = (async () => {
    while (!done) {
      for (const w of await lockWaiters(clients.observer.sql, [clients.pids.a])) {
        waits.push(w.query ?? '<null>');
      }
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  })();
  try {
    return { value: await during(), waits };
  } finally {
    done = true;
    await watch;
  }
}

/**
 * Rule 6: invariant queries after each iteration, except
 * assignmentsToInactiveServiceCreatedAfterDeactivation: it compares transaction START times
 * (review N2), so the valid order "assign commits, then deactivate" is reported when the
 * assigning transaction happened to BEGIN after the deactivating one (seen while running the
 * reverse checks of T021). Its question is answered by the loser's result and the hook order.
 */
async function expectCleanInvariants(where: string): Promise<void> {
  const report = await checkInvariants(other.sql);
  expect(
    {
      shiftsOutsideOpeningHours: report.shiftsOutsideOpeningHours,
      barbersOfDeletedLocation: report.barbersOfDeletedLocation,
      exceptionsWithoutShift: report.exceptionsWithoutShift,
    },
    where,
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

describe('NFR-007 setBarberServices ↔ setServiceActive (FR-005 (3), FR-006 (3))', () => {
  it('NFR-007 deterministic (i): setBarberServices(add S) paused at betweenCheckAndWrite (holds service FOR SHARE); setServiceActive(S,false) observed waiting on its service lock; release → assign ok first, then deactivate ok', async () => {
    const f = await fixture();
    const r = await inOrder(
      'setBarberServices',
      () => assign(f.barberId, f.serviceId, clients.a, 'A'),
      () => deactivate(f.serviceId, clients.b, 'B'),
      SERVICE_LOCK_SQL,
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
    expect(r.second).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
    // Valid order "assign, then deactivate": the assignment is kept (FR-006 (3)).
    expect(await stateOf(f.barberId, f.serviceId)).toEqual({ assigned: 1, service: false });
  });

  it('NFR-007 deterministic (ii): setServiceActive(S,false) paused at betweenCheckAndWrite (holds service FOR UPDATE); setBarberServices(add S) observed waiting on its FOR SHARE; release → assign RULE_VIOLATION (inactive service), no assignment row', async () => {
    const f = await fixture();
    const r = await inOrder(
      'setServiceActive',
      () => deactivate(f.serviceId, clients.a, 'A'),
      () => assign(f.barberId, f.serviceId, clients.b, 'B'),
      SERVICES_SHARED_LOCK_SQL,
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
    expectAppError(
      r.second,
      'RULE_VIOLATION',
      ASSIGNMENT_MESSAGES.serviceInactive([f.serviceName]),
      'assign',
    );
    expect(await stateOf(f.barberId, f.serviceId)).toEqual({ assigned: 0, service: false });
    const [barber] = await other.sql<{ services_version: number }[]>`
      SELECT services_version FROM barber WHERE id = ${f.barberId}`;
    expect(barber!.services_version).toBe(1);
  });

  it(`NFR-007 50x setBarberServices(add S) vs setServiceActive(S,false) (${N} runs) → no raw DB error / deadlock / BUSY; both ok only with the assignment checked first; a rejected assignment leaves no row`, async () => {
    const log = hookLog();
    // No op filter: the barrier and the delay apply to both functions (sides tagged A / B).
    const race = createRace(clients, { delay: DELAY });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const f = await fixture();
      log.clear();
      const r = await race.run(
        (callTag) => assign(f.barberId, f.serviceId, clients.a, callTag),
        (callTag) => deactivate(f.serviceId, clients.b, callTag),
      );
      results.push(r);
      const where = `run ${i + 1} (hooks ${log.events().join(',')})`;
      // Deactivating never depends on the assignment.
      expect(r.b, where).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
      const state = await stateOf(f.barberId, f.serviceId);
      if (r.a.ok) {
        expect(r.a.value, where).toEqual({ ok: true, newVersion: 2 });
        if (!log.lastBefore('A', 'B')) {
          throw new Error(`${where}: both ok but the deactivation reached its write first`);
        }
        expect(state, where).toEqual({ assigned: 1, service: false });
      } else {
        expectAppError(
          r.a,
          'RULE_VIOLATION',
          ASSIGNMENT_MESSAGES.serviceInactive([f.serviceName]),
          where,
        );
        expect(state, where).toEqual({ assigned: 0, service: false });
      }
      await expectCleanInvariants(where);
    }
    checkEvidence(results);
  });
});

describe('B-05 setBarberServices ↔ deleteService', () => {
  it('B-05 deterministic (iii): setBarberServices(add S) paused at betweenCheckAndWrite; deleteService(S) observed waiting on its service lock; release → assign ok, delete ok, the assignment goes with S (CASCADE)', async () => {
    const f = await fixture();
    const r = await inOrder(
      'setBarberServices',
      () => assign(f.barberId, f.serviceId, clients.a, 'A'),
      () => remove(f.serviceId, clients.b, 'B'),
      SERVICE_LOCK_SQL,
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
    expect(r.second).toEqual({ ok: true, value: { ok: true } });
    expect(await stateOf(f.barberId, f.serviceId)).toEqual({ assigned: 0, service: null });
  });

  it('B-05 deterministic (iv): deleteService(S) paused at betweenCheckAndWrite; setBarberServices(add S) observed waiting on its FOR SHARE; release → delete ok, assign 404 (not a raw 23503), no row', async () => {
    const f = await fixture();
    const r = await inOrder(
      'deleteService',
      () => remove(f.serviceId, clients.a, 'A'),
      () => assign(f.barberId, f.serviceId, clients.b, 'B'),
      SERVICES_SHARED_LOCK_SQL,
    );
    expect(r.first).toEqual({ ok: true, value: { ok: true } });
    expectAppError(r.second, 'NOT_FOUND', NOT_FOUND_MESSAGE, 'assign');
    expect(await stateOf(f.barberId, f.serviceId)).toEqual({ assigned: 0, service: null });
    const [barber] = await other.sql<{ services_version: number }[]>`
      SELECT services_version FROM barber WHERE id = ${f.barberId}`;
    expect(barber!.services_version).toBe(1);
  });

  it(`B-05 50x setBarberServices(add S) vs deleteService(S) (${N} runs) → delete always ok; assign ok (checked first, row removed by CASCADE) or 404; never a raw DB error, 40P01 or BUSY`, async () => {
    const log = hookLog();
    const race = createRace(clients, { delay: DELAY });
    const results: RaceResult<unknown, unknown>[] = [];
    let sideAWaited = 0;
    for (let i = 0; i < N; i += 1) {
      const f = await fixture();
      log.clear();
      const { value: r, waits } = await watchSideAWaits(() =>
        race.run(
          (callTag) => assign(f.barberId, f.serviceId, clients.a, callTag),
          (callTag) => remove(f.serviceId, clients.b, callTag),
        ),
      );
      results.push(r);
      const where = `run ${i + 1} (hooks ${log.events().join(',')})`;
      // C7: whenever the assigning side waits, it waits on its FOR SHARE of the service (step 5),
      // never on a later write or FK check (without FOR SHARE it would wait on the INSERT).
      expect(
        waits.filter((q) => q !== SERVICES_SHARED_LOCK_SQL),
        `${where}: other statements side A waited on`,
      ).toEqual([]);
      if (waits.length > 0) sideAWaited += 1;
      expect(r.b, where).toEqual({ ok: true, value: { ok: true } });
      if (r.a.ok) {
        expect(r.a.value, where).toEqual({ ok: true, newVersion: 2 });
        if (!log.lastBefore('A', 'B')) {
          throw new Error(`${where}: both ok but the deletion reached its write first`);
        }
      } else {
        expectAppError(r.a, 'NOT_FOUND', NOT_FOUND_MESSAGE, where);
      }
      expect(await stateOf(f.barberId, f.serviceId), where).toEqual({
        assigned: 0,
        service: null,
      });
      await expectCleanInvariants(where);
    }
    checkEvidence(results);
    // The assigning side was seen waiting (on its FOR SHARE) at least once.
    expect(sideAWaited, 'iterations where side A waited on a lock').toBeGreaterThan(0);
  });
});
