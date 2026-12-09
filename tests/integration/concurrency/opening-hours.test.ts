// T022, VC-5 (b): two setOpeningHours with the same location.schedule_version, by the concurrency
// conventions of tasks.md ("Quy ước test đồng thời" 1-8): two sides on two clients (`max: 1`
// each) plus an observer, a barrier at afterResolveBeforeLock, a 50 ms delay at
// betweenCheckAndWrite for the side that gets the lock first, lock-wait evidence, the exact error
// of the loser, fresh data and an invariant query on every iteration, runs() iterations (5 by
// default, 50 with --full / CI). The two sides write different states of the same weekday (a
// range and "closed"), so the final row tells which one won and that they were not mixed.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setOpeningHours } from '../../../src/server/catalog/index';
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { shiftsOutsideOpeningHours } from '../helpers/invariants';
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
import { insertLocationWithHoursFixture, TEST_OWNER } from '../write-ops/cases';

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

describe('VC-5 (b) opening hours under concurrency', () => {
  it(`VC-5 (b) 50x setOpeningHours x2 same version (${N} runs) → one ok, one 409 VERSION_CONFLICT, version +1, final = winner`, async () => {
    const race = createRace(clients, { op: 'setOpeningHours', delay: DELAY });
    const results: RaceResult<unknown, unknown>[] = [];
    for (let i = 0; i < N; i += 1) {
      const { locationId } = await insertLocationWithHoursFixture(other);
      const r = await race.run(
        (callTag) =>
          setOpeningHours(
            TEST_OWNER,
            {
              locationId,
              weekday: 1,
              closed: false,
              open: '09:00',
              close: '20:00',
              expectedVersion: 1,
            },
            { db: clients.a, callTag },
          ),
        (callTag) =>
          setOpeningHours(
            TEST_OWNER,
            { locationId, weekday: 1, closed: true, expectedVersion: 1 },
            { db: clients.b, callTag },
          ),
      );
      results.push(r);
      const where = `run ${i + 1}`;
      expect([r.a.ok, r.b.ok].filter(Boolean), where).toHaveLength(1);
      const winner = r.a.ok ? r.a : r.b;
      expect(winner, where).toEqual({ ok: true, value: { ok: true, newVersion: 2 } });
      expectAppError(r.a.ok ? r.b : r.a, 'VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE, where);
      const [versions] = await other.sql<{ version: number; schedule_version: number }[]>`
        SELECT version, schedule_version FROM location WHERE id = ${locationId}`;
      expect(versions, where).toEqual({ version: 1, schedule_version: 2 });
      const rows = await other.sql<{ weekday: number; open_min: number; close_min: number }[]>`
        SELECT weekday, open_min, close_min FROM opening_hours WHERE location_id = ${locationId}`;
      expect(rows, where).toEqual(r.a.ok ? [{ weekday: 1, open_min: 540, close_min: 1200 }] : []);
      expect(await shiftsOutsideOpeningHours(other.sql), where).toEqual([]);
    }
    expect(results).toHaveLength(N);
    expect(clients.pids.a).not.toBe(clients.pids.b);
    assertBothPassedBarrier(results);
    assertSawLockWait(results);
  });
});
