// Hand-written SQL migration runner (tasks GT-3, GT-4): applies migrations/NNNN_name.up.sql in order
// and reverts with the matching .down.sql, recording applied versions in schema_migrations.
//
// CLI: node scripts/migrate.mjs <up|down|status> [--all] [--local]
//   up       apply every pending migration
//   down     revert the latest applied migration (--all: revert every applied migration)
//   status   list applied and pending migrations
//   --local  allow the local Docker Compose default when DATABASE_MIGRATOR_URL is unset
//            (refused when NODE_ENV=production)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import postgres from 'postgres';

export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

// Same value as LOCAL_DEFAULT_URLS.DATABASE_MIGRATOR_URL in src/server/db/config.ts (checked by a
// unit test). Throwaway password for the local container only, not a secret.
export const LOCAL_MIGRATOR_URL =
  'postgres://app_migrator:local-dev-only@localhost:5432/barber_dev';

// Serializes concurrent runners on the same database.
const MIGRATION_LOCK_KEY = 7_340_001;

const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.(up|down)\.sql$/;

/**
 * Lists migrations in version order. Every version must have exactly one up and one down file.
 * @param {string} [dir]
 * @returns {{ version: string, name: string, upPath: string, downPath: string }[]}
 */
export function listMigrations(dir = DEFAULT_MIGRATIONS_DIR) {
  /** @type {Map<string, { version: string, name: string, upPath?: string, downPath?: string }>} */
  const byVersion = new Map();
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.sql')) continue;
    const match = FILE_PATTERN.exec(file);
    if (!match) throw new Error(`Invalid migration file name: ${file}`);
    const [, version, name, direction] = match;
    const entry = byVersion.get(version) ?? { version, name };
    if (entry.name !== name) throw new Error(`Migration ${version} has two different names`);
    const key = direction === 'up' ? 'upPath' : 'downPath';
    entry[key] = path.join(dir, file);
    byVersion.set(version, entry);
  }
  const migrations = [...byVersion.values()].sort((a, b) => a.version.localeCompare(b.version));
  for (const m of migrations) {
    if (!m.upPath || !m.downPath) {
      throw new Error(`Migration ${m.version}_${m.name} needs both .up.sql and .down.sql`);
    }
  }
  return /** @type {{ version: string, name: string, upPath: string, downPath: string }[]} */ (
    migrations
  );
}

/** @param {import('postgres').Sql | import('postgres').TransactionSql} sql */
async function ensureTable(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      name text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;
}

/**
 * @param {import('postgres').Sql} sql
 * @returns {Promise<string[]>}
 */
export async function appliedVersions(sql) {
  await ensureTable(sql);
  const rows = await sql`SELECT version FROM schema_migrations ORDER BY version`;
  return rows.map((r) => String(r.version));
}

/**
 * Runs one migration step in its own transaction while holding a transaction-scoped advisory
 * lock, so concurrent runners on the same database never apply the same file twice.
 * @param {import('postgres').Sql} sql
 * @param {(tx: import('postgres').TransactionSql, applied: string[]) => Promise<string | null>} step
 * @returns {Promise<string | null>} version handled, or null when there is nothing left to do
 */
async function lockedStep(sql, step) {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`;
    await ensureTable(tx);
    const rows = await tx`SELECT version FROM schema_migrations ORDER BY version`;
    return step(
      tx,
      rows.map((r) => String(r.version)),
    );
  });
}

/**
 * Applies pending migrations in version order, each in its own transaction.
 * @param {import('postgres').Sql} sql
 * @param {{ dir?: string }} [options]
 * @returns {Promise<string[]>} versions applied
 */
export async function migrateUp(sql, { dir = DEFAULT_MIGRATIONS_DIR } = {}) {
  const migrations = listMigrations(dir);
  const known = new Set(migrations.map((m) => m.version));
  const done = [];
  for (;;) {
    const version = await lockedStep(sql, async (tx, applied) => {
      const missing = applied.find((v) => !known.has(v));
      if (missing) throw new Error(`Applied migration ${missing} is missing on disk`);
      const next = migrations.find((m) => !applied.includes(m.version));
      if (!next) return null;
      await tx.unsafe(readFileSync(next.upPath, 'utf8'));
      await tx`INSERT INTO schema_migrations (version, name) VALUES (${next.version}, ${next.name})`;
      return next.version;
    });
    if (version === null) return done;
    done.push(version);
  }
}

/**
 * Reverts the latest applied migrations (newest first), each in its own transaction.
 * @param {import('postgres').Sql} sql
 * @param {{ dir?: string, steps?: number | 'all' }} [options]
 * @returns {Promise<string[]>} versions reverted
 */
export async function migrateDown(sql, { dir = DEFAULT_MIGRATIONS_DIR, steps = 1 } = {}) {
  const byVersion = new Map(listMigrations(dir).map((m) => [m.version, m]));
  const done = [];
  while (steps === 'all' || done.length < steps) {
    const version = await lockedStep(sql, async (tx, applied) => {
      const latest = applied.at(-1);
      if (latest === undefined) return null;
      const m = byVersion.get(latest);
      if (!m) throw new Error(`Applied migration ${latest} is missing on disk`);
      await tx.unsafe(readFileSync(m.downPath, 'utf8'));
      await tx`DELETE FROM schema_migrations WHERE version = ${latest}`;
      return latest;
    });
    if (version === null) break;
    done.push(version);
  }
  return done;
}

/**
 * Resolves the migrator URL without ever printing it.
 * @param {Record<string, string | undefined>} env
 * @param {{ local: boolean }} options
 */
export function resolveMigratorUrl(env, { local }) {
  const value = env.DATABASE_MIGRATOR_URL?.trim();
  if (value) return value;
  if (local && env.NODE_ENV !== 'production') return LOCAL_MIGRATOR_URL;
  throw new Error(
    'DATABASE_MIGRATOR_URL is not set. Set it, or pass --local to use the local Docker Compose ' +
      'database (not allowed when NODE_ENV=production).',
  );
}

const USAGE = 'Usage: node scripts/migrate.mjs <up|down|status> [--all] [--local]';

/** @param {string[]} argv */
async function main(argv) {
  const [command, ...flags] = argv;
  const unknown = flags.filter((f) => f !== '--all' && f !== '--local');
  if (!['up', 'down', 'status'].includes(command ?? '') || unknown.length > 0) {
    console.error(USAGE);
    return 2;
  }
  const url = resolveMigratorUrl(process.env, { local: flags.includes('--local') });
  const sql = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 10 });
  try {
    if (command === 'up') {
      const done = await migrateUp(sql);
      console.log(done.length ? `Applied: ${done.join(', ')}` : 'Nothing to apply.');
    } else if (command === 'down') {
      const done = await migrateDown(sql, { steps: flags.includes('--all') ? 'all' : 1 });
      console.log(done.length ? `Reverted: ${done.join(', ')}` : 'Nothing to revert.');
    } else {
      const applied = new Set(await appliedVersions(sql));
      for (const m of listMigrations()) {
        console.log(`${applied.has(m.version) ? 'applied' : 'pending'}  ${m.version}_${m.name}`);
      }
    }
    return 0;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      // Only the message: postgres.js errors never contain the connection string.
      console.error(`migrate: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
