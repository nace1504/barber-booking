// T035a: runAction (R6-G1, B-49, B-30 minimum level, TM-14, C1), formToInput and ActionError
// (plan F1 "Bảng mã lỗi", QĐ-G2-1). The real getActor runs (development stub, NODE_ENV=test); only
// the request cookie store of Next.js is replaced.
import { notFound, redirect } from 'next/navigation';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionError } from '../../src/app/(admin)/admin/_components/ActionError';
import { formToInput } from '../../src/app/(admin)/admin/_lib/form';
import { runAction } from '../../src/app/(admin)/admin/_lib/run-action';
import { DEV_OWNER_USER_ID } from '../../src/server/auth/actor';
import { AppError, ERROR_TABLE, type ErrorCode, type ErrorResult } from '../../src/server/errors';

const cookieJar = vi.hoisted(() => ({ value: undefined as string | undefined, throws: false }));

vi.mock('next/headers', () => ({
  cookies: async () => {
    if (cookieJar.throws) throw new Error('cookies() was called outside a request scope');
    return {
      get: (name: string) => (name === 'dev_actor' ? { value: cookieJar.value } : undefined),
    };
  },
}));

const OWNER_COOKIE = JSON.stringify({ role: 'owner', displayName: 'Chủ thương hiệu' });
const GENERIC = 'Đã có lỗi xảy ra, vui lòng thử lại sau';
const SAMPLE = 'mau-bi-mat-0901234567';

/** Every line written by the default logger sink (stdout and stderr) during a test. */
let logLines: string[] = [];

