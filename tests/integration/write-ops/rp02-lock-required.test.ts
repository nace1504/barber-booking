// T013, RP-2 / NFR-007 (1): every write op takes its lock (withLocationLock / withServiceLock /
// lockServicesShared) before writing. For each row of cases.ts with a lockTarget: an external
// client holds the target row; the call must be seen waiting on a lock (waitForLockWait), and
// must succeed once the row is released. Red when the call finishes without waiting.
//
// The holder uses FOR NO KEY UPDATE, not FOR UPDATE: it conflicts with every lock the helpers
// take (FOR UPDATE, FOR SHARE) but not with the FOR KEY SHARE of foreign-key checks, so a write
// that only references the location (e.g. an opening_hours row) without the lock is still caught.
// The last control case shows that with a FOR UPDATE holder such a write waits on its INSERT
// (the foreign-key check), which only the locking-statement check below still catches.
//
// The statement seen waiting must be a locking SELECT (FOR UPDATE / FOR NO KEY UPDATE /
// FOR SHARE): a write that forgets the lock but updates the target row itself would also wait,
// on its UPDATE, and must still be reported (review N4). A call that ends early with another
// error is reported as "failed early" with the original error as cause (review N3).
//
// It must also be the lock statement of the helper itself (withLocationLock / withServiceLock /
// lockServicesShared: exactly one of the constants LOCATION_LOCK_SQL / SERVICE_LOCK_SQL /
// SERVICES_SHARED_LOCK_SQL that tx.ts runs, R6-4), not another locking SELECT on the same row
// (T015): for the location.version ops the version row IS the location row, so lockVersionRow
// alone (withLocationLock forgotten) would also wait on a FOR UPDATE of that row.
// withLocationLock is still required: it runs the afterResolveBeforeLock hook (barrier of the
// race tests) and enforces the lock order.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { resolveAndAuthorize } from '../../../src/server/auth/resolve';
import { createWriteOpRegistry } from '../../../src/server/catalog/define-op';
import type { DbClient } from '../../../src/server/db/client';
import {
  LOCATION_LOCK_SQL,
  runWriteTx,
  SERVICE_LOCK_SQL,
  SERVICES_SHARED_LOCK_SQL,
  withLocationLock,
  type Tx,
  type WriteContext,
} from '../../../src/server/db/tx';
import { lockVersionRow } from '../../../src/server/db/version';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { TEST_SESSION_LOCK_TIMEOUT, useFreshDb } from '../helpers/db';
import { querySpy } from '../helpers/query-spy';
import { openRaceClients, waitForLockWait, type RaceClients } from '../helpers/race';
import {
  LOCK_EXEMPT_OPS,
  TEST_OWNER,
  WRITE_CASES,
  writeCase,
  type LockTarget,
  type WriteCase,
} from './cases';

const db = useFreshDb();
let clients: RaceClients;
/** Migrator client: fixtures and the external lock holder (not one of the race clients). */
let other: DbClient;

beforeAll(async () => {
  clients = await openRaceClients(db());
  other = db().client('migrator', { sessionLockTimeout: true });
});

afterEach(() => {
  testHooks.reset();
});

type HolderMode = 'FOR NO KEY UPDATE' | 'FOR UPDATE';

/**
 * Holds a row lock from `other` until release() is called. A failure before the lock is taken
 * (missing row, lock_timeout of `other`...) rejects `done` before `locked()`: it is thrown at once
 * instead of hanging until testTimeout (B-59).
 */
async function holdRow(target: LockTarget, mode: HolderMode) {
  let locked!: () => void;
  let release!: () => void;
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const done = other.sql.begin(async (tx) => {
    const rows =
      mode === 'FOR UPDATE'
        ? await tx`SELECT id FROM ${tx(target.table)} WHERE id = ${target.id} FOR UPDATE`
        : await tx`SELECT id FROM ${tx(target.table)} WHERE id = ${target.id} FOR NO KEY UPDATE`;
    if (rows.length !== 1) throw new Error(`lock target ${target.table} ${target.id} not found`);
    locked();
    await released;
  });
  await Promise.race([isLocked, done]);
  return {
    async release() {
      release();
      await done;
    },
  };
}

const WAIT_MS = 2000;

