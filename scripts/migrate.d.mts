import type { Sql } from 'postgres';

export type Migration = { version: string; name: string; upPath: string; downPath: string };

export const DEFAULT_MIGRATIONS_DIR: string;
export const LOCAL_MIGRATOR_URL: string;
export const LOCAL_NODE_ENVS: string[];
export function listMigrations(dir?: string): Migration[];
export function appliedVersions(sql: Sql): Promise<string[]>;
export function migrateUp(sql: Sql, options?: { dir?: string }): Promise<string[]>;
export function migrateDown(
  sql: Sql,
  options?: { dir?: string; steps?: number | 'all' },
): Promise<string[]>;
export function resolveMigratorUrl(
  env: Record<string, string | undefined>,
  options: { local: boolean; assumedNodeEnv?: string },
): string;
