// T011: write transactions with locks, retries, version rows and "today" on real Postgres
// (ADR-0002 Q2, Q5; QĐ-G2-1; NFR-007 (b); VC-11 at helper level; NFR-003; QT-4).
// Sample operations below are test-only SQL run through the real helpers.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DbClient } from '../../../src/server/db/client';
import { DEFAULT_LOCK_TIMEOUT_MS, readLockTimeoutMs } from '../../../src/server/db/config';
import { findPgError } from '../../../src/server/db/errors';
import { todayVN } from '../../../src/server/db/today';
import {
  lockServicesShared,
  runWriteTx,
  withLocationLock,
  withServiceLock,
  type WriteContext,
} from '../../../src/server/db/tx';
import { bumpVersion, lockVersionRow } from '../../../src/server/db/version';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { openRaceClients, waitForLockWait, type RaceClients } from '../helpers/race';

const db = useFreshDb();
let clients: RaceClients;
/** Migrator client for setup and for external lock holders (not one of the two sides). */
let other: DbClient;
/** Extra runtime client (default options: no session lock_timeout) for NOWAIT probes. */
let probe: DbClient;

beforeAll(async () => {
  clients = await openRaceClients(db());
  other = db().client('migrator', { sessionLockTimeout: true });
  probe = db().client('runtime');
});

afterEach(() => {
  testHooks.reset();
  vi.unstubAllEnvs();
});

const unique = () => Math.random().toString(36).slice(2, 10);

async function insertLocation(): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO location (name, address, phone)
    VALUES (${`Cơ sở ${unique()}`}, 'start', '0281234567') RETURNING id`;
  return row!.id;
}

async function insertBarber(locationId: string): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name) VALUES (${locationId}, ${`Minh ${unique()}`})
    RETURNING id`;
  return row!.id;
}

