// T009: structured logger with redaction (TM-14).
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

  it('TM-14 errors are logged as name, message, code and constraint only (no detail with values)', () => {
    const { logger, lines } = capture();
    const pg = Object.assign(new Error('duplicate key value violates unique constraint'), {
      name: 'PostgresError',
      code: '23505',
      constraint_name: 'location_name_key_unique',
      detail: 'Key (name_key)=(cơ sở quận 1) already exists.',
    });
    logger.error('db.error', { error: pg });
    expect(lines[0]!.level).toBe('error');
    const entry = JSON.parse(lines[0]!.line);
    expect(entry.error).toEqual({
      name: 'PostgresError',
      message: 'duplicate key value violates unique constraint',
      code: '23505',
      constraint: 'location_name_key_unique',
    });
    expect(lines[0]!.line).not.toContain('quận 1');
  });

  it('fields cannot override time, level and event', () => {
    const { logger, lines } = capture();
    logger.warn('real.event', { event: 'fake', level: 'debug' });
    expect(JSON.parse(lines[0]!.line)).toMatchObject({ event: 'real.event', level: 'warn' });
  });
});
