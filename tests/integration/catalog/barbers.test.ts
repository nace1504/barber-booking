// T019: createBarber, renameBarber, listBarbers, getBarber through the service layer on real
// Postgres (FR-004 (1)-(6), A5, D11, GA-2, FR-016 (1)(4), VC-1, VC-8 (1)(2), VC-11, VC-12,
// VC-13 (c), QĐ-G2-2, NFR-002, R6-2, C2, C3). VC-3 / VC-4 / VC-13 (b) / FR-016 / RP-2 / VC-14 run
// on the rows of cases.ts and read-cases.ts; the concurrent cases are in concurrency/barbers.test.ts.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import {
  createBarber,
  getBarber,
  listBarbers,
  renameBarber,
} from '../../../src/server/catalog/index';
import { BARBER_MESSAGES } from '../../../src/server/catalog/schemas/barber';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import {
  barberSnapshot,
  insertBarberFixture,
  insertLocationFixture,
  locationSnapshot,
  MISSING_ROW_ID,
  TEST_OWNER,
} from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;
/** Holds the external location lock of VC-11 (its own backend: `other` must stay usable). */
let holderClient: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
  holderClient = db().client('migrator', { sessionLockTimeout: true });
});

afterEach(() => {
  testHooks.reset();
});

const ctx = () => ({ db: runtime });
const owner = TEST_OWNER;

/** Plan "Bảng mã lỗi", word for word (C3). */
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const FORBIDDEN_MESSAGE = 'Bạn không có quyền thực hiện thao tác này';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';
const BUSY_MESSAGE = 'Hệ thống đang bận, vui lòng thử lại';

function manager(locationId: string): Actor {
  return {
    userId: `00000000-0000-4000-8000-${locationId.slice(-12)}`,
    displayName: 'Quản lý',
    role: 'manager',
    locationId,
  };
}

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