/** The lock statements of withLocationLock / withServiceLock / lockServicesShared / lockVersionRow. */
const LOCKING_SELECT_RE = /^\s*SELECT\b[\s\S]*\bFOR\s+(?:NO\s+KEY\s+UPDATE|UPDATE|SHARE)\b/i;

/**
 * The statement of the lock helper itself, per target table: the constants exported by
 * src/server/db/tx.ts and run verbatim there (R6-4), so this test never copies their SQL.
 */
const HELPER_LOCK_SQL: Record<LockTarget['table'], readonly string[]> = {
  location: [LOCATION_LOCK_SQL],
  service: [SERVICE_LOCK_SQL, SERVICES_SHARED_LOCK_SQL],
};
const LOCK_HELPER: Record<LockTarget['table'], string> = {
  location: 'withLocationLock',
  service: 'withServiceLock / lockServicesShared',
};

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code !== '') return code;
    if (error instanceof Error) return error.name;
  }
  return typeof error;
}

/**
 * Runs one row: holds its lockTarget, calls the op on race client A, and requires that A is seen
 * waiting on a lock before the call finishes; then releases and requires success.
 */
async function expectCallWaitsForLock(
  row: WriteCase,
  mode: HolderMode = 'FOR NO KEY UPDATE',
): Promise<void> {
  const name = row.op.writeOp.name;
  if (!row.lockTarget) throw new Error(`RP-2: ${name} has no lockTarget`);
  const fixture = await row.setup(other);
  const target = row.lockTarget(fixture);
  const holder = await holdRow(target, mode);
  const ctx: WriteContext = { db: clients.a, callTag: 'rp02' };
  const outcome = row.call(ctx, TEST_OWNER, row.validInput(fixture)).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  try {
    const waiting = waitForLockWait(clients.observer, WAIT_MS, { pids: [clients.pids.a] }).then(
      (waiters) => ({ waiters }),
      (error: unknown) => ({ timeout: error }),
    );
    const first = await Promise.race([waiting, outcome.then((done) => ({ done }))]);
    if ('done' in first) {
      await waiting; // let the poller stop before the next test
      if (!first.done.ok) {
        // Not a missing lock: the call failed for another reason (bad setup, validation...).
        throw new Error(
          `RP-2: ${name} failed early: ${errorCode(first.done.error)} ` +
            `(before waiting for the ${target.table} lock)`,
          { cause: first.done.error },
        );
      }
      throw new Error(
        `RP-2: ${name} finished without waiting for the ${target.table} lock ` +
          '(missing withLocationLock / withServiceLock?)',
      );
    }
    if ('timeout' in first) {
      throw new Error(
        `RP-2: ${name} was never seen waiting for the ${target.table} lock within ${WAIT_MS} ms`,
      );
    }
    expect(first.waiters, name).toHaveLength(1);
    const query = first.waiters[0]!.query ?? '';
    if (!LOCKING_SELECT_RE.test(query)) {
      throw new Error(
        `RP-2: ${name} waited on a non-locking statement, not on the ${target.table} lock ` +
          `(missing withLocationLock / withServiceLock?): ${query.replace(/\s+/g, ' ').trim()}`,
      );
    }
    const statement = query.replace(/\s+/g, ' ').trim();
    if (!HELPER_LOCK_SQL[target.table].includes(statement)) {
      throw new Error(
        `RP-2: ${name} waited on another locking statement, not on the lock of ` +
          `${LOCK_HELPER[target.table]} (missing ${LOCK_HELPER[target.table]}?): ${statement}`,
      );
    }
  } finally {
    await holder.release();
  }
  const result = await outcome;
  if (!result.ok) {
    throw new Error(`RP-2: ${name} failed after the ${target.table} lock was released`, {
      cause: result.error,
    });
  }
}

