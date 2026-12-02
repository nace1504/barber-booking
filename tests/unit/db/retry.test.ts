// T011: retry policy of runWriteTx without a database (ADR-0002 Q2, VC-11 at helper level).
// A fake client stands in for postgres.js: begin(cb) runs cb with a tagged-template stub.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbClient } from '../../../src/server/db/client';
import { runWriteTx, MAX_TX_ATTEMPTS } from '../../../src/server/db/tx';
import { AppError, ERROR_TABLE } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';

const pgError = (code: string, constraint?: string) =>
  Object.assign(new Error(`pg ${code}`), {
    name: 'PostgresError',
    code,
    constraint_name: constraint,
    table_name: 'barber',
  });

/** Fake client: records statements; `begin` rolls back (rethrows) like postgres.js. */
function fakeDb() {
  const statements: string[] = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    statements.push(strings.join('$').replace(/\s+/g, ' ').trim());
    void values;
    return Promise.resolve([]);
  };
  const db = { sql: { begin: async (cb: (tx: unknown) => unknown) => cb(sql) } };
  return { db: db as unknown as DbClient, statements };
}

const OP = 'sampleOp';
const attempts = (callTag?: string) => testHooks.attemptCount({ op: OP, callTag });

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('TEST_HOOKS', '1');
});

afterEach(() => {
  testHooks.reset();
  vi.unstubAllEnvs();
});

describe('runWriteTx retry policy', () => {
  it('ADR-0002 Q2 55P03, 40P01, 40001 are retryable; 23505, 23P01, 23503, 23514 and app errors are not retried (onTxAttempt = 1)', async () => {
    expect(MAX_TX_ATTEMPTS).toBe(3);
    for (const code of ['55P03', '40P01', '40001']) {
      // Always failing: 3 attempts, then BUSY with the original error as cause.
      const { db } = fakeDb();
      const failing = runWriteTx({ db, lockTimeoutMs: 200, callTag: code }, OP, async () => {
        throw pgError(code);
      });
      const error = await failing.then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error, code).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('BUSY');
      expect(((error as AppError).cause as { code: string }).code).toBe(code);
      expect(attempts(code), code).toBe(3);

      // Failing once, then succeeding: the retry's result is returned.
      const tag = `${code}-once`;
      let calls = 0;
      const ok = await runWriteTx({ db, lockTimeoutMs: 200, callTag: tag }, OP, async (tx) => {
        calls += 1;
        expect(tx.attempt).toBe(calls);
        if (calls === 1) throw pgError(code);
        return 'done';
      });
      expect(ok).toBe('done');
      expect(attempts(tag)).toBe(2);
    }

    const notRetried: [string, unknown, string][] = [
      ['23505', pgError('23505', 'location_name_key_unique'), 'RULE_VIOLATION'],
      ['23P01', pgError('23P01', 'shift_template_no_overlap'), 'RULE_VIOLATION'],
      ['23503', pgError('23503'), 'NOT_FOUND'],
      ['23514', pgError('23514', 'location_phone_check'), 'VALIDATION_ERROR'],
      ['VERSION_CONFLICT', new AppError('VERSION_CONFLICT'), 'VERSION_CONFLICT'],
      ['NOT_FOUND', new AppError('NOT_FOUND'), 'NOT_FOUND'],
      ['plain Error', new Error('bug'), 'INTERNAL_ERROR'],
    ];
    for (const [tag, thrown, code] of notRetried) {
      const { db } = fakeDb();
      const error = await runWriteTx({ db, lockTimeoutMs: 200, callTag: tag }, OP, async () => {
        throw thrown;
      }).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect((error as AppError).code, tag).toBe(code);
      expect(attempts(tag), tag).toBe(1);
    }
  });

  it('57014 (statement_timeout) is not retried (onTxAttempt = 1) and becomes BUSY with the original error as cause', async () => {
    const { db } = fakeDb();
    const error = await runWriteTx({ db, lockTimeoutMs: 200, callTag: '57014' }, OP, async () => {
      throw pgError('57014');
    }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).toResult()).toEqual({
      ok: false,
      code: 'BUSY',
      status: 503,
      message: 'Hệ thống đang bận, vui lòng thử lại',
    });
    expect(((error as AppError).cause as { code: string }).code).toBe('57014');
    expect(attempts('57014')).toBe(1);
  });

  it('ADR-0002 Q2 an AppError wrapping a retryable error (mapped too early) is still retried', async () => {
    const { db } = fakeDb();
    const error = await runWriteTx({ db, lockTimeoutMs: 200 }, OP, async () => {
      throw new AppError('BUSY', undefined, { cause: pgError('40P01') });
    }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((error as AppError).code).toBe('BUSY');
    expect(attempts()).toBe(3);
  });

  it('BUSY message is "Hệ thống đang bận, vui lòng thử lại"', async () => {
    const { db } = fakeDb();
    const error = await runWriteTx({ db, lockTimeoutMs: 200 }, OP, async () => {
      throw pgError('55P03');
    }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((error as AppError).toResult()).toEqual({
      ok: false,
      code: 'BUSY',
      status: 503,
      message: 'Hệ thống đang bận, vui lòng thử lại',
    });
    expect(ERROR_TABLE.BUSY.message).toBe('Hệ thống đang bận, vui lòng thử lại');
  });

  it('ADR-0002 Q2 every attempt sets lock_timeout from ctx and statement_timeout 5s first', async () => {
    const { db, statements } = fakeDb();
    let calls = 0;
    await runWriteTx({ db, lockTimeoutMs: 250 }, OP, async () => {
      calls += 1;
      if (calls === 1) throw pgError('55P03');
    });
    const setConfig = statements.filter((s) => s.startsWith('SELECT set_config'));
    expect(setConfig).toHaveLength(2);
    expect(statements[0]).toContain("set_config('lock_timeout', $, true)");
    expect(statements[0]).toContain("set_config('statement_timeout', $, true)");
  });

  it('ADR-0002 Q2 delete operations map 23503 with operation delete; others map it to NOT_FOUND', async () => {
    const { db } = fakeDb();
    const fail = (operation?: 'delete') =>
      runWriteTx(
        { db, lockTimeoutMs: 200 },
        OP,
        async () => {
          throw pgError('23503');
        },
        operation ? { operation } : {},
      ).then(
        () => undefined,
        (e: unknown) => (e as AppError).toResult(),
      );
    expect(await fail('delete')).toMatchObject({
      code: 'RULE_VIOLATION',
      message: 'Cơ sở còn thợ, phải xóa thợ trước',
    });
    expect(await fail()).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('ctx.lockTimeoutMs must be an integer below statement_timeout; checked before opening a transaction', async () => {
    const message =
      'lockTimeoutMs must be an integer from 1 to 4999 (milliseconds), ' +
      'below statement_timeout (5000 ms).';
    for (const bad of [5000, 6000, 0, -1, 1.5, Number.NaN, Infinity]) {
      const { db, statements } = fakeDb();
      await expect(runWriteTx({ db, lockTimeoutMs: bad }, OP, async () => 1)).rejects.toThrow(
        message,
      );
      expect(statements).toEqual([]);
    }
    expect(attempts()).toBe(0);
    const { db, statements } = fakeDb();
    await expect(runWriteTx({ db, lockTimeoutMs: 4999 }, OP, async () => 1)).resolves.toBe(1);
    expect(statements[0]).toContain("set_config('lock_timeout', $, true)");
  });
});