async function barberCount(): Promise<number> {
  const [row] = await other.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM barber`;
  return row!.n;
}

async function namesIn(locationId: string): Promise<string[]> {
  return (await listBarbers(owner, { locationId }, ctx())).map((b) => b.displayName);
}

async function setVersion(barberId: string, version: number): Promise<void> {
  await other.sql`UPDATE barber SET version = ${version} WHERE id = ${barberId}`;
}

async function insertBarber(locationId: string, name: string, active = true): Promise<string> {
  const [row] = await other.sql<{ id: string }[]>`
    INSERT INTO barber (location_id, display_name, active)
    VALUES (${locationId}, ${name}, ${active}) RETURNING id`;
  return row!.id;
}

describe('FR-004 create', () => {
  it('FR-004 (1) "Minh" created in B is listed for B only, active, version 1', async () => {
    const b = await insertLocationFixture(other);
    const elsewhere = await insertLocationFixture(other);
    const created = await createBarber(
      owner,
      { locationId: b.locationId, displayName: 'Minh' },
      ctx(),
    );
    expect(created).toEqual({ ok: true, id: expect.any(String), newVersion: 1 });
    expect(await listBarbers(owner, { locationId: b.locationId }, ctx())).toEqual([
      {
        id: created.id,
        locationId: b.locationId,
        displayName: 'Minh',
        active: true,
        version: 1,
        servicesVersion: 1,
        scheduleVersion: 1,
      },
    ]);
    expect(await namesIn(elsewhere.locationId)).toEqual([]);
  });

  it('FR-004 (2) no location (missing, null, "", blank) → 422 naming the location; nothing created', async () => {
    const before = await barberCount();
    for (const input of [
      { displayName: 'Minh' },
      { locationId: null, displayName: 'Minh' },
      { locationId: '', displayName: 'Minh' },
      { locationId: '  ', displayName: 'Minh' },
    ]) {
      const error = await rejected(createBarber(owner, input as never, ctx()));
      expect(error.toResult()).toEqual({
        ok: false,
        code: 'VALIDATION_ERROR',
        status: 422,
        message: BARBER_MESSAGES.locationRequired,
      });
    }
    expect(await barberCount()).toBe(before);
  });

  it('FR-004 (2) inactive location → RULE_VIOLATION "Cơ sở đang ngừng hoạt động, hãy kích hoạt lại cơ sở trước khi thêm thợ"; location unchanged', async () => {
    const b = await insertLocationFixture(other);
    await other.sql`UPDATE location SET active = false WHERE id = ${b.locationId}`;
    const before = await locationSnapshot(other, b.locationId);
    const error = await rejected(
      createBarber(owner, { locationId: b.locationId, displayName: 'Minh' }, ctx()),
    );
    expect(error.toResult()).toEqual({
      ok: false,
      code: 'RULE_VIOLATION',
      status: 409,
      message: 'Cơ sở đang ngừng hoạt động, hãy kích hoạt lại cơ sở trước khi thêm thợ',
    });
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
  });

  it('FR-004 (2) a location that does not exist (or not a UUID) → 404', async () => {
    const before = await barberCount();
    for (const locationId of [MISSING_ROW_ID, 'not-a-uuid']) {
      const error = await rejected(createBarber(owner, { locationId, displayName: 'Minh' }, ctx()));
      expect(error.toResult()).toEqual({
        ok: false,
        code: 'NOT_FOUND',
        status: 404,
        message: NOT_FOUND_MESSAGE,
      });
    }
    expect(await barberCount()).toBe(before);
  });

  it('FR-004 (3) createBarber with an array of locationIds is rejected (strict schema); nothing created', async () => {
    const b1 = await insertLocationFixture(other);
    const b2 = await insertLocationFixture(other);
    const before = await barberCount();
    const withList = await rejected(
      createBarber(
        owner,
        {
          locationId: b1.locationId,
          locationIds: [b1.locationId, b2.locationId],
          displayName: 'Minh',
        } as never,
        ctx(),
      ),
    );
    expect(withList.toResult()).toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
      message: INPUT_MESSAGES.unknownField,
    });
    const asArray = await rejected(
      createBarber(
        owner,
        { locationId: [b1.locationId, b2.locationId], displayName: 'Minh' } as never,
        ctx(),
      ),
    );
    expect(asArray.toResult()).toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
      message: BARBER_MESSAGES.locationInvalid,
    });
    expect(await barberCount()).toBe(before);
  });

  it('NFR-002 zod strict: unknown key ("active", "version") on createBarber rejected, nothing created', async () => {
    const b = await insertLocationFixture(other);
    for (const extra of [{ active: false }, { version: 7 }]) {
      const error = await rejected(
        createBarber(
          owner,
          { locationId: b.locationId, displayName: 'Minh', ...extra } as never,
          ctx(),
        ),
      );
      expect(error.toResult()).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: INPUT_MESSAGES.unknownField,
      });
    }
    expect(await namesIn(b.locationId)).toEqual([]);
  });

  it('FR-004 (4) "minh" in a location that has "Minh" (active or inactive) is rejected on create; nothing created', async () => {
    const b = await insertLocationFixture(other);
    await insertBarber(b.locationId, 'Minh');
    const c = await insertLocationFixture(other);
    await insertBarber(c.locationId, 'Minh', false);
    for (const loc of [b, c]) {
      const before = await locationSnapshot(other, loc.locationId);
      for (const name of ['minh', ' MINH ', 'Minh']) {
        const error = await rejected(
          createBarber(owner, { locationId: loc.locationId, displayName: name }, ctx()),
        );
        expect(error.toResult()).toEqual({
          ok: false,
          code: 'RULE_VIOLATION',
          status: 409,
          message: 'Tên thợ đã tồn tại ở cơ sở này',
        });
      }
      expect(await locationSnapshot(other, loc.locationId)).toEqual(before);
    }
    expect(DB_MESSAGES.barberNameTaken).toBe('Tên thợ đã tồn tại ở cơ sở này');
  });

  it('FR-004 (5) "Minh" in B2 is accepted when B1 has "Minh"', async () => {
    const b1 = await insertLocationFixture(other);
    const b2 = await insertLocationFixture(other);
    await insertBarber(b1.locationId, 'Minh');
    const created = await createBarber(
      owner,
      { locationId: b2.locationId, displayName: 'Minh' },
      ctx(),
    );
    expect(created.ok).toBe(true);
    expect(await namesIn(b1.locationId)).toEqual(['Minh']);
    expect(await namesIn(b2.locationId)).toEqual(['Minh']);
  });

  it('GA-2 display name of 50 characters accepted, 51 rejected; whitespace-only rejected; raw limit 200 (R6-2)', async () => {
    const b = await insertLocationFixture(other);
    const fifty = 'Đ'.repeat(50);
    const ok = await createBarber(owner, { locationId: b.locationId, displayName: fifty }, ctx());
    expect((await getBarber(owner, { barberId: ok.id }, ctx())).displayName).toBe(fifty);
    const before = await locationSnapshot(other, b.locationId);
    const cases: [string, string][] = [
      ['Đ'.repeat(51), 'Tên dài tối đa 50 ký tự'],
      ['   ', 'Tên không được để trống'],
      [`${String.fromCharCode(0xa0)}\t `, 'Tên không được để trống'],
      // 201 UTF-16 units: refused before normalization, even though it trims to 1 character.
      [`${' '.repeat(200)}A`, 'Tên dài tối đa 50 ký tự'],
      ['Mi\nnh', 'Tên chứa ký tự không hợp lệ (xuống dòng, tab hoặc ký tự ẩn)'],
    ];
    for (const [displayName, message] of cases) {
      const error = await rejected(
        createBarber(owner, { locationId: b.locationId, displayName }, ctx()),
      );
      expect(error.toResult()).toEqual({
        ok: false,
        code: 'VALIDATION_ERROR',
        status: 422,
        message,
      });
    }
    expect(await locationSnapshot(other, b.locationId)).toEqual(before);
  });

  it('GA-2 the name is stored normalized (NFC, edge white space stripped)', async () => {
    const b = await insertLocationFixture(other);
    const created = await createBarber(
      owner,
      { locationId: b.locationId, displayName: `  ${'Đức Thịnh'.normalize('NFD')} ` },
      ctx(),
    );
    expect((await getBarber(owner, { barberId: created.id }, ctx())).displayName).toBe('Đức Thịnh');
  });
});

describe('FR-004 rename', () => {
  it('FR-004 (3) renameBarber input with locationId is rejected (strict schema) and the location is unchanged', async () => {
    const t = await insertBarberFixture(other);
    const b2 = await insertLocationFixture(other);
    const before = await barberSnapshot(other, t.barberId);
    const error = await rejected(
      renameBarber(
        owner,
        {
          barberId: t.barberId,
          displayName: 'Minh B2',
          locationId: b2.locationId,
          expectedVersion: 1,
        } as never,
        ctx(),
      ),
    );
    expect(error.toResult()).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      status: 422,
      message: INPUT_MESSAGES.unknownField,
    });
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    expect((await getBarber(owner, { barberId: t.barberId }, ctx())).locationId).toBe(t.locationId);
    expect(await namesIn(b2.locationId)).toEqual([]);
  });

  it('FR-004 (4) renaming another barber of B to "minh" when B has "Minh" is rejected, name kept', async () => {
    const b = await insertLocationFixture(other);
    await insertBarber(b.locationId, 'Minh', false);
    const lan = await insertBarber(b.locationId, 'Lan');
    const before = await barberSnapshot(other, lan);
    const error = await rejected(
      renameBarber(owner, { barberId: lan, displayName: 'minh', expectedVersion: 1 }, ctx()),
    );
    expect(error.toResult()).toEqual({
      ok: false,
      code: 'RULE_VIOLATION',
      status: 409,
      message: 'Tên thợ đã tồn tại ở cơ sở này',
    });
    expect(await barberSnapshot(other, lan)).toEqual(before);
  });

  it('FR-004 (6) "Minh" → "Minh A" is visible on the next admin read (list and get, NFR-004)', async () => {
    const b = await insertLocationFixture(other);
    const id = await insertBarber(b.locationId, 'Minh');
    expect(
      await renameBarber(owner, { barberId: id, displayName: 'Minh A', expectedVersion: 1 }, ctx()),
    ).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await namesIn(b.locationId)).toEqual(['Minh A']);
    expect(await getBarber(owner, { barberId: id }, ctx())).toMatchObject({
      displayName: 'Minh A',
      version: 2,
    });
  });

  it('VC-1 U1 renames with 3 → newVersion 4; U2 with 3 → 409 with the plan message; DB "Minh A" version 4', async () => {
    const b = await insertLocationFixture(other);
    const id = await insertBarber(b.locationId, 'Minh');
    await setVersion(id, 3);
    const u1 = owner;
    const u2 = manager(b.locationId);
    expect(
      await renameBarber(u1, { barberId: id, displayName: 'Minh A', expectedVersion: 3 }, ctx()),
    ).toEqual({
      ok: true,
      newVersion: 4,
    });
    const error = await rejected(
      renameBarber(u2, { barberId: id, displayName: 'Minh B', expectedVersion: 3 }, ctx()),
    );
    expect(error.toResult()).toEqual({
      ok: false,
      code: 'VERSION_CONFLICT',
      status: 409,
      message: VERSION_CONFLICT_MESSAGE,
    });
    expect(await getBarber(owner, { barberId: id }, ctx())).toMatchObject({
      displayName: 'Minh A',
      version: 4,
    });
  });

  it('VC-8 (1) manager of B2 with a stale version on a barber of B1 → 403, not 409; unchanged', async () => {
    const t = await insertBarberFixture(other);
    await setVersion(t.barberId, 5);
    const b2 = await insertLocationFixture(other);
    const before = await barberSnapshot(other, t.barberId);
    const error = await rejected(
      renameBarber(
        manager(b2.locationId),
        { barberId: t.barberId, displayName: 'Minh B', expectedVersion: 1 },
        ctx(),
      ),
    );
    expect(error.toResult()).toEqual({
      ok: false,
      code: 'FORBIDDEN',
      status: 403,
      message: FORBIDDEN_MESSAGE,
    });
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
  });

  it('VC-8 (2) a version sent for an unknown UUID → 404', async () => {
    const b = await insertLocationFixture(other);
    for (const actor of [owner, manager(b.locationId)]) {
      const error = await rejected(
        renameBarber(
          actor,
          { barberId: MISSING_ROW_ID, displayName: 'Minh', expectedVersion: 3 },
          ctx(),
        ),
      );
      expect(error.toResult()).toEqual({
        ok: false,
        code: 'NOT_FOUND',
        status: 404,
        message: NOT_FOUND_MESSAGE,
      });
    }
  });

  it('VC-12 two renames chained by newVersion (3 → 4 → 5): both succeed, the second name is stored', async () => {
    const t = await insertBarberFixture(other);
    await setVersion(t.barberId, 3);
    const first = await renameBarber(
      owner,
      { barberId: t.barberId, displayName: 'Minh A', expectedVersion: 3 },
      ctx(),
    );
    expect(first).toEqual({ ok: true, newVersion: 4 });
    const second = await renameBarber(
      owner,
      { barberId: t.barberId, displayName: 'Minh B', expectedVersion: first.newVersion },
      ctx(),
    );
    expect(second).toEqual({ ok: true, newVersion: 5 });
    expect(await getBarber(owner, { barberId: t.barberId }, ctx())).toMatchObject({
      displayName: 'Minh B',
      version: 5,
    });
  });

  it('VC-13 (c) "minh" → "Minh" is a change (exact normalized string, not name_key): version +1', async () => {
    const b = await insertLocationFixture(other);
    const id = await insertBarber(b.locationId, 'minh');
    expect(
      await renameBarber(owner, { barberId: id, displayName: 'Minh', expectedVersion: 1 }, ctx()),
    ).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await getBarber(owner, { barberId: id }, ctx())).toMatchObject({
      displayName: 'Minh',
      version: 2,
    });
  });

  it('VC-11 renameBarber with lockTimeoutMs 200 and a held location lock → 3 attempts, BUSY, unchanged; same expectedVersion succeeds after release', async () => {
    const t = await insertBarberFixture(other);
    const before = await barberSnapshot(other, t.barberId);
    let locked!: () => void;
    let release!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    const holder = holderClient.sql.begin(async (tx) => {
      await tx`SELECT id FROM location WHERE id = ${t.locationId} FOR UPDATE`;
      locked();
      await released;
    });
    // A failing lock statement rejects `holder` before locked(): fail instead of hanging (B-59).
    await Promise.race([isLocked, holder]);
    const call = { op: 'renameBarber', callTag: 'vc11' };
    try {
      const error = await rejected(
        renameBarber(
          owner,
          { barberId: t.barberId, displayName: 'Minh A', expectedVersion: 1 },
          { db: runtime, lockTimeoutMs: 200, callTag: 'vc11' },
        ),
      );
      expect(error.toResult()).toEqual({
        ok: false,
        code: 'BUSY',
        status: 503,
        message: BUSY_MESSAGE,
      });
      expect(testHooks.attemptCount(call)).toBe(3);
      expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    } finally {
      release();
      await holder;
    }
    expect(
      await renameBarber(
        owner,
        { barberId: t.barberId, displayName: 'Minh A', expectedVersion: 1 },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
  });
});

describe('FR-016 barbers', () => {
  it('FR-016 (1)(4) manager: own location OK, other location 403 (unchanged); owner OK on both', async () => {
    const b1 = await insertLocationFixture(other);
    const b2 = await insertLocationFixture(other);
    const t1 = await insertBarber(b1.locationId, 'Minh');
    const t2 = await insertBarber(b2.locationId, 'Minh');
    const m1 = manager(b1.locationId);

    expect(
      (await createBarber(m1, { locationId: b1.locationId, displayName: 'Lan' }, ctx())).ok,
    ).toBe(true);
    expect(
      await renameBarber(m1, { barberId: t1, displayName: 'Minh A', expectedVersion: 1 }, ctx()),
    ).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(await namesIn(b1.locationId)).toEqual(['Lan', 'Minh A']);
    expect((await listBarbers(m1, { locationId: b1.locationId }, ctx())).length).toBe(2);
    expect((await getBarber(m1, { barberId: t1 }, ctx())).displayName).toBe('Minh A');

    const before = await locationSnapshot(other, b2.locationId);
    // Thunks: each call starts only when awaited, one after the other.
    const denied = [
      () => createBarber(m1, { locationId: b2.locationId, displayName: 'Lan' }, ctx()),
      () => renameBarber(m1, { barberId: t2, displayName: 'Minh B', expectedVersion: 1 }, ctx()),
      () => listBarbers(m1, { locationId: b2.locationId }, ctx()),
      () => getBarber(m1, { barberId: t2 }, ctx()),
    ];
    for (const call of denied) {
      expect((await rejected(call())).toResult()).toEqual({
        ok: false,
        code: 'FORBIDDEN',
        status: 403,
        message: FORBIDDEN_MESSAGE,
      });
    }
    expect(await locationSnapshot(other, b2.locationId)).toEqual(before);

    expect(
      (await createBarber(owner, { locationId: b2.locationId, displayName: 'Lan' }, ctx())).ok,
    ).toBe(true);
    expect(
      await renameBarber(owner, { barberId: t2, displayName: 'Minh B', expectedVersion: 1 }, ctx()),
    ).toEqual({
      ok: true,
      newVersion: 2,
    });
    expect(
      await renameBarber(owner, { barberId: t1, displayName: 'Minh C', expectedVersion: 2 }, ctx()),
    ).toEqual({
      ok: true,
      newVersion: 3,
    });
  });

  it('FR-016 (3) no actor → 401 before anything is read or written', async () => {
    const t = await insertBarberFixture(other);
    const before = await barberSnapshot(other, t.barberId);
    for (const call of [
      () => createBarber(null, { locationId: t.locationId, displayName: 'Lan' }, ctx()),
      () =>
        renameBarber(null, { barberId: t.barberId, displayName: 'Lan', expectedVersion: 1 }, ctx()),
      () => listBarbers(null, { locationId: t.locationId }, ctx()),
      () => getBarber(null, { barberId: t.barberId }, ctx()),
    ]) {
      expect((await rejected(call())).code).toBe('UNAUTHENTICATED');
    }
    expect(await barberSnapshot(other, t.barberId)).toEqual(before);
    expect(await namesIn(t.locationId)).toEqual([t.name]);
  });
});

describe('admin reads', () => {
  it('listBarbers lists active and inactive barbers of the location in Vietnamese order with their versions', async () => {
    const b = await insertLocationFixture(other);
    for (const [name, active] of [
      ['Tú', true],
      ['Đức', false],
      ['an', true],
      ['Dũng', true],
    ] as const) {
      await insertBarber(b.locationId, name, active);
    }
    const list = await listBarbers(owner, { locationId: b.locationId }, ctx());
    expect(list.map((x) => [x.displayName, x.active])).toEqual([
      ['an', true],
      ['Dũng', true],
      ['Đức', false],
      ['Tú', true],
    ]);
  });

  it('C2 listBarbers: location deleted between the lookup and the read → 404 NOT_FOUND (not [])', async () => {
    /**
     * Wraps the runtime client: runs `afterQuery(n)` after the n-th statement (1-based) returns.
     * listBarbers sends exactly two statements on ctx.db: the lookup (resolveAndAuthorize) and
     * the read; deleting the location after the first one reaches the C2 branch of the read.
     */
    function interceptAfter(inner: DbClient, afterQuery: (n: number) => Promise<void>): DbClient {
      let count = 0;
      const tag = async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const rows = await inner.sql(strings, ...(values as never[]));
        count += 1;
        await afterQuery(count);
        return rows;
      };
      return { sql: tag as unknown as DbClient['sql'], db: inner.db };
    }
    // Control: the wrapper passes both statements through; nothing deleted → the list is read,
    // and a location without barbers is [] (not 404).
    const kept = await insertBarberFixture(other);
    const empty = await insertLocationFixture(other);
    const seen: number[] = [];
    const control = interceptAfter(runtime, async (n) => {
      seen.push(n);
    });
    expect(
      (await listBarbers(owner, { locationId: kept.locationId }, { db: control })).map((x) => x.id),
    ).toEqual([kept.barberId]);
    expect(seen).toEqual([1, 2]);
    expect(await listBarbers(owner, { locationId: empty.locationId }, { db: control })).toEqual([]);

    const f = await insertLocationFixture(other);
    const racing = interceptAfter(runtime, async (n) => {
      if (n === 1) await other.sql`DELETE FROM location WHERE id = ${f.locationId}`;
    });
    const error = await rejected(listBarbers(owner, { locationId: f.locationId }, { db: racing }));
    expect(error.toResult()).toEqual({
      ok: false,
      code: 'NOT_FOUND',
      status: 404,
      message: NOT_FOUND_MESSAGE,
    });
  });

  it('getBarber returns the three versions; a deleted barber → 404', async () => {
    const t = await insertBarberFixture(other);
    await other.sql`
      UPDATE barber SET version = 2, services_version = 3, schedule_version = 4
      WHERE id = ${t.barberId}`;
    expect(await getBarber(owner, { barberId: t.barberId }, ctx())).toEqual({
      id: t.barberId,
      locationId: t.locationId,
      displayName: t.name,
      active: true,
      version: 2,
      servicesVersion: 3,
      scheduleVersion: 4,
    });
    await other.sql`DELETE FROM barber WHERE id = ${t.barberId}`;
    expect((await rejected(getBarber(owner, { barberId: t.barberId }, ctx()))).code).toBe(
      'NOT_FOUND',
    );
  });

  it('listBarbers/getBarber: missing (or null) or unknown keys → 422 naming the field', async () => {
    const b = await insertLocationFixture(other);
    expect(BARBER_MESSAGES.locationNotChosen).toBe('Chưa chọn cơ sở');
    for (const input of [{}, { locationId: null }, { locationId: ' ' }]) {
      expect((await rejected(listBarbers(owner, input as never, ctx()))).message).toBe(
        BARBER_MESSAGES.locationNotChosen,
      );
    }
    expect((await rejected(getBarber(owner, {} as never, ctx()))).message).toBe(
      BARBER_MESSAGES.idRequired,
    );
    expect(
      (await rejected(listBarbers(owner, { locationId: b.locationId, all: true } as never, ctx())))
        .message,
    ).toBe(INPUT_MESSAGES.unknownField);
  });
});
