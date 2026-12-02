// Schema helpers for migration tests (T005-T007): a comparable snapshot of the public schema,
// the down/up round trip of one migration, the check that src/server/db/schema.ts matches the
// SQL, and assertions on PostgreSQL errors.
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import type { Sql } from 'postgres';
import { expect } from 'vitest';
import { appliedVersions, migrateDown, migrateUp } from '../../../scripts/migrate.mjs';

export type SchemaSnapshot = Record<string, string[]>;

/** Everything a migration can create or grant in the public schema, as sorted text lines. */
export async function schemaSnapshot(sql: Sql): Promise<SchemaSnapshot> {
  const lines = async (query: Promise<readonly { line: unknown }[]>) =>
    (await query).map((r) => String(r.line)).sort();
  return {
    relations: await lines(sql`
      SELECT c.relname || ' ' || c.relkind::text AS line FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'`),
    columns: await lines(sql`
      SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
        || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
        || ' ' || a.attgenerated::text || a.attidentity::text
        || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS line
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped`),
    constraints: await lines(sql`
      SELECT c.conrelid::regclass::text || ' ' || c.conname || ' ' || pg_get_constraintdef(c.oid) AS line
      FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE n.nspname = 'public'`),
    indexes: await lines(sql`
      SELECT indexdef AS line FROM pg_indexes WHERE schemaname = 'public'`),
    triggers: await lines(sql`
      SELECT pg_get_triggerdef(t.oid) AS line FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND NOT t.tgisinternal`),
    functions: await lines(sql`
      SELECT p.proname || ' ' || md5(pg_get_functiondef(p.oid)) AS line FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prokind = 'f'
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`),
    extensions: await lines(sql`SELECT extname AS line FROM pg_extension`),
    grants: await lines(sql`
      SELECT grantee || ' ' || table_name || ' ' || privilege_type AS line
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('app_runtime', 'PUBLIC')`),
    schemaAcl: await lines(sql`
      SELECT coalesce(nspacl::text, '') AS line FROM pg_namespace WHERE nspname = 'public'`),
  };
}

/** Reverts every applied migration from `version` on, so that the latest applied is below it. */
async function downTo(sql: Sql, version: string): Promise<string[]> {
  const steps = (await appliedVersions(sql)).filter((v) => v >= version).length;
  return steps > 0 ? migrateDown(sql, { steps }) : [];
}

/**
 * Checks migration `version` on a fully migrated database: down then up then down then up gives
 * the same schema each time, and down really removes what up created (the schema below differs).
 * Leaves the database fully migrated.
 */
export async function expectDownUpRoundTrip(
  sql: Sql,
  version: string,
  created: { relations?: string[]; functions?: string[]; extensions?: string[] } = {},
): Promise<void> {
  expect(await migrateUp(sql)).toEqual([]);
  const full = await schemaSnapshot(sql);

  const reverted = await downTo(sql, version);
  expect(reverted.at(-1)).toBe(version);
  const below = await schemaSnapshot(sql);
  expect(below).not.toEqual(full);
  // Objects created by this migration exist when applied and are gone after its down script.
  const names = (lines: string[]) => lines.map((l) => l.split(' ')[0]);
  for (const [kind, expected] of [
    ['relations', created.relations],
    ['functions', created.functions],
    ['extensions', created.extensions],
  ] as const) {
    for (const name of expected ?? []) {
      expect(names(full[kind] ?? []), `${kind} after up`).toContain(name);
      expect(names(below[kind] ?? []), `${kind} after down`).not.toContain(name);
    }
  }

  expect(await migrateUp(sql)).toEqual([...reverted].reverse());
  expect(await schemaSnapshot(sql)).toEqual(full);
  await downTo(sql, version);
  expect(await schemaSnapshot(sql)).toEqual(below);
  await migrateUp(sql);
  expect(await schemaSnapshot(sql)).toEqual(full);
}

const DRIZZLE_TO_PG: [RegExp, string][] = [[/^varchar\((\d+)\)$/, 'character varying($1)']];

function pgType(drizzleType: string): string {
  for (const [pattern, replacement] of DRIZZLE_TO_PG) {
    if (pattern.test(drizzleType)) return drizzleType.replace(pattern, replacement);
  }
  return drizzleType;
}

/**
 * Every table of src/server/db/schema.ts exists with exactly the same columns (name, type,
 * NOT NULL) and the same named primary key, unique, foreign key and check constraints and
 * indexes. EXCLUDE constraints and triggers cannot be declared in Drizzle and are not compared.
 */
export async function expectSchemaMatchesDrizzle(
  sql: Sql,
  tables: Record<string, PgTable>,
): Promise<void> {
  for (const table of Object.values(tables)) {
    const config = getTableConfig(table);
    const declaredColumns = config.columns
      .map((c) => `${c.name} ${pgType(c.getSQLType())}${c.notNull ? ' not null' : ''}`)
      .sort();
    const dbColumns = (
      await sql`
        SELECT a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
          || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END AS line
        FROM pg_attribute a
        WHERE a.attrelid = ${`public.${config.name}`}::regclass AND a.attnum > 0
          AND NOT a.attisdropped`
    )
      .map((r) => String(r.line))
      .sort();
    expect(dbColumns, `columns of ${config.name}`).toEqual(declaredColumns);

    const declaredConstraints = [
      ...config.primaryKeys.map((c) => `p ${c.getName()}`),
      ...config.uniqueConstraints.map((c) => `u ${c.getName()}`),
      ...config.foreignKeys.map((c) => `f ${c.getName()}`),
      ...config.checks.map((c) => `c ${c.name}`),
    ].sort();
    const dbConstraints = (
      await sql`
        SELECT contype::text || ' ' || conname AS line FROM pg_constraint
        WHERE conrelid = ${`public.${config.name}`}::regclass AND contype IN ('p', 'u', 'f', 'c')`
    )
      .map((r) => String(r.line))
      .sort();
    expect(dbConstraints, `constraints of ${config.name}`).toEqual(declaredConstraints);

    const declaredIndexes = config.indexes.map((i) => String(i.config.name)).sort();
    const dbIndexes = (
      await sql`
        SELECT i.relname AS line FROM pg_index x
        JOIN pg_class i ON i.oid = x.indexrelid
        WHERE x.indrelid = ${`public.${config.name}`}::regclass
          AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid)`
    )
      .map((r) => String(r.line))
      .sort();
    expect(dbIndexes, `indexes of ${config.name}`).toEqual(declaredIndexes);
  }
}

/** Expects a PostgreSQL error with the given SQLSTATE and, if given, constraint name. */
export async function expectPgError(
  action: Promise<unknown>,
  code: string,
  constraint?: string,
): Promise<void> {
  const error: unknown = await action.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, `expected SQLSTATE ${code}`).toBeDefined();
  const pg = error as { code?: string; constraint_name?: string; message?: string };
  expect({
    code: pg.code,
    constraint: constraint === undefined ? undefined : pg.constraint_name,
  }).toEqual({ code, constraint });
}
