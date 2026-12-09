// T011b: self-test of the concurrency runner (tasks.md "Quy ước test đồng thời" 1-8, QT-3).
// Uses sample SQL on `location` and the hooks of T010; no transaction helper (tx.ts) needed.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { DbClient } from '../../../src/server/db/client';
import { testHooks } from '../../../src/server/test-hooks';
import { TEST_SESSION_LOCK_TIMEOUT, useFreshDb } from './db';
import {
  assertBothPassedBarrier,
  assertSawLockWait,
  createBarrier,
  createRace,
  openRaceClients,
  runs,
  waitForLockWait,
  type RaceClients,
  type RaceResult,
  type Side,
} from './race';

const db = useFreshDb();
let clients: RaceClients;
let other: DbClient;

beforeAll(async () => {
  clients = await openRaceClients(db());
  other = db().client('migrator', { sessionLockTimeout: true });
});

afterEach(() => {
  testHooks.reset();
});

async function insertLocation(): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO location (name, address, phone)
    VALUES (${`Cơ sở ${Math.random().toString(36).slice(2)}`}, '1 Lê Lợi', '0281234567')
    RETURNING id`;
  return row!.id;
}

const OP = 'sampleWrite';

/**
 * Sample write following the protocol shape: resolve, hook, lock, hook, write. It is raw SQL on
 * the race sides (no session lock_timeout, B-59), so it bounds its own lock waits with
 * SET LOCAL, like runWriteTx does.
 */
function sampleWrite(client: DbClient, callTag: Side, id: string, before?: () => Promise<void>) {
  return client.sql.begin(async (tx) => {
    await tx`SELECT set_config('lock_timeout', ${TEST_SESSION_LOCK_TIMEOUT}, true)`;
    await before?.();
    await tx`SELECT id FROM location WHERE id = ${id}`;
    await testHooks.run('afterResolveBeforeLock', { op: OP, callTag });
    await tx`SELECT id FROM location WHERE id = ${id} FOR UPDATE`;
    await testHooks.run('betweenCheckAndWrite', { op: OP, callTag });
    await tx`UPDATE location SET address = ${`by ${callTag}`} WHERE id = ${id}`;
    const [row] = await tx<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    return row!.pid;
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('race helper', () => {
  it('race helper self-test: two sides get distinct backend pids', async () => {
    const { pids } = clients;
    expect(new Set([pids.a, pids.b, pids.observer]).size).toBe(3);
    const race = createRace(clients, { op: OP });
    const id = await insertLocation();
    const result = await race.run(
      (tag) => sampleWrite(clients.a, tag, id),
      (tag) => sampleWrite(clients.b, tag, id),
    );
    // Each side really ran on its own backend.
    expect(result.a).toEqual({ ok: true, value: pids.a });
    expect(result.b).toEqual({ ok: true, value: pids.b });
  });

  it('race helper self-test: barrier releases both sides together', async () => {
    const race = createRace(clients, { op: OP });
    const arrivedAt = new Map<Side, number>();
    const releasedAt = new Map<Side, number>();
    // Registered after the barrier hook, so it runs once the barrier let the side through.
    testHooks.register(
      'afterResolveBeforeLock',
      ({ callTag }) => {
        releasedAt.set(callTag as Side, Date.now());
      },
      { op: OP },
    );
    const id = await insertLocation();
    const result = await race.run(
      (tag) =>
        sampleWrite(clients.a, tag, id, async () => {
          arrivedAt.set(tag, Date.now());
        }),
      // B reaches the barrier about 150 ms after A.
      (tag) =>
        sampleWrite(clients.b, tag, id, async () => {
          await sleep(150);
          arrivedAt.set(tag, Date.now());
        }),
    );
    expect(result.a.ok && result.b.ok).toBe(true);
    expect([...result.passedBarrier].sort()).toEqual(['A', 'B']);
    // A was held until B arrived, and both were released at (almost) the same moment.
    expect(releasedAt.get('A')!).toBeGreaterThanOrEqual(arrivedAt.get('B')!);
    expect(releasedAt.get('A')! - arrivedAt.get('A')!).toBeGreaterThanOrEqual(100);
    expect(Math.abs(releasedAt.get('A')! - releasedAt.get('B')!)).toBeLessThan(50);
  });

  it('race helper self-test: fails with "side B never reached barrier" within its timeout when one side throws before the hook', async () => {
    const race = createRace(clients, { op: OP, barrierTimeoutMs: 300 });
    const id = await insertLocation();
    const started = Date.now();
    const result = await race.run(
      (tag) => sampleWrite(clients.a, tag, id),
      (tag) =>
        sampleWrite(clients.b, tag, id, async () => {
          throw new Error('side B failed before the hook');
        }),
    );
    const elapsed = Date.now() - started;
    expect(result.a.ok).toBe(false);
    expect(String((result.a as { error: unknown }).error)).toMatch(
      /side B never reached barrier within 300 ms/,
    );
    expect(String((result.b as { error: unknown }).error)).toMatch(/side B failed before the hook/);
    expect(result.passedBarrier.size).toBe(0);
    expect(elapsed).toBeGreaterThanOrEqual(290);
    expect(elapsed).toBeLessThan(2000);
    expect(() => assertBothPassedBarrier([result])).toThrow(/iteration 1: only .*passed barrier/);
  });

  it('race helper self-test: barrier on its own rejects the waiting side only after its timeout', async () => {
    const barrier = createBarrier(100);
    await expect(barrier.arrive('A')).rejects.toThrow('side B never reached barrier within 100 ms');
    const both = createBarrier(100);
    await expect(Promise.all([both.arrive('A'), both.arrive('B')])).resolves.toBeDefined();
  });

  it('race helper self-test: waitForLockWait sees a session blocked by an external FOR UPDATE and times out with a clear error when nothing waits', async () => {
    const id = await insertLocation();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    // External holder (third connection, not one of the sides).
    const holder = other.sql.begin(async (tx) => {
      await tx`SELECT id FROM location WHERE id = ${id} FOR UPDATE`;
      locked();
      await held;
    });
    // A failing lock statement rejects `holder` before locked(): fail instead of hanging (B-59).
    await Promise.race([isLocked, holder]);
    // Raw SQL on race side b, which has no session lock_timeout (B-59): bound the wait with
    // SET LOCAL so a lost release cannot hang. sql.begin() starts at once.
    const blocked = clients.b.sql.begin(async (tx) => {
      await tx`SELECT set_config('lock_timeout', ${TEST_SESSION_LOCK_TIMEOUT}, true)`;
      await tx`UPDATE location SET address = 'blocked' WHERE id = ${id}`;
    });
    try {
      const waiters = await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.b] });
      expect(waiters.map((w) => w.pid)).toEqual([clients.pids.b]);
      expect(waiters[0]!.query).toMatch(/UPDATE location/);
    } finally {
      release();
      await holder;
      await blocked;
    }

    // Nothing waits any more: a clear error after the timeout, not a hang.
    const started = Date.now();
    await expect(waitForLockWait(clients.observer, 200)).rejects.toThrow(
      'waitForLockWait: no session waited on a lock within 200 ms',
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
  });

  it('race helper self-test: run() records a lock wait when the sides contend, and assertSawLockWait fails when they never do', async () => {
    const race = createRace(clients, {
      op: OP,
      delay: { hook: 'betweenCheckAndWrite', ms: 50 },
    });
    const contended: RaceResult<number, number>[] = [];
    for (let i = 0; i < 3; i += 1) {
      const id = await insertLocation();
      contended.push(
        await race.run(
          (tag) => sampleWrite(clients.a, tag, id),
          (tag) => sampleWrite(clients.b, tag, id),
        ),
      );
    }
    for (const r of contended) {
      expect(r.a.ok && r.b.ok).toBe(true);
      expect(r.delayed).toBeDefined();
    }
    assertBothPassedBarrier(contended);
    // The delayed side holds the row lock for 50 ms, so the other side must wait each time.
    expect(contended.every((r) => r.sawLockWait)).toBe(true);
    expect(() => assertSawLockWait(contended)).not.toThrow();

    // Control: different rows, no contention → no lock wait, and the assertion catches it.
    const separate: RaceResult<number, number>[] = [];
    for (let i = 0; i < 3; i += 1) {
      const [idA, idB] = [await insertLocation(), await insertLocation()];
      separate.push(
        await race.run(
          (tag) => sampleWrite(clients.a, tag, idA),
          (tag) => sampleWrite(clients.b, tag, idB),
        ),
      );
    }
    expect(separate.some((r) => r.sawLockWait)).toBe(false);
    expect(() => assertSawLockWait(separate)).toThrow(/did not create a real race/);
  });

  it('race helper self-test: delay must be at most 50 ms', () => {
    expect(() =>
      createRace(clients, { op: OP, delay: { hook: 'betweenCheckAndWrite', ms: 51 } }),
    ).toThrow(/between 1 and 50 ms/);
  });

  it('QT-3 runs() returns 5 or 50 from CONCURRENCY_RUNS, 50 when unset, and throws on any other value (0, 1, 10, "abc")', () => {
    expect(runs({})).toBe(50);
    expect(runs({ CONCURRENCY_RUNS: '5' })).toBe(5);
    expect(runs({ CONCURRENCY_RUNS: '50' })).toBe(50);
    for (const value of ['0', '1', '10', 'abc', '', ' 5', '5.0', '500']) {
      expect(() => runs({ CONCURRENCY_RUNS: value }), value).toThrow(
        /CONCURRENCY_RUNS must be 5 or 50/,
      );
    }
    // Under check.sh the real environment holds 5 or 50 and is accepted.
    expect([5, 50]).toContain(runs());
  });
});
