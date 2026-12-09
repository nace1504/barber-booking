// Structured logger: one JSON object per line, sensitive fields redacted (TM-14).
// Never pass a request body; keys that look like credentials or personal data are replaced.
import { findPgError } from './db/errors';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFields = Readonly<Record<string, unknown>>;

export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY = /password|passwd|secret|token|cookie|authorization|phone|^customer|^body$/i;
const MAX_DEPTH = 6;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

/** A SQLSTATE is five characters, digits or upper-case letters (e.g. 23505, 55P03). */
const SQLSTATE = /^[0-9A-Z]{5}$/;

export type PgErrorFields = { sqlstate?: string; constraint?: string; table?: string };

/**
 * SQLSTATE, constraint and table of the first Postgres error in a cause chain (findPgError), the
 * only database details a log line may carry (TM-14, C1). Exposed here so that src/app, which must
 * not import src/server/db (B-49, Q5), can log them (runAction, T035a).
 */
export function pgErrorFields(error: unknown): PgErrorFields {
  const pg = findPgError(error);
  if (pg === undefined) return {};
  return { sqlstate: pg.code, constraint: pg.constraint_name, table: pg.table_name };
}

type ErrorFields = Error & { code?: unknown; constraint_name?: unknown; table_name?: unknown };

/** A Postgres error (postgres.js `PostgresError`, or anything carrying a SQLSTATE `code`). */
function isSqlStateError(e: ErrorFields): boolean {
  return e.name === 'PostgresError' || (typeof e.code === 'string' && SQLSTATE.test(e.code));
}

/**
 * Drizzle wraps driver errors in DrizzleQueryError (fields `query` and `params`; its name stays
 * "Error"), whose message is the SQL text with its parameters. Recognised by shape, so this module
 * does not load drizzle-orm (it is also used by the startup check).
 */
function isDrizzleQueryError(e: Error): boolean {
  const fields = e as Error & { query?: unknown };
  return typeof fields.query === 'string' && 'params' in e;
}

/**
 * Copies a value with sensitive keys replaced. Errors keep only name, message, code, constraint;
 * R2-G4 (TM-14): a Postgres error keeps only name, SQLSTATE, constraint and table (its message
 * and detail may hold input values) and a DrizzleQueryError keeps only its name. `cause` is never
 * written.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'bigint' ? value.toString() : value;
  }
  if (depth >= MAX_DEPTH) return '[Truncated]';
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    const e = value as ErrorFields;
    if (isSqlStateError(e)) {
      return redact(
        { name: e.name, code: e.code, constraint: e.constraint_name, table: e.table_name },
        depth + 1,
      );
    }
    if (isDrizzleQueryError(e)) return { name: 'DrizzleQueryError' };
    return redact(
      { name: e.name, message: e.message, code: e.code, constraint: e.constraint_name },
      depth + 1,
    );
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = isSensitiveKey(key) ? REDACTED : redact(item, depth + 1);
  }
  return out;
}

export type LogSink = (level: LogLevel, line: string) => void;

const defaultSink: LogSink = (level, line) => {
  if (level === 'error' || level === 'warn') process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
};

export type Logger = Record<LogLevel, (event: string, fields?: LogFields) => void>;

export function createLogger(sink: LogSink = defaultSink, now: () => Date = () => new Date()) {
  const write =
    (level: LogLevel) =>
    (event: string, fields: LogFields = {}): void => {
      const entry = { ...(redact(fields) as object), time: now().toISOString(), level, event };
      sink(level, JSON.stringify(entry));
    };
  const logger: Logger = {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
  };
  return logger;
}

export const log = createLogger();
