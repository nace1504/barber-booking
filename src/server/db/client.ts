import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { readDbConfig } from './config';

export type DbClient = {
  /** Raw postgres.js client (tagged templates, transactions). */
  sql: Sql;
  /** Drizzle query builder on the same pool. */
  db: PostgresJsDatabase;
};

export type DbClientOptions = {
  /** Pool size; tests use 1 so that each client maps to exactly one backend. */
  max?: number;
  applicationName?: string;
};

/** Creates a lazy client: no connection is opened until the first query. */
export function createDbClient(url: string, options: DbClientOptions = {}): DbClient {
  const sql = postgres(url, {
    max: options.max ?? 10,
    onnotice: () => {},
    connection: { application_name: options.applicationName ?? 'barber-booking' },
  });
  return { sql, db: drizzle(sql) };
}

let shared: DbClient | undefined;

/** Shared runtime client for the app, configured from `DATABASE_URL`. */
export function getDbClient(): DbClient {
  shared ??= createDbClient(readDbConfig().url);
  return shared;
}

export async function closeDbClient(): Promise<void> {
  const current = shared;
  shared = undefined;
  await current?.sql.end({ timeout: 5 });
}
