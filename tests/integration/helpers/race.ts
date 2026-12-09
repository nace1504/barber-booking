// Shared runner for concurrency tests (tasks.md "Quy ước test đồng thời" 1-8, T011b).
// - Two sides on two separate clients (`max: 1` each) plus an observer client; their backend
//   pids are checked to differ (rule 1).
// - Barrier with a deadline at the `afterResolveBeforeLock` hook (rule 2).
// - Optional delay (≤ 50 ms) at `betweenCheckAndWrite` / `betweenDeleteAndInsert` for the side
//   that reaches it first (rule 3).
// - Lock-wait evidence read from pg_stat_activity (rule 4).
// - runs() reads CONCURRENCY_RUNS: only 5 or 50, unset → 50 (rule 7, QT-3).
// Hooks are process-wide: every test file using this module must call testHooks.reset() in
// afterEach (rule 8, guarded by tests/unit/test-hooks-reset-guard.test.ts).
import type { Sql } from 'postgres';
import type { DbClient } from '../../../src/server/db/client';
import { testHooks, type HookName } from '../../../src/server/test-hooks';
import type { FreshDb, RoleName } from './db';

/** Allowed values of CONCURRENCY_RUNS (QT-3): default check.sh, then --full / CI. */
export const ALLOWED_RUNS = [5, 50] as const;

/**
 * Number of iterations of every "50x" test: CONCURRENCY_RUNS must be exactly "5" or "50";
 * unset means 50 (plain `npm test`). Any other value (including empty) is an error, so that a
 * typo can never silently lower the number of runs.
 */
export function runs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = env.CONCURRENCY_RUNS;
  if (raw === undefined) return 50;
  if (raw === '5') return 5;
  if (raw === '50') return 50;
  throw new Error(
    `CONCURRENCY_RUNS must be 5 or 50 (got ${JSON.stringify(raw)}); ` +
      'use bash scripts/check.sh (5) or bash scripts/check.sh --full (50).',
  );
}

export type Side = 'A' | 'B';
export const SIDES: readonly Side[] = ['A', 'B'];

export type RaceClients = {
  /** Client of side A; pass `callTag: 'A'` with it. */
  a: DbClient;
  /** Client of side B; pass `callTag: 'B'` with it. */
  b: DbClient;
  /** Third client that only observes pg_stat_activity / pg_locks (session lock_timeout 5s). */
  observer: DbClient;
  pids: { a: number; b: number; observer: number };
};

async function backendPid(sql: Sql): Promise<number> {
  const [row] = await sql<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
  return row!.pid;
}

/**
 * Opens the three clients (`max: 1` each) and checks the three backend pids are distinct. Only the
 * observer is a helper connection with a session lock_timeout (B-59); the sides `a` and `b` run
 * service functions and keep the production default 0 (helpers/db.ts).
 */
export async function openRaceClients(
  db: FreshDb,
  role: RoleName = 'runtime',
): Promise<RaceClients> {
  const a = db.client(role, { max: 1 });
  const b = db.client(role, { max: 1 });
  const observer = db.client(role, { max: 1, sessionLockTimeout: true });
  const pids = {
    a: await backendPid(a.sql),
    b: await backendPid(b.sql),
    observer: await backendPid(observer.sql),
  };
  if (new Set(Object.values(pids)).size !== 3) {
    throw new Error(`race clients share a backend: ${JSON.stringify(pids)}`);
  }
  return { a, b, observer, pids };
}

export type LockWaiter = { pid: number; waitEvent: string | null; query: string | null };

/** Sessions of the current database (other than the observer) waiting on a heavyweight lock. */
export async function lockWaiters(observer: Sql, pids?: readonly number[]): Promise<LockWaiter[]> {
  const rows = await observer<LockWaiter[]>`
    SELECT pid, wait_event AS "waitEvent", query
    FROM pg_stat_activity
    WHERE datname = current_database()
      AND pid <> pg_backend_pid()
      AND wait_event_type = 'Lock'`;
  return pids ? rows.filter((r) => pids.includes(r.pid)) : rows;
}

/**
 * Waits (bounded, by polling pg_stat_activity) until a session is blocked on a lock
 * (`wait_event_type = 'Lock'`), optionally one of `pids`. Returns the waiting sessions, or throws
 * a clear error when none waited within `timeoutMs`. This is how "T2 is blocked" is observed,
 * never inferred from elapsed time.
 */