describe('B-59 / B-38 (2) only helper connections have a session lock_timeout', () => {
  it('B-59 SHOW lock_timeout is 5s on the helper connections (observer, `other`) and 0 on the clients that run service functions (a, b, runtime, querySpy), as in production', async () => {
    // Plain runtime client, opened like the shared `runtime` of the catalog files.
    const runtime = db().client('runtime');
    const spy = querySpy(db());
    const show = async (client: DbClient) => {
      const [row] = await client.sql<{ lock_timeout: string }[]>`SHOW lock_timeout`;
      return row!.lock_timeout;
    };
    const seen = {
      observer: await show(clients.observer),
      other: await show(other),
      a: await show(clients.a),
      b: await show(clients.b),
      runtime: await show(runtime),
      spy: await show(spy.client),
    };
    expect(seen).toEqual({
      observer: TEST_SESSION_LOCK_TIMEOUT,
      other: TEST_SESSION_LOCK_TIMEOUT,
      a: '0',
      b: '0',
      runtime: '0',
      spy: '0',
    });
    expect(TEST_SESSION_LOCK_TIMEOUT).toBe('5s');
  });

  it('B-59 holdRow fails fast with the original error when the target row does not exist', async () => {
    const started = Date.now();
    await expect(
      holdRow({ table: 'location', id: '00000000-0000-0000-0000-000000000000' }, 'FOR UPDATE'),
    ).rejects.toThrow('lock target location 00000000-0000-0000-0000-000000000000 not found');
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('RP-2 every write op waits for its lock (rp02-lock-required)', () => {
  it('every row without lockTarget is in the fixed exemption list (createLocation, createService)', () => {
    expect(LOCK_EXEMPT_OPS).toEqual(['createLocation', 'createService']);
    const missing = WRITE_CASES.filter(
      (row) => !row.lockTarget && !LOCK_EXEMPT_OPS.includes(row.op.writeOp.name),
    ).map((row) => row.op.writeOp.name);
    expect(missing).toEqual([]);
  });

  for (const row of WRITE_CASES.filter((r) => r.lockTarget)) {
    it(`RP-2 ${row.op.writeOp.name} waits for the lock of its target, then succeeds`, async () => {
      await expectCallWaitsForLock(row);
    });
  }
});

// Control cases: two fake ops (test-only registry) writing opening_hours for a location.
const fakes = createWriteOpRegistry();
type Fixture = { locationId: string };
type Input = { locationId: string };

async function writeHours(tx: Tx, locationId: string) {
  await tx.sql`
    INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
    VALUES (${locationId}, 1, 480, 1200)
    ON CONFLICT (location_id, weekday) DO UPDATE SET close_min = excluded.close_min`;
}

const fakeLocked = fakes.define(
  {
    name: 'rp02FakeLocked',
    action: 'setOpeningHours',
    versionUnit: 'location.schedule_version',
    kind: 'replace',
  },
  (ctx: WriteContext, actor: Actor | null, input: Input) =>
    runWriteTx(ctx, 'rp02FakeLocked', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        actor,
        'setOpeningHours',
        'location',
        input.locationId,
      );
      return withLocationLock(tx, target.id, async () => {
        await writeHours(tx, target.id);
        return 'ok';
      });
    }),
);

const fakeForgot = fakes.define(
  {
    name: 'rp02FakeForgotLock',
    action: 'setOpeningHours',
    versionUnit: 'location.schedule_version',
    kind: 'replace',
  },
  (ctx: WriteContext, actor: Actor | null, input: Input) =>
    runWriteTx(ctx, 'rp02FakeForgotLock', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        actor,
        'setOpeningHours',
        'location',
        input.locationId,
      );
      // Bug on purpose: no withLocationLock (RP-2).
      await writeHours(tx, target.id);
      return 'ok';
    }),
);

const fakeForgotUpdates = fakes.define(
  {
    name: 'rp02FakeForgotLockUpdatesRow',
    action: 'setOpeningHours',
    versionUnit: 'location.schedule_version',
    kind: 'replace',
  },
  (ctx: WriteContext, actor: Actor | null, input: Input) =>
    runWriteTx(ctx, 'rp02FakeForgotLockUpdatesRow', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        actor,
        'setOpeningHours',
        'location',
        input.locationId,
      );
      // Bug on purpose: no withLocationLock, but the final UPDATE of the location row itself
      // blocks on the holder (a lock wait that is not the lock step).
      await writeHours(tx, target.id);
      await tx.sql`
        UPDATE location SET schedule_version = schedule_version + 1 WHERE id = ${target.id}`;
      return 'ok';
    }),
);

const fakeVersionRowOnly = fakes.define(
  {
    name: 'rp02FakeVersionRowOnly',
    action: 'setOpeningHours',
    versionUnit: 'location.schedule_version',
    kind: 'replace',
  },
  (ctx: WriteContext, actor: Actor | null, input: Input) =>
    runWriteTx(ctx, 'rp02FakeVersionRowOnly', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        actor,
        'setOpeningHours',
        'location',
        input.locationId,
      );
      // Bug on purpose: no withLocationLock; lockVersionRow takes FOR UPDATE on the same
      // location row, a locking statement that is not the helper's (T015).
      await lockVersionRow(tx, 'location', target.id, 'schedule_version', 1);
      await writeHours(tx, target.id);
      return 'ok';
    }),
);

