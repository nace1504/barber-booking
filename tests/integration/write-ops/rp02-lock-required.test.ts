// T013, RP-2 / NFR-007 (1): every write op takes its lock (withLocationLock / withServiceLock /
// lockServicesShared) before writing. For each row of cases.ts with a lockTarget: an external
// client holds the target row; the call must be seen waiting on a lock (waitForLockWait), and
// must succeed once the row is released. Red when the call finishes without waiting.
//
// The holder uses FOR NO KEY UPDATE, not FOR UPDATE: it conflicts with every lock the helpers
// take (FOR UPDATE, FOR SHARE) but not with the FOR KEY SHARE of foreign-key checks, so a write
// that only references the location (e.g. an opening_hours row) without the lock is still caught.
// The last control case shows that a FOR UPDATE holder would miss it.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { resolveAndAuthorize } from '../../../src/server/auth/resolve';
import { createWriteOpRegistry } from '../../../src/server/catalog/define-op';
import type { DbClient } from '../../../src/server/db/client';
import {
  runWriteTx,
  withLocationLock,
  type Tx,
  type WriteContext,
} from '../../../src/server/db/tx';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { openRaceClients, waitForLockWait, type RaceClients } from '../helpers/race';
import {
  LOCK_EXEMPT_OPS,
  TEST_OWNER,
  WRITE_CASES,
  writeCase,
  type LockTarget,
  type WriteCase,
} from './cases';

export { LOCK_EXEMPT_OPS };

const db = useFreshDb();
let clients: RaceClients;
/** Migrator client: fixtures and the external lock holder (not one of the race clients). */
let other: DbClient;

beforeAll(async () => {
  clients = await openRaceClients(db());
  other = db().client('migrator');
});

afterEach(() => {
  testHooks.reset();
});

type HolderMode = 'FOR NO KEY UPDATE' | 'FOR UPDATE';

/** Holds a row lock from `other` until release() is called. */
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
  await isLocked;
  return {
    async release() {
      release();
      await done;
    },
  };
}

const WAIT_MS = 2000;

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

describe('RP-2 every write op waits for its lock (rp02-lock-required)', () => {
  it('every row without lockTarget is in the fixed exemption list (only createLocation)', () => {
    expect(LOCK_EXEMPT_OPS).toEqual(['createLocation']);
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

  it('control: with a FOR UPDATE holder the forgotten lock would go unnoticed (foreign-key check waits), hence FOR NO KEY UPDATE', async () => {
    await expect(
      expectCallWaitsForLock(fakeRow(fakeForgot), 'FOR UPDATE'),
    ).resolves.toBeUndefined();
  });
});