beforeEach(() => {
  vi.stubEnv('AUTH_DEV_STUB', '1');
  cookieJar.value = OWNER_COOKIE;
  cookieJar.throws = false;
  logLines = [];
  const capture = (chunk: unknown) => {
    logLines.push(String(chunk).trimEnd());
    return true;
  };
  vi.spyOn(process.stderr, 'write').mockImplementation(capture);
  vi.spyOn(process.stdout, 'write').mockImplementation(capture);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const failing = (error: unknown) => async () => {
  throw error;
};

/** A postgres.js PostgresError whose message, detail and where hold the sample value. */
function postgresError(code: string, constraint?: string, table?: string) {
  return Object.assign(new Error(`value ${SAMPLE} violates "${constraint ?? 'x'}"`), {
    name: 'PostgresError',
    code,
    constraint_name: constraint,
    table_name: table,
    detail: `Key (name_key)=(${SAMPLE}) already exists.`,
    where: `SQL statement with ${SAMPLE}`,
  });
}

/** Same shape as drizzle-orm DrizzleQueryError (message: SQL text and params). */
function drizzleError(cause: unknown) {
  return Object.assign(new Error(`Failed query: insert into location\nparams: ${SAMPLE}`), {
    query: 'insert into location values ($1)',
    params: [SAMPLE],
    cause,
  });
}

function onlyLogLine() {
  expect(logLines, logLines.join('\n')).toHaveLength(1);
  return { raw: logLines[0]!, entry: JSON.parse(logLines[0]!) as Record<string, unknown> };
}

describe('runAction', () => {
  it('returns { ok: true, data } with the actor of the dev_actor cookie, and logs nothing', async () => {
    const result = await runAction(
      'probe',
      async (actor, input: { n: number }) => ({
        userId: actor?.userId,
        role: actor?.role,
        doubled: input.n * 2,
      }),
      { n: 21 },
    );
    expect(result).toEqual({
      ok: true,
      data: { userId: DEV_OWNER_USER_ID, role: 'owner', doubled: 42 },
    });
    expect(logLines).toEqual([]);
  });

  it('passes null as actor when not signed in (the service answers 401)', async () => {
    cookieJar.value = undefined;
    const seen: unknown[] = [];
    const result = await runAction(
      'probe',
      async (actor) => {
        seen.push(actor);
        throw new AppError('UNAUTHENTICATED');
      },
      {},
    );
    expect(seen).toEqual([null]);
    expect(result).toEqual({
      ok: false,
      code: 'UNAUTHENTICATED',
      status: 401,
      message: 'Vui lòng đăng nhập',
    });
  });

  it('R6-G1 runAction passes exactly two arguments to the service function', async () => {
    const service = vi.fn(async (...args: unknown[]) => args.length);
    const input = { name: 'Minh', ctx: { now: '2020-01-01' }, now: 'x', db: 'y' };
    const result = await runAction('probe', service, input);
    expect(result).toEqual({ ok: true, data: 2 });
    expect(service).toHaveBeenCalledTimes(1);
    const args = service.mock.calls[0]!;
    expect(args).toHaveLength(2);
    expect(args[0]).toMatchObject({ role: 'owner' });
    // The input is passed as is (same object), never split into a service ctx.
    expect(args[1]).toBe(input);
    // The signature takes no ctx either: a fourth argument is a type error (checked by tsc, never
    // called).
    const typeCheckOnly = () =>
      // @ts-expect-error runAction has exactly three parameters (op, fn, input)
      runAction('probe', service, input, { now: new Date() });
    expect(typeCheckOnly).toBeTypeOf('function');
  });

  it('maps each AppError code to { ok:false, code, status, message }', async () => {
    for (const code of Object.keys(ERROR_TABLE) as ErrorCode[]) {
      const { status, message } = ERROR_TABLE[code];
      // Default message of the code.
      expect(await runAction('probe', failing(new AppError(code)), {}), code).toEqual({
        ok: false,
        code,
        status,
        message,
      });
      // A specific message is kept, except for INTERNAL_ERROR (always the table message).
      const specific = `Câu riêng cho ${code}`;
      expect(await runAction('probe', failing(new AppError(code, specific)), {}), code).toEqual({
        ok: false,
        code,
        status,
        message: code === 'INTERNAL_ERROR' ? GENERIC : specific,
      });
    }
    // Exact plan sentences (C3).
    expect(ERROR_TABLE.INTERNAL_ERROR.message).toBe(GENERIC);
  });

  it('unexpected error → generic Vietnamese message, logged without input body (TM-14)', async () => {
    const input = { name: `Khách ${SAMPLE}`, phone: '0901234567', note: SAMPLE };
    const result = await runAction('renameBarber', failing(new Error(`boom ${SAMPLE}`)), input);
    expect(result).toEqual({ ok: false, code: 'INTERNAL_ERROR', status: 500, message: GENERIC });
    const { raw, entry } = onlyLogLine();
    expect(raw).not.toContain(SAMPLE);
    expect(raw).not.toContain('0901234567');
    expect(raw).not.toContain('boom');
    expect(entry).toEqual({
      op: 'renameBarber',
      code: 'INTERNAL_ERROR',
      errorName: 'Error',
      time: expect.any(String),
      level: 'error',
      event: 'action.failed',
    });
  });

  it('B-49 non-AppError (e.g. RangeError) → INTERNAL_ERROR with generic message, original message never reaches the client', async () => {
    for (const error of [
      new RangeError(`statementTimeoutMs out of range: ${SAMPLE}`),
      new TypeError(SAMPLE),
      SAMPLE,
      { message: SAMPLE, code: 'VERSION_CONFLICT', status: 409 },
      null,
    ]) {
      logLines = [];
      const result = await runAction('probe', failing(error), {});
      expect(result).toEqual({ ok: false, code: 'INTERNAL_ERROR', status: 500, message: GENERIC });
      expect(JSON.stringify(result)).not.toContain(SAMPLE);
      const { raw } = onlyLogLine();
      expect(raw).not.toContain(SAMPLE);
    }
  });

  it('raw DB error (23505 not mapped) never reaches the client as-is', async () => {
    const pg = postgresError('23505', 'location_name_key_unique', 'location');
    for (const error of [pg, drizzleError(pg)]) {
      logLines = [];
      const result = await runAction('createLocation', failing(error), {});
      expect(result).toEqual({ ok: false, code: 'INTERNAL_ERROR', status: 500, message: GENERIC });
      expect(JSON.stringify(result)).not.toContain(SAMPLE);
      expect(JSON.stringify(result)).not.toContain('23505');
      const { raw, entry } = onlyLogLine();
      expect(raw).not.toContain(SAMPLE);
      expect(entry).toMatchObject({
        op: 'createLocation',
        code: 'INTERNAL_ERROR',
        sqlstate: '23505',
        constraint: 'location_name_key_unique',
        table: 'location',
      });
    }
  });

  it('TM-14 logging a wrapped Postgres error writes neither cause, message nor detail of the Postgres error', async () => {
    // INTERNAL_ERROR wrapping DrizzleQueryError wrapping PostgresError (as mapDbError does), and a
    // mapped RULE_VIOLATION keeping its cause.
    const pg = postgresError('23P01', 'shift_no_overlap', 'shift_template');
    for (const [error, code, level] of [
      [
        new AppError('INTERNAL_ERROR', undefined, { cause: drizzleError(pg) }),
        'INTERNAL_ERROR',
        'error',
      ],
      [
        new AppError('RULE_VIOLATION', 'Ca làm việc bị trùng với ca khác', { cause: pg }),
        'RULE_VIOLATION',
        'warn',
      ],
    ] as const) {
      logLines = [];
      await runAction('saveTemplateDay', failing(error), { note: SAMPLE });
      const { raw, entry } = onlyLogLine();
      expect(raw).not.toContain(SAMPLE);
      expect(raw).not.toContain('Failed query');
      expect(raw).not.toContain('already exists');
      expect(raw).not.toContain('cause');
      expect(entry).toEqual({
        op: 'saveTemplateDay',
        code,
        sqlstate: '23P01',
        constraint: 'shift_no_overlap',
        table: 'shift_template',
        errorName: 'AppError',
        time: expect.any(String),
        level,
        event: 'action.failed',
      });
    }
  });

  it('getActor failing (e.g. cookies() outside a request) → INTERNAL_ERROR, the service is not called', async () => {
    cookieJar.throws = true;
    const service = vi.fn(async () => 'never');
    const result = await runAction('probe', service, {});
    expect(result).toEqual({ ok: false, code: 'INTERNAL_ERROR', status: 500, message: GENERIC });
    expect(service).not.toHaveBeenCalled();
    expect(onlyLogLine().raw).not.toContain('request scope');
  });

  it('Next.js redirect() and notFound() are rethrown, not mapped', async () => {
    await expect(runAction('probe', async () => redirect('/admin'), {})).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT'),
    });
    await expect(runAction('probe', async () => notFound(), {})).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
    expect(logLines).toEqual([]);
  });
});

