// T009: structured logger with redaction (TM-14).
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { REDACTED, createLogger, type LogLevel } from '../../src/server/log';

function capture() {
  const lines: { level: LogLevel; line: string }[] = [];
  const logger = createLogger(
    (level, line) => lines.push({ level, line }),
    () => new Date('2026-12-01T03:15:00Z'),
  );
  return { logger, lines };
}

describe('log', () => {
  it('TM-14 logger redacts phone, password, cookie and customer_* keys', () => {
    const { logger, lines } = capture();
    logger.info('location.created', {
      locationId: 'loc-1',
      phone: '0901234567',
      password: 'p@ss',
      cookie: 'sid=abc',
      headers: { authorization: 'Bearer xyz', Cookie: 'sid=def', 'x-request-id': 'r1' },
      customer_name: 'Nguyễn Văn A',
      customer_phone: '0912345678',
      nested: [{ customerPhone: '0987654321', ok: true }],
      body: { anything: 'request body is never logged' },
    });
    expect(lines).toHaveLength(1);
    const { line } = lines[0]!;
    expect(line).not.toMatch(/\n/);
    for (const secret of [
      '0901234567',
      'p@ss',
      'sid=',
      'Bearer',
      'Nguyễn',
      '0912345678',
      '0987654321',
      'request body',
    ]) {
      expect(line, secret).not.toContain(secret);
    }
    expect(JSON.parse(line)).toEqual({
      time: '2026-12-01T03:15:00.000Z',
      level: 'info',
      event: 'location.created',
      locationId: 'loc-1',
      phone: REDACTED,
      password: REDACTED,
      cookie: REDACTED,
      headers: { authorization: REDACTED, Cookie: REDACTED, 'x-request-id': 'r1' },
      customer_name: REDACTED,
      customer_phone: REDACTED,
      nested: [{ customerPhone: REDACTED, ok: true }],
      body: REDACTED,
    });
  });

  it('TM-14 a non-database error is logged as name, message and code only (no cause, no other field)', () => {
    const { logger, lines } = capture();
    const error = Object.assign(new RangeError('statementTimeoutMs out of range'), {
      code: 'ERR_OUT_OF_RANGE',
      extra: 'not logged',
      cause: new Error('cause is never logged'),
    });
    logger.error('op.failed', { error });
    expect(JSON.parse(lines[0]!.line).error).toEqual({
      name: 'RangeError',
      message: 'statementTimeoutMs out of range',
      code: 'ERR_OUT_OF_RANGE',
    });
    expect(lines[0]!.line).not.toContain('cause is never logged');
    expect(lines[0]!.line).not.toContain('not logged');
  });

  it('R2-G4 redact drops message and detail of a Postgres error', () => {
    const { logger, lines } = capture();
    const pg = Object.assign(
      new Error('duplicate key value violates unique constraint "x" for (cơ sở quận 1)'),
      {
        name: 'PostgresError',
        code: '23505',
        constraint_name: 'location_name_key_unique',
        table_name: 'location',
        detail: 'Key (name_key)=(cơ sở quận 1) already exists.',
        where: 'SQL statement with cơ sở quận 1',
      },
    );
    logger.error('db.error', { error: pg });
    expect(lines[0]!.level).toBe('error');
    const entry = JSON.parse(lines[0]!.line);
    expect(entry.error).toEqual({
      name: 'PostgresError',
      code: '23505',
      constraint: 'location_name_key_unique',
      table: 'location',
    });
    expect(lines[0]!.line).not.toContain('quận 1');
    expect(lines[0]!.line).not.toContain('duplicate key');

    // Any error carrying a SQLSTATE code is treated the same, whatever its name.
    const coded = Object.assign(new Error('value (secret-sample) out of range'), {
      code: '22003',
      detail: 'secret-sample',
    });
    logger.error('db.error', { error: coded });
    expect(JSON.parse(lines[1]!.line).error).toEqual({ name: 'Error', code: '22003' });
    expect(lines[1]!.line).not.toContain('secret-sample');
  });

  it('R2-G4 redact drops the message (SQL text with params) of a DrizzleQueryError and its cause', () => {
    const { logger, lines } = capture();
    const cause = Object.assign(new Error('pg says cơ sở quận 1'), {
      name: 'PostgresError',
      code: '23505',
      detail: 'Key (name_key)=(cơ sở quận 1) already exists.',
    });
    // Same shape as drizzle-orm DrizzleQueryError: name "Error", fields query and params.
    const wrapped = Object.assign(
      new Error('Failed query: insert into location values ($1)\nparams: cơ sở quận 1'),
      { query: 'insert into location values ($1)', params: ['cơ sở quận 1'], cause },
    );
    logger.error('db.error', { error: wrapped });
    expect(JSON.parse(lines[0]!.line).error).toEqual({ name: 'DrizzleQueryError' });
    expect(lines[0]!.line).not.toContain('quận 1');
    expect(lines[0]!.line).not.toContain('insert into');

    // The real class of drizzle-orm is recognised by the same shape.
    const real = new DrizzleQueryError('insert into location values ($1)', ['cơ sở quận 1'], cause);
    logger.error('db.error', { error: real });
    expect(JSON.parse(lines[1]!.line).error).toEqual({ name: 'DrizzleQueryError' });
    expect(lines[1]!.line).not.toContain('quận 1');
  });

  it('fields cannot override time, level and event', () => {
    const { logger, lines } = capture();
    logger.warn('real.event', { event: 'fake', level: 'debug' });
    expect(JSON.parse(lines[0]!.line)).toMatchObject({ event: 'real.event', level: 'warn' });
  });
});