async function insertService(): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO service (name, duration_min, price_vnd) VALUES (${`Cắt ${unique()}`}, 30, 100000)
    RETURNING id`;
  return row!.id;
}

async function locationRow(id: string) {
  const [row] = await other.sql<{ address: string; version: number; updated_at: Date }[]>`
    SELECT address, version, updated_at FROM location WHERE id = ${id}`;
  return row;
}

async function barberRow(id: string) {
  const [row] = await other.sql<
    { version: number; schedule_version: number; updated_at: Date }[]
  >`SELECT version, schedule_version, updated_at FROM barber WHERE id = ${id}`;
  return row;
}

/** Deferred promise: `wait` resolves when `open()` is called. */
function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

/**
 * Holds `SELECT ... FOR UPDATE` on one row from the migrator client (outside the two sides) until
 * release() is called.
 */
async function holdRowLock(table: 'location' | 'barber' | 'service', id: string) {
  const locked = gate();
  const release = gate();
  const done = other.sql.begin(async (tx) => {
    await tx`SELECT id FROM ${tx(table)} WHERE id = ${id} FOR UPDATE`;
    locked.open();
    await release.wait;
  });
  // A failing lock statement rejects `done` before `locked` opens: fail instead of hanging (B-59).
  await Promise.race([locked.wait, done]);
  return {
    async release() {
      release.open();
      await done;
    },
  };
}

async function failure(p: Promise<unknown>): Promise<AppError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'expected the call to fail').toBeInstanceOf(AppError);
  return error as AppError;
}

const ctxA = (extra: Partial<WriteContext> = {}): WriteContext => ({ db: clients.a, ...extra });
const ctxB = (extra: Partial<WriteContext> = {}): WriteContext => ({ db: clients.b, ...extra });

describe('runWriteTx and locks', () => {
  it('NFR-007 (b) deterministic serialization: T1 holds location lock, T2 blocks, T1 commits, T2 sees committed data', async () => {
    const loc = await insertLocation();
    const t1HasLock = gate();
    const t1Release = gate();
    const t1 = runWriteTx(ctxA({ callTag: 'T1' }), 'sampleSetAddress', (tx) =>
      withLocationLock(tx, loc, async () => {
        await tx.sql`UPDATE location SET address = 'written by T1' WHERE id = ${loc}`;
        t1HasLock.open();
        await t1Release.wait;
      }),
    );
    await t1HasLock.wait;

    let t2Settled = false;
    const t2 = runWriteTx(ctxB({ callTag: 'T2' }), 'sampleReadAddress', (tx) =>
      withLocationLock(tx, loc, async () => {
        const [row] = await tx.sql<{ address: string }[]>`
          SELECT address FROM location WHERE id = ${loc}`;
        return row!.address;
      }),
    ).finally(() => {
      t2Settled = true;
    });

    try {
      // Observed, not inferred from time: T2's backend waits on the location row lock.
      const waiters = await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.b] });
      expect(waiters).toHaveLength(1);
      expect(waiters[0]!.query).toMatch(/FROM location WHERE id = \$1 FOR UPDATE/);
      expect(t2Settled).toBe(false);
    } finally {
      // Always let T1 finish, so that a failure here cannot block the other tests.
      t1Release.open();
      await t1;
    }
    expect(await t2).toBe('written by T1');
    expect(testHooks.attemptCount({ op: 'sampleReadAddress', callTag: 'T2' })).toBe(1);
  });

  it('VC-11 (helper) with DB_LOCK_TIMEOUT_MS=200 and an external FOR UPDATE: onTxAttempt counts 3, result BUSY, nothing written', async () => {
    const loc = await insertLocation();
    const before = await locationRow(loc);
    const holder = await holdRowLock('location', loc);
    try {
      const started = Date.now();
      const error = await failure(
        runWriteTx(ctxA({ lockTimeoutMs: 200, callTag: 'vc11' }), 'sampleRename', (tx) =>
          withLocationLock(tx, loc, async () => {
            await tx.sql`UPDATE location SET address = 'never' WHERE id = ${loc}`;
            await bumpVersion(tx, 'location', loc, 'version', before!.version);
          }),
        ),
      );
      expect(error.toResult()).toEqual({
        ok: false,
        code: 'BUSY',
        status: 503,
        message: 'Hệ thống đang bận, vui lòng thử lại',
      });
      expect(findPgError(error)?.code).toBe('55P03');
      expect(testHooks.attemptCount({ op: 'sampleRename', callTag: 'vc11' })).toBe(3);
      // Three waits of about 200 ms each.
      expect(Date.now() - started).toBeGreaterThanOrEqual(3 * 190);
    } finally {
      await holder.release();
    }
    expect(await locationRow(loc)).toEqual(before);
  });

  it('57014 a statement exceeding statement_timeout (5s) → BUSY, not retried (onTxAttempt = 1), nothing written', async () => {
    // pg_sleep(6) always outlives statement_timeout (5000 ms) and takes no lock, so the error is
    // 57014 every time (a held lock with lock_timeout 4999 could end as 55P03 instead).
    const loc = await insertLocation();
    const before = await locationRow(loc);
    const started = Date.now();
    const error = await failure(
      runWriteTx(ctxA({ callTag: '57014' }), 'sampleSlow', (tx) =>
        withLocationLock(tx, loc, async () => {
          await tx.sql`UPDATE location SET address = 'never' WHERE id = ${loc}`;
          await tx.sql`SELECT pg_sleep(6)`;
        }),
      ),
    );
    const elapsed = Date.now() - started;
    expect(error.toResult()).toEqual({
      ok: false,
      code: 'BUSY',
      status: 503,
      message: 'Hệ thống đang bận, vui lòng thử lại',
    });
    expect(findPgError(error)?.code).toBe('57014');
    expect(testHooks.attemptCount({ op: 'sampleSlow', callTag: '57014' })).toBe(1);
    // One statement_timeout, not three.
    expect(elapsed).toBeGreaterThanOrEqual(4900);
    expect(elapsed).toBeLessThan(9000);
    expect(await locationRow(loc)).toEqual(before);
  });

  it('ADR-0002 Q2 a real 40P01 deadlock (two connections locking two rows in opposite order, test-only SQL inside runWriteTx) is retried and the retry succeeds', async () => {
    const [first, second] = [await insertLocation(), await insertLocation()];
    const locked = { A: gate(), B: gate() };
    const bothLocked = Promise.all([locked.A.wait, locked.B.wait]);
    const seen: string[] = [];
    const side = (client: DbClient, tag: 'A' | 'B', one: string, two: string) =>
      runWriteTx(
        { db: client, lockTimeoutMs: DEFAULT_LOCK_TIMEOUT_MS, callTag: tag },
        'sampleDeadlock',
        async (tx) => {
          await tx.sql`SELECT id FROM location WHERE id = ${one} FOR UPDATE`;
          if (tx.attempt === 1) {
            locked[tag].open();
            await bothLocked;
          }
          try {
            await tx.sql`SELECT id FROM location WHERE id = ${two} FOR UPDATE`;
          } catch (error) {
            seen.push(`${tag}:${findPgError(error)?.code}:attempt${tx.attempt}`);
            throw error;
          }
          await tx.sql`
            UPDATE location SET address = address || ${`+${tag}`} WHERE id IN (${one}, ${two})`;
          return tx.attempt;
        },
      );
    const [a, b] = await Promise.all([
      side(clients.a, 'A', first, second),
      side(clients.b, 'B', second, first),
    ]);
    // Exactly one side was chosen as the deadlock victim, then succeeded on its second attempt.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/^[AB]:40P01:attempt1$/);
    expect([a, b].sort()).toEqual([1, 2]);
    const count = (tag: string) => testHooks.attemptCount({ op: 'sampleDeadlock', callTag: tag });
    expect(count('A') + count('B')).toBe(3);
    // Both transactions committed their writes on both rows.
    for (const id of [first, second]) {
      const { address } = (await locationRow(id))!;
      expect(address).toContain('+A');
      expect(address).toContain('+B');
    }
  });

  it('QĐ-G2-1 lock on missing location returns NOT_FOUND', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    const error = await failure(
      runWriteTx(ctxA(), 'sampleMissing', (tx) => withLocationLock(tx, missing, async () => 1)),
    );
    expect(error.code).toBe('NOT_FOUND');
    expect(
      (
        await failure(
          runWriteTx(ctxA(), 'sampleMissing', (tx) => withServiceLock(tx, missing, async () => 1)),
        )
      ).code,
    ).toBe('NOT_FOUND');
  });

  it('QĐ-G2-1 location deleted between resolve (step 3) and lock (step 5) → NOT_FOUND, not retried', async () => {
    const loc = await insertLocation();
    testHooks.register(
      'afterResolveBeforeLock',
      async () => {
        await other.sql`DELETE FROM location WHERE id = ${loc}`;
      },
      { op: 'sampleGone', callTag: 'gone' },
    );
    const error = await failure(
      runWriteTx(ctxA({ callTag: 'gone' }), 'sampleGone', async (tx) => {
        const [found] = await tx.sql`SELECT id FROM location WHERE id = ${loc}`;
        expect(found).toBeDefined();
        return withLocationLock(tx, loc, async () => 'locked');
      }),
    );
    expect(error.code).toBe('NOT_FOUND');
    expect(testHooks.attemptCount({ op: 'sampleGone', callTag: 'gone' })).toBe(1);
  });

  it('QĐ-G2-1 lockVersionRow: 0 rows → NOT_FOUND; stale or greater version → VERSION_CONFLICT; nothing written', async () => {
    const loc = await insertLocation();
    const barber = await insertBarber(loc);
    await other.sql`UPDATE barber SET schedule_version = 5 WHERE id = ${barber}`;
    const before = await barberRow(barber);
    const attempt = (id: string, expected: number) =>
      runWriteTx(ctxA(), 'sampleVersion', (tx) =>
        withLocationLock(tx, loc, async () => {
          const current = await lockVersionRow(tx, 'barber', id, 'schedule_version', expected);
          await tx.sql`INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
                       VALUES (${barber}, 1, 540, 720)`;
          return bumpVersion(tx, 'barber', id, 'schedule_version', current);
        }),
      );
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await failure(attempt(missing, 5))).code).toBe('NOT_FOUND');
    for (const stale of [1, 4, 6, 2147483647]) {
      expect((await failure(attempt(barber, stale))).toResult()).toEqual({
        ok: false,
        code: 'VERSION_CONFLICT',
        status: 409,
        message: 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại',
      });
    }
    // Nothing written: version, updated_at and child rows unchanged.
    expect(await barberRow(barber)).toEqual(before);
    const shifts = await other.sql`SELECT 1 FROM shift_template WHERE barber_id = ${barber}`;
    expect(shifts).toHaveLength(0);

    // Correct version: written, version + 1.
    expect(await attempt(barber, 5)).toBe(6);
    expect((await barberRow(barber))!.schedule_version).toBe(6);
  });

  it('QĐ-G2-1 bumpVersion with a version that no longer matches → VERSION_CONFLICT (defence in depth)', async () => {
    const loc = await insertLocation();
    const before = await locationRow(loc);
    const error = await failure(
      runWriteTx(ctxA(), 'sampleBump', (tx) =>
        withLocationLock(tx, loc, () => bumpVersion(tx, 'location', loc, 'version', 7)),
      ),
    );
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(await locationRow(loc)).toEqual(before);
  });

  it('ADR-0002 Q2 lockServicesShared locks in ascending id order', async () => {
    const loc = await insertLocation();
    const [s1, s2, s3] = [
      await insertService(),
      await insertService(),
      await insertService(),
    ].sort();
    // An external transaction holds the middle service, so the call stops right there.
    const holder = await holdRowLock('service', s2!);
    let result: Promise<{ id: string; active: boolean }[]> | undefined;
    try {
      result = runWriteTx(ctxA({ callTag: 'order' }), 'sampleAssign', (tx) =>
        withLocationLock(tx, loc, () => lockServicesShared(tx, [s3!, s1!, s2!, s1!])),
      );
      await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.a] });

      // Probe with NOWAIT from another backend: s1 (lower id) is already locked by the call,
      // s3 (higher id) is not locked yet.
      const probeLock = (id: string) =>
        probe.sql.begin(async (tx) => {
          await tx`SELECT id FROM service WHERE id = ${id} FOR UPDATE NOWAIT`;
        });
      const lower = await probeLock(s1!).then(
        () => 'free',
        (e: unknown) => findPgError(e)?.code,
      );
      const higher = await probeLock(s3!).then(
        () => 'free',
        (e: unknown) => findPgError(e)?.code,
      );
      expect({ lower, higher }).toEqual({ lower: '55P03', higher: 'free' });
    } finally {
      await holder.release();
    }
    const rows = await result!;
    expect(rows.map((r) => r.id)).toEqual([s1, s2, s3]);
    expect(rows.every((r) => r.active)).toBe(true);
  });

  it('ADR-0002 Q2 lock order is enforced: no location lock after a service lock or row lock, services ascending', async () => {
    const loc = await insertLocation();
    const barber = await insertBarber(loc);
    const [s1, s2] = [await insertService(), await insertService()].sort();
    const violation = async (body: Parameters<typeof runWriteTx>[2]) => {
      const error = await failure(runWriteTx(ctxA(), 'sampleOrder', body));
      expect(error.code).toBe('INTERNAL_ERROR');
      expect(String((error.cause as Error).message)).toMatch(/lock order violation in sampleOrder/);
    };
    await violation((tx) =>
      withServiceLock(tx, s1!, () => withLocationLock(tx, loc, async () => 1)),
    );
    await violation(async (tx) => {
      await lockVersionRow(tx, 'barber', barber, 'version', 1);
      return withLocationLock(tx, loc, async () => 1);
    });
    await violation((tx) =>
      withLocationLock(tx, loc, async () => {
        await lockServicesShared(tx, [s2!]);
        return lockServicesShared(tx, [s1!]);
      }),
    );
    await violation((tx) =>
      withLocationLock(tx, loc, async () => {
        await lockVersionRow(tx, 'barber', barber, 'version', 1);
        return withServiceLock(tx, s1!, async () => 1);
      }),
    );
    // The allowed order works.
    await expect(
      runWriteTx(ctxA(), 'sampleOrder', (tx) =>
        withLocationLock(tx, loc, async () => {
          await lockServicesShared(tx, [s2!, s1!]);
          return lockVersionRow(tx, 'barber', barber, 'version', 1);
        }),
      ),
    ).resolves.toBe(1);
  });

  it('ADR-0002 Q2 lock_timeout comes from ctx (default DB_LOCK_TIMEOUT_MS = 3000 ms), statement_timeout is 5s, both local to the transaction', async () => {
    const settings = (ctx: WriteContext) =>
      runWriteTx(ctx, 'sampleSettings', async (tx) => {
        // pg_settings.setting is in milliseconds for both parameters.
        const [row] = await tx.sql<{ lockMs: number; statementMs: number; iso: string }[]>`
          SELECT (SELECT setting::int FROM pg_settings WHERE name = 'lock_timeout') AS "lockMs",
                 (SELECT setting::int FROM pg_settings WHERE name = 'statement_timeout')
                   AS "statementMs",
                 current_setting('transaction_isolation') AS iso`;
        return row!;
      });
    expect(await settings(ctxA({ lockTimeoutMs: 200 }))).toEqual({
      lockMs: 200,
      statementMs: 5000,
      iso: 'read committed',
    });
    // Without ctx.lockTimeoutMs: DB_LOCK_TIMEOUT_MS, whose default is 3000 ms (the environment is
    // not modified here, see "Cô lập dữ liệu test"; the default itself is unit-tested).
    expect(DEFAULT_LOCK_TIMEOUT_MS).toBe(3000);
    expect((await settings(ctxA())).lockMs).toBe(readLockTimeoutMs());
    // lock_timeout is always below statement_timeout, also at the largest accepted value.
    const largest = await settings(ctxA({ lockTimeoutMs: 4999 }));
    expect(largest.lockMs).toBe(4999);
    expect(largest.lockMs).toBeLessThan(largest.statementMs);
    // SET LOCAL: the session settings are back to the server defaults after the transaction.
    // Race side `a` runs service functions, so it has no session lock_timeout (B-59 narrowed,
    // owner 2026-12-09): '0' as in production.
    const [after] = await clients.a.sql<{ lock: string; statement: string }[]>`
      SELECT current_setting('lock_timeout') AS lock,
             current_setting('statement_timeout') AS statement`;
    expect(after).toEqual({ lock: '0', statement: '0' });
  });

  it('ADR-0002 Q2 / B-59 on a plain runtime client (ctx.db) lock_timeout is the ctx value inside runWriteTx and 0 outside, as in production', async () => {
    const runtime = probe; // db().client('runtime') with default options, like `runtime` elsewhere
    const outside = async () => {
      const [row] = await runtime.sql<{ lock: string }[]>`
        SELECT current_setting('lock_timeout') AS lock`;
      return row!.lock;
    };
    const inside = (ctx: WriteContext) =>
      runWriteTx(ctx, 'sampleRuntimeSettings', async (tx) => {
        const [row] = await tx.sql<{ lock: string; lockMs: number }[]>`
          SELECT current_setting('lock_timeout') AS lock,
                 (SELECT setting::int FROM pg_settings WHERE name = 'lock_timeout') AS "lockMs"`;
        return row!;
      });
    expect(await outside()).toBe('0');
    // Default: DB_LOCK_TIMEOUT_MS (3000 ms unless the environment overrides it).
    expect(DEFAULT_LOCK_TIMEOUT_MS).toBe(3000);
    const byDefault = await inside({ db: runtime });
    expect(byDefault.lockMs).toBe(readLockTimeoutMs());
    if (readLockTimeoutMs() === DEFAULT_LOCK_TIMEOUT_MS) expect(byDefault.lock).toBe('3s');
    expect(await outside()).toBe('0');
    expect(await inside({ db: runtime, lockTimeoutMs: 1234 })).toEqual({
      lock: '1234ms',
      lockMs: 1234,
    });
    expect(await outside()).toBe('0');
  });

  it('NFR-003 (2) todayVN at 2026-12-09T23:30Z is 2026-12-10', async () => {
    const today = (ctx: WriteContext, now?: Date) =>
      runWriteTx(ctx, 'sampleToday', (tx) => todayVN(tx, now));
    expect(await today(ctxA({ now: new Date('2026-12-09T23:30:00Z') }))).toBe('2026-12-10');
    expect(await today(ctxA(), new Date('2026-12-09T16:59:59Z'))).toBe('2026-12-09');
    expect(await today(ctxA(), new Date('2026-12-09T17:00:00Z'))).toBe('2026-12-10');
    // Without a test clock, the database clock is used.
    expect(await today(ctxA())).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('skipVersionCheck (QT-4, NFR-007 (c2) precondition at helper level)', () => {
  const sampleSave = (ctx: WriteContext, loc: string, barber: string, expected: number) =>
    runWriteTx(ctx, 'sampleSave', (tx) =>
      withLocationLock(tx, loc, async () => {
        const current = await lockVersionRow(tx, 'barber', barber, 'schedule_version', expected);
        const next = await bumpVersion(tx, 'barber', barber, 'schedule_version', expected);
        return { current, next };
      }),
    );

  it('QT-4 with skipVersionCheck on: no version comparison, no FOR UPDATE on the barber row, no version bump', async () => {
    const loc = await insertLocation();
    const barber = await insertBarber(loc);
    const before = await barberRow(barber);
    testHooks.enableSkipVersionCheck({ op: 'sampleSave' });
    const holder = await holdRowLock('barber', barber);
    try {
      // With the barber row held elsewhere and lock_timeout 300 ms, any lock on that row would
      // end in BUSY; the call succeeds, so it took none. The wrong expected version is ignored.
      await expect(sampleSave(ctxA({ lockTimeoutMs: 300 }), loc, barber, 999)).resolves.toEqual({
        current: 1,
        next: 999,
      });
    } finally {
      await holder.release();
    }
    expect(await barberRow(barber)).toEqual(before);
  });

  it('QT-4 with skipVersionCheck on: the location lock is still taken', async () => {
    const loc = await insertLocation();
    const barber = await insertBarber(loc);
    testHooks.enableSkipVersionCheck({ op: 'sampleSave' });
    const holder = await holdRowLock('location', loc);
    let call: Promise<unknown> | undefined;
    try {
      call = sampleSave(ctxA(), loc, barber, 999);
      const waiters = await waitForLockWait(clients.observer, 2000, { pids: [clients.pids.a] });
      expect(waiters[0]!.query).toMatch(/FROM location WHERE id = \$1 FOR UPDATE/);
    } finally {
      await holder.release();
    }
    await expect(call).resolves.toEqual({ current: 1, next: 999 });
  });

  it('TH-1 skipVersionCheck has no effect without TEST_HOOKS=1 (version still compared and bumped)', async () => {
    const loc = await insertLocation();
    const barber = await insertBarber(loc);
    testHooks.enableSkipVersionCheck({ op: 'sampleSave' });
    vi.stubEnv('TEST_HOOKS', '0');
    expect((await failure(sampleSave(ctxA(), loc, barber, 999))).code).toBe('VERSION_CONFLICT');
    await expect(sampleSave(ctxA(), loc, barber, 1)).resolves.toEqual({ current: 1, next: 2 });
    expect((await barberRow(barber))!.schedule_version).toBe(2);
  });
});