describe('formToInput', () => {
  function form(entries: [string, string][]) {
    const data = new FormData();
    for (const [key, value] of entries) data.append(key, value);
    return data;
  }

  it('keeps every submitted key except the $ACTION_ keys of Next.js', () => {
    const input = formToInput(
      form([
        ['$ACTION_ID_abc123', ''],
        ['$ACTION_REF_1', ''],
        ['$ACTION_1:0', '{"id":"x"}'],
        ['barberId', '11111111-1111-4111-8111-111111111111'],
        ['name', ' Minh '],
        ['locationId', '22222222-2222-4222-8222-222222222222'],
      ]),
    );
    // Extra keys (here locationId) are kept for the strict schemas to refuse (422).
    expect(input).toEqual({
      barberId: '11111111-1111-4111-8111-111111111111',
      name: ' Minh ',
      locationId: '22222222-2222-4222-8222-222222222222',
    });
    // B-16: a plain object with own data properties only.
    expect(Object.getPrototypeOf(input)).toBe(Object.prototype);
    for (const key of Object.keys(input)) {
      expect(Object.getOwnPropertyDescriptor(input, key)).toHaveProperty('value');
    }
  });

  it('a key sent twice → 422 VALIDATION_ERROR', () => {
    for (const entries of [
      [
        ['name', 'a'],
        ['name', 'b'],
      ],
      [
        ['expectedVersion', '1'],
        ['expectedVersion', '1'],
      ],
    ] as [string, string][][]) {
      let thrown: unknown;
      try {
        formToInput(form(entries));
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AppError);
      expect((thrown as AppError).toResult()).toEqual<ErrorResult>({
        ok: false,
        code: 'VALIDATION_ERROR',
        status: 422,
        message: 'Dữ liệu không hợp lệ',
      });
    }
  });

  it('expectedVersion: digits become a number, anything else is kept as is (→ 400 in the service)', () => {
    for (const [raw, expected] of [
      ['1', 1],
      ['42', 42],
      ['2147483647', 2147483647],
      ['0', '0'],
      ['01', '01'],
      ['-1', '-1'],
      ['+1', '+1'],
      ['1.0', '1.0'],
      ['1e3', '1e3'],
      [' 1', ' 1'],
      ['1 ', '1 '],
      ['', ''],
      ['abc', 'abc'],
    ] as const) {
      expect(formToInput(form([['expectedVersion', raw]])).expectedVersion, raw).toBe(expected);
    }
    // Only expectedVersion is converted.
    expect(formToInput(form([['durationMinutes', '30']])).durationMinutes).toBe('30');
  });

  it('a "__proto__" field stays an own key and never changes the prototype', () => {
    const input = formToInput(
      form([
        ['__proto__', 'x'],
        ['name', 'Minh'],
      ]),
    );
    expect(Object.getPrototypeOf(input)).toBe(Object.prototype);
    expect(Object.keys(input).sort()).toEqual(['__proto__', 'name']);
    expect(({} as Record<string, unknown>).name).toBeUndefined();
  });
});

describe('ActionError', () => {
  const render = (code: ErrorCode, message = ERROR_TABLE[code].message) =>
    renderToStaticMarkup(
      createElement(ActionError, {
        error: { ok: false, code, status: ERROR_TABLE[code].status, message },
      }),
    );

  it('QĐ-G2-1 "Tải lại" for VERSION_CONFLICT and NOT_FOUND, "Thử lại" for BUSY, no button otherwise', () => {
    for (const code of Object.keys(ERROR_TABLE) as ErrorCode[]) {
      const html = render(code);
      expect(html, code).toContain('role="alert"');
      expect(html, code).toContain(ERROR_TABLE[code].message);
      const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
      const expected =
        code === 'VERSION_CONFLICT' || code === 'NOT_FOUND'
          ? ['Tải lại']
          : code === 'BUSY'
            ? ['Thử lại']
            : [];
      expect(buttons, code).toEqual(expected);
    }
  });

  it('TM-08 the message is rendered as text', () => {
    const html = render('RULE_VIOLATION', '<img src=x onerror=alert(1)> trùng tên');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; trùng tên');
  });
});