export async function waitForLockWait(
  observer: DbClient | Sql,
  timeoutMs: number,
  options: { pids?: readonly number[] } = {},
): Promise<LockWaiter[]> {
  const sql = 'sql' in observer ? observer.sql : observer;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const waiters = await lockWaiters(sql, options.pids);
    if (waiters.length > 0) return waiters;
    if (Date.now() >= deadline) {
      const who = options.pids ? ` among pids ${options.pids.join(', ')}` : '';
      throw new Error(`waitForLockWait: no session waited on a lock${who} within ${timeoutMs} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Default barrier deadline (rule 2). */
export const BARRIER_TIMEOUT_MS = 2000;
/** Upper bound of the delay hook (rule 3). */
export const MAX_DELAY_MS = 50;

/**
 * Barrier for sides A and B: arrive(side) resolves once both sides arrived. If the other side
 * does not arrive within `timeoutMs`, the waiting side rejects with
 * "side X never reached barrier" instead of hanging.
 */
export function createBarrier(timeoutMs: number = BARRIER_TIMEOUT_MS) {
  const arrived = new Set<Side>();
  let release!: () => void;
  const allArrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    arrived: (): ReadonlySet<Side> => arrived,
    async arrive(side: Side): Promise<void> {
      arrived.add(side);
      if (arrived.size === SIDES.length) release();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const missing = SIDES.filter((s) => !arrived.has(s)).join(', ');
          reject(new Error(`side ${missing} never reached barrier within ${timeoutMs} ms`));
        }, timeoutMs);
      });
      try {
        await Promise.race([allArrived, timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

export type RaceResult<A, B> = {
  a: Settled<A>;
  b: Settled<B>;
  /** Sides that passed the barrier in this iteration (both, unless one failed before it). */
  passedBarrier: ReadonlySet<Side>;
  /** Side that got the delay (the first to reach the delay hook), if any. */
  delayed: Side | undefined;
  /** Whether the observer saw side A or B waiting on a lock during this iteration. */
  sawLockWait: boolean;
};

export type RaceOptions = {
  /** Only hooks of this write function take part (default: any function). */
  op?: string;
  barrierTimeoutMs?: number;
  /** Delay for the side that reaches this hook first (≤ 50 ms). */
  delay?: {
    hook: Extract<HookName, 'betweenCheckAndWrite' | 'betweenDeleteAndInsert'>;
    ms: number;
  };
};

type Iteration = {
  barrier: ReturnType<typeof createBarrier>;
  passed: Set<Side>;
  delayed: Side | undefined;
};

function isSide(tag: string | undefined): tag is Side {
  return tag === 'A' || tag === 'B';
}

/**
 * Registers the barrier (and delay) hooks once for the calling test and returns `run`, which
 * executes one iteration: both sides start together, meet at the barrier, and the observer
 * records whether one of them waited on a lock. Sides must pass `callTag: 'A'` / `'B'`.
 */
export function createRace(clients: RaceClients, options: RaceOptions = {}) {
  const { delay } = options;
  if (delay && (delay.ms <= 0 || delay.ms > MAX_DELAY_MS)) {
    throw new Error(`race delay must be between 1 and ${MAX_DELAY_MS} ms (got ${delay.ms})`);
  }
  const filter = options.op === undefined ? {} : { op: options.op };
  let current: Iteration | undefined;

  testHooks.register(
    'afterResolveBeforeLock',
    async ({ callTag }) => {
      if (!current || !isSide(callTag)) return;
      const iteration = current;
      await iteration.barrier.arrive(callTag);
      iteration.passed.add(callTag);
    },
    filter,
  );
  if (delay) {
    testHooks.register(
      delay.hook,
      async ({ callTag }) => {
        if (!current || !isSide(callTag) || current.delayed !== undefined) return;
        current.delayed = callTag;
        await new Promise((resolve) => setTimeout(resolve, delay.ms));
      },
      filter,
    );
  }

  return {
    async run<A, B>(
      sideA: (callTag: 'A') => Promise<A>,
      sideB: (callTag: 'B') => Promise<B>,
    ): Promise<RaceResult<A, B>> {
      if (current) throw new Error('race.run: an iteration is already running');
      const iteration: Iteration = {
        barrier: createBarrier(options.barrierTimeoutMs ?? BARRIER_TIMEOUT_MS),
        passed: new Set(),
        delayed: undefined,
      };
      current = iteration;
      let done = false;
      let sawLockWait = false;
      const pids = [clients.pids.a, clients.pids.b];
      const watch = (async () => {
        while (!done) {
          if ((await lockWaiters(clients.observer.sql, pids)).length > 0) sawLockWait = true;
          await new Promise((resolve) => setTimeout(resolve, 2));
        }
      })();
      const settle = <T>(p: Promise<T>): Promise<Settled<T>> =>
        p.then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        );
      try {
        const [a, b] = await Promise.all([settle(sideA('A')), settle(sideB('B'))]);
        return { a, b, passedBarrier: iteration.passed, delayed: iteration.delayed, sawLockWait };
      } finally {
        done = true;
        await watch;
        current = undefined;
      }
    },
  };
}

/** Rule 4: at least one iteration must have shown a side waiting on a lock. */
export function assertSawLockWait(results: readonly { sawLockWait: boolean }[]): void {
  if (!results.some((r) => r.sawLockWait)) {
    throw new Error(
      `no iteration out of ${results.length} observed a side waiting on a lock: ` +
        'the test did not create a real race',
    );
  }
}

/** Rule 2/4: every iteration must have had both sides pass the barrier. */
export function assertBothPassedBarrier(results: readonly { passedBarrier: ReadonlySet<Side> }[]) {
  results.forEach((r, i) => {
    if (r.passedBarrier.size !== SIDES.length) {
      throw new Error(`iteration ${i + 1}: only ${[...r.passedBarrier].join(', ')} passed barrier`);
    }
  });
}
