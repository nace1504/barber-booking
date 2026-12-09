// Per-file isolated databases for integration tests (T004, GT-8).
// freshDb() clones the migrated template created by global-setup.ts; clients connect as the
// application roles, never as the admin.
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Options, type Sql } from 'postgres';
import { afterAll, beforeAll, inject } from 'vitest';
import { createDbClient, type DbClient } from '../../../src/server/db/client';
import {
  adminUrl,
  connectAdmin,
  dropDatabase,
  roleUrl,
  TEST_DB_PREFIX,
  type AppRole,
} from '../global-setup';

/**
 * Upper bound of connections one worker may hold at once (admin pool + every open client).
 * With `maxWorkers` of the integration project this bounds the whole suite below
 * `max_connections` (checked by db-setup.test.ts).
 */
export const PER_WORKER_CONNECTION_LIMIT = 12;

// Serializes CREATE DATABASE ... TEMPLATE across workers (session advisory lock on the admin DB).
const CLONE_LOCK_KEY = 7_340_002;

let openConnections = 0;
let adminPool: Promise<Sql> | undefined;
let adminUsers = 0;

function reserveConnections(count: number): void {
  if (openConnections + count > PER_WORKER_CONNECTION_LIMIT) {
    throw new Error(
      `Test connection budget exceeded: ${openConnections + count} > ` +
        `${PER_WORKER_CONNECTION_LIMIT} per worker. Close clients or lower their pool size.`,
    );
  }
  openConnections += count;
}

function releaseConnections(count: number): void {
  openConnections -= count;
}

/** Connections currently counted against this worker's budget. */
export function openConnectionCount(): number {
  return openConnections;
}

async function acquireAdmin(): Promise<Sql> {
  adminUsers += 1;
  if (!adminPool) {
    reserveConnections(1);
    adminPool = connectAdmin(adminUrl(), 1).catch((error: unknown) => {
      releaseConnections(1);
      adminPool = undefined;
      throw error;
    });
  }
  try {
    return await adminPool;
  } catch (error) {
    adminUsers -= 1;
    throw error;
  }
}

async function releaseAdmin(): Promise<void> {
  adminUsers -= 1;
  if (adminUsers > 0 || !adminPool) return;
  const pool = adminPool;
  adminPool = undefined;
  await (await pool).end({ timeout: 5 });
  releaseConnections(1);
}

/** Runs a callback with the admin pool (for tests that inspect pg_database or the server). */
export async function withAdmin<T>(fn: (admin: Sql) => Promise<T>): Promise<T> {
  const admin = await acquireAdmin();
  try {
    return await fn(admin);
  } finally {
    await releaseAdmin();
  }
}

/**
 * Session `lock_timeout` of helper connections only (B-38 (2), B-59, narrowed by the owner on
 * 2026-12-09): clients opened with `{ sessionLockTimeout: true }` (race observer, fixture /
 * lock-holder `other`, VC-11 holder...) fail after 5 s on a row left locked by a stray
 * transaction instead of waiting forever (check.sh has no hard timeout). It is a startup
 * parameter (URL query, passed through by postgres.js), so it is in force before the first
 * statement.
 * Clients that run service functions (race sides `a` / `b`, shared `runtime`, anything passed as
 * `ctx.db`) keep the production default `lock_timeout = 0`: only the SET LOCAL of runWriteTx
 * (3 s by default, or ctx.lockTimeoutMs) bounds their lock waits, exactly as in production
 * (tests/integration/db/tx.test.ts, ADR-0002 Q2). Raw SQL a test sends on such a client outside
 * runWriteTx must set its own `SET LOCAL lock_timeout` when it can meet a held lock.
 * Not applied to the admin pool: it waits on purpose for the advisory clone lock.
 */
export const TEST_SESSION_LOCK_TIMEOUT = '5s';

/** Adds the session lock_timeout to a role URL (connection parameter, see above). */
function withSessionLockTimeout(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set('lock_timeout', TEST_SESSION_LOCK_TIMEOUT);
  return parsed.toString();
}

export type RoleName = 'runtime' | 'migrator';
const ROLE: Record<RoleName, AppRole> = { runtime: 'app_runtime', migrator: 'app_migrator' };

/** Called for every statement a client sends (postgres.js `debug`, used by query-spy.ts). */
export type QueryListener = NonNullable<Exclude<Options<never>['debug'], boolean>>;

export type ClientOptions = {
  max?: number;
  debug?: QueryListener;
  /**
   * Helper connection (observer, fixture / lock holder): session `lock_timeout` =
   * TEST_SESSION_LOCK_TIMEOUT. Default false: never set it on a client that runs service
   * functions (it would differ from production, where the session value is 0).
   */
  sessionLockTimeout?: boolean;
};

export type FreshDb = {
  name: string;
  /**
   * Opens a new client (default pool size 1, i.e. one backend) as the given role. Session
   * `lock_timeout` stays at the server default 0 unless `sessionLockTimeout` is true.
   */
  client(role: RoleName, options?: ClientOptions): DbClient;
  /** Closes every client of this database and drops it (`WITH (FORCE)`). */
  drop(): Promise<void>;
};

/** Same settings as createDbClient, plus a listener that sees every statement sent. */
function debugClient(url: string, max: number, debug: QueryListener): DbClient {
  const sql = postgres(url, {
    max,
    onnotice: () => {},
    connection: { application_name: 'bb-test' },
    debug,
  });
  return { sql, db: drizzle(sql) };
}

/** Creates a database cloned from the migrated template. Call drop() when done. */
export async function freshDb(): Promise<FreshDb> {
  const name = `${TEST_DB_PREFIX}${inject('dbRunId')}_${randomBytes(5).toString('hex')}`;
  const template = inject('dbTemplate');
  const admin = await acquireAdmin();
  try {
    const conn = await admin.reserve();
    try {
      await conn`SELECT pg_advisory_lock(${CLONE_LOCK_KEY})`;
      try {
        await conn.unsafe(`CREATE DATABASE ${name} TEMPLATE ${template} OWNER app_migrator`);
      } finally {
        await conn`SELECT pg_advisory_unlock(${CLONE_LOCK_KEY})`;
      }
    } finally {
      conn.release();
    }
  } catch (error) {
    await releaseAdmin();
    throw error;
  }

  const clients: { client: DbClient; max: number }[] = [];
  let dropped = false;
  const base = adminUrl();

  return {
    name,
    client(role, options = {}) {
      if (dropped) throw new Error(`Database ${name} was already dropped`);
      const max = options.max ?? 1;
      reserveConnections(max);
      const plain = roleUrl(base, ROLE[role], name);
      const url = options.sessionLockTimeout ? withSessionLockTimeout(plain) : plain;
      const client = options.debug
        ? debugClient(url, max, options.debug)
        : createDbClient(url, { max, applicationName: 'bb-test' });
      clients.push({ client, max });
      return client;
    },
    async drop() {
      if (dropped) return;
      dropped = true;
      try {
        for (const { client, max } of clients.splice(0)) {
          await client.sql.end({ timeout: 5 });
          releaseConnections(max);
        }
        await dropDatabase(admin, name);
      } finally {
        await releaseAdmin();
      }
    },
  };
}

/** Registers beforeAll/afterAll for one isolated database per test file. */
export function useFreshDb(): () => FreshDb {
  let db: FreshDb | undefined;
  beforeAll(async () => {
    db = await freshDb();
  });
  afterAll(async () => {
    await db?.drop();
  });
  return () => {
    if (!db) throw new Error('useFreshDb(): database is not ready (use it inside tests)');
    return db;
  };
}
