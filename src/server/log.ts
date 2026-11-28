// Structured logger: one JSON object per line, sensitive fields redacted (TM-14).
// Never pass a request body; keys that look like credentials or personal data are replaced.

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFields = Readonly<Record<string, unknown>>;

export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY = /password|passwd|secret|token|cookie|authorization|phone|^customer|^body$/i;
const MAX_DEPTH = 6;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

/** Copies a value with sensitive keys replaced; Errors keep only name, message, code, constraint. */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'bigint' ? value.toString() : value;
  }
  if (depth >= MAX_DEPTH) return '[Truncated]';
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    const e = value as Error & { code?: unknown; constraint_name?: unknown };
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
