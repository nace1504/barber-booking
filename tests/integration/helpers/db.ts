// Per-file isolated databases for integration tests (T004, GT-8).
// freshDb() clones the migrated template created by global-setup.ts; clients connect as the
// application roles, never as the admin.
import { randomBytes } from 'node:crypto';
import type { Sql } from 'postgres';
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

export type RoleName = 'runtime' | 'migrator';
const ROLE: Record<RoleName, AppRole> = { runtime: 'app_runtime', migrator: 'app_migrator' };

export type FreshDb = {
  name: string;
  /** Opens a new client (default pool size 1, i.e. one backend) as the given role. */
  client(role: RoleName, options?: { max?: number }): DbClient;
  /** Closes every client of this database and drops it (`WITH (FORCE)`). */
  drop(): Promise<void>;
};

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
      const client = createDbClient(roleUrl(base, ROLE[role], name), {
        max,
        applicationName: 'bb-test',
      });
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