const fakeFailsEarly = fakes.define(
  {
    name: 'rp02FakeFailsEarly',
    action: 'setOpeningHours',
    versionUnit: 'location.schedule_version',
    kind: 'replace',
  },
  (ctx: WriteContext, actor: Actor | null, input: Input) =>
    runWriteTx(ctx, 'rp02FakeFailsEarly', async (tx) => {
      // Wrong target kind on purpose (a setup bug): the location id is not a barber → NOT_FOUND
      // before any lock.
      const target = await resolveAndAuthorize(
        tx,
        actor,
        'setOpeningHours',
        'barber',
        input.locationId,
      );
      return withLocationLock(tx, target.locationId!, async () => 'ok');
    }),
);

let fixtureCount = 0;

function fakeRow(op: typeof fakeLocked): WriteCase {
  return writeCase<Fixture, Input>({
    op,
    async setup(client) {
      fixtureCount += 1;
      const [row] = await client.sql<{ id: string }[]>`
        INSERT INTO location (name, address, phone)
        VALUES (${`RP-2 cơ sở ${fixtureCount} ${op.writeOp.name}`}, 'A', '0281234567')
        RETURNING id`;
      return { locationId: row!.id };
    },
    call: (ctx, actor, input) => op(ctx, actor, input),
    validInput: (f) => ({ locationId: f.locationId }),
    lockTarget: (f) => ({ table: 'location', id: f.locationId }),
    async snapshot(client, f) {
      const hours = await client.sql`
        SELECT weekday, open_min, close_min FROM opening_hours WHERE location_id = ${f.locationId}`;
      return { versions: {}, children: hours, auditEntries: 0, updatedAt: null };
    },
  });
}

describe('RP-2 control cases (fake ops)', () => {
  it('control: a fake op that takes withLocationLock passes the check', async () => {
    await expectCallWaitsForLock(fakeRow(fakeLocked));
  });

  it('control: a fake op that forgets withLocationLock is reported, naming the function', async () => {
    await expect(expectCallWaitsForLock(fakeRow(fakeForgot))).rejects.toThrow(
      'RP-2: rp02FakeForgotLock finished without waiting for the location lock',
    );
  });

  it('control (N4): a fake op that forgets the lock but updates the location row is reported, not taken for the lock wait', async () => {
    await expect(expectCallWaitsForLock(fakeRow(fakeForgotUpdates))).rejects.toThrow(
      /^RP-2: rp02FakeForgotLockUpdatesRow waited on a non-locking statement, not on the location lock .*: UPDATE location SET schedule_version/,
    );
  });

  it('control (T015): a fake op that forgets withLocationLock but locks the location row through lockVersionRow is reported', async () => {
    await expect(expectCallWaitsForLock(fakeRow(fakeVersionRowOnly))).rejects.toThrow(
      /^RP-2: rp02FakeVersionRowOnly waited on another locking statement, not on the lock of withLocationLock \(missing withLocationLock\?\): SELECT "schedule_version" AS v FROM "location"/,
    );
  });

  it('control (N3): a call that fails early for another reason is reported as such, with the original error as cause', async () => {
    const error = await expectCallWaitsForLock(fakeRow(fakeFailsEarly)).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error?.message).toBe(
      'RP-2: rp02FakeFailsEarly failed early: NOT_FOUND (before waiting for the location lock)',
    );
    expect(error?.message).not.toMatch(/missing withLocationLock/);
    expect(error?.cause).toBeInstanceOf(AppError);
    expect((error?.cause as AppError).code).toBe('NOT_FOUND');
  });

  it('control: with a FOR UPDATE holder the forgotten lock waits on the foreign-key check of its INSERT (a false green without the statement check), hence FOR NO KEY UPDATE', async () => {
    await expect(expectCallWaitsForLock(fakeRow(fakeForgot), 'FOR UPDATE')).rejects.toThrow(
      /^RP-2: rp02FakeForgotLock waited on a non-locking statement, not on the location lock .*: INSERT INTO opening_hours/,
    );
  });
});
