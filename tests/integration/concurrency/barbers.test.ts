// T019, NFR-007 (1) and VC-5 (a) for barbers, by the concurrency conventions of tasks.md
// ("Quy ước test đồng thời" 1-8): two sides on two clients (`max: 1` each) plus an observer,
// a barrier at afterResolveBeforeLock, a 50 ms delay at betweenCheckAndWrite for the side that
// gets the lock first, lock-wait evidence, the exact error of the loser, fresh data and an
// invariant query on every iteration, runs() iterations (5 by default, 50 with --full / CI).
//
// Note (tasks.md T019): the duplicate-name and delete-location ↔ add-barber cases are also held
// by UNIQUE / the RESTRICT foreign key without any lock, so they check the constraints and the
// error mapping under concurrency; the evidence that createBarber takes its lock is
// rp02-lock-required (write-ops/).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createBarber, deleteLocation, renameBarber } from '../../../src/server/catalog/index';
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
  other = db().client('migrator');
});

afterEach(() => {
  testHooks.reset();
});

const N = runs();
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
    const wins = { delete: 0, create: 0 };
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
        wins.delete += 1;
        // Not "phải xóa thợ trước" and not a raw 23503: the location lock found no row.
        expectAppError(r.b, 'NOT_FOUND', 'Dữ liệu không còn tồn tại, vui lòng tải lại', where);
        expect([location!.n, barbers!.n], where).toEqual([0, 0]);
      } else {
        wins.create += 1;
        expectAppError(r.a, 'RULE_VIOLATION', DB_MESSAGES.deleteBarbersFirst, where);
        expect([location!.n, barbers!.n], where).toEqual([1, 1]);
      }
      expect(await barbersOfDeletedLocation(other.sql), where).toEqual([]);
    }
    expect(wins.delete + wins.create).toBe(N);
    checkEvidence(results);
  });
});
