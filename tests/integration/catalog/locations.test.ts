// T015: createLocation, updateLocation, listLocations, getLocation through the service layer on
// real Postgres (FR-001 (1)-(7), FR-016 (2), NFR-002, NFR-004, G-5, GA-1, GA-2, GA-10, RP-3,
// QĐ-G2-1, C2, C3). VC-3 / VC-4 / VC-13 / FR-016 / RP-2 run on the rows of cases.ts and
// read-cases.ts (tests/integration/write-ops/).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import {
  createLocation,
  getLocation,
  listLocations,
  updateLocation,
} from '../../../src/server/catalog/index';
import { LOCATION_MESSAGES } from '../../../src/server/catalog/schemas/location';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { AppError } from '../../../src/server/errors';
import { NAME_REJECTION_MESSAGES } from '../../../src/lib/normalize';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import {
  insertLocationFixture,
  locationSnapshot,
  MISSING_ROW_ID,
  TEST_OWNER,
  uniqueName,
} from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
});

afterEach(() => {
  testHooks.reset();
});

const ctx = () => ({ db: runtime });
const owner = TEST_OWNER;

function manager(locationId: string): Actor {
  return { userId: 'manager-1', displayName: 'Quản lý', role: 'manager', locationId };
}

/** Plan "Bảng mã lỗi", word for word (C3). */
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const FORBIDDEN_MESSAGE = 'Bạn không có quyền thực hiện thao tác này';

async function locationCount(): Promise<number> {
  const [row] = await other.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM location`;
  return row!.n;
}

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

const valid = (name: string) => ({ name, address: 'Số 1 Đường Lê Lợi', phone: '0281234567' });

describe('FR-001 create', () => {
  it('FR-001 (1) creates an active location listed for the owner', async () => {
    const name = uniqueName('Cơ sở Quận');
    const created = await createLocation(owner, valid(name), ctx());
    expect(created).toEqual({ ok: true, id: expect.any(String), newVersion: 1 });
    const listed = (await listLocations(owner, ctx())).find((l) => l.id === created.id);
    expect(listed).toEqual({
      id: created.id,
      name,
      address: 'Số 1 Đường Lê Lợi',
      phone: '0281234567',
      active: true,
      version: 1,
      scheduleVersion: 1,
    });
    expect(await getLocation(owner, { locationId: created.id }, ctx())).toEqual(listed);
  });

  it('FR-001 (2) rejects " cơ sở quận 1 " when "Cơ sở Quận 1" exists, count unchanged (NFD and Đ/đ variants)', async () => {
    await createLocation(owner, valid('Cơ sở Quận 1'), ctx());
    await createLocation(owner, valid('Cơ sở Đống Đa'), ctx());
    const count = await locationCount();
    for (const name of [
      ' cơ sở quận 1 ',
      'CƠ SỞ QUẬN 1',
      ' cơ sở quận 1 '.normalize('NFD'),
      'cơ sở đống đa',
      'CƠ SỞ ĐỐNG ĐA'.normalize('NFD'),
    ]) {
      const error = await rejected(createLocation(owner, valid(name), ctx()));
      expect(error.code, name).toBe('RULE_VIOLATION');
      expect(error.status).toBe(409);
      expect(error.message).toBe(DB_MESSAGES.locationNameTaken);
      expect(error.message).toContain('đã tồn tại');
    }
    expect(await locationCount()).toBe(count);
  });

  it('FR-001 (3) missing name/address/phone → VALIDATION_ERROR naming the field, count unchanged', async () => {
    const count = await locationCount();
    const base = valid(uniqueName('Cơ sở'));
    const cases: [string, Record<string, unknown>, string][] = [
      ['name', { address: base.address, phone: base.phone }, NAME_REJECTION_MESSAGES.empty],
      ['address', { name: base.name, phone: base.phone }, LOCATION_MESSAGES.addressRequired],
      ['phone', { name: base.name, address: base.address }, LOCATION_MESSAGES.phoneRequired],
      ['empty name', { ...base, name: '' }, NAME_REJECTION_MESSAGES.empty],
      ['empty phone', { ...base, phone: '' }, LOCATION_MESSAGES.phoneRequired],
    ];
    for (const [label, input, message] of cases) {
      const error = await rejected(createLocation(owner, input as never, ctx()));
      expect(error.code, label).toBe('VALIDATION_ERROR');
      expect(error.status).toBe(422);
      expect(error.message, label).toBe(message);
    }
    expect(NAME_REJECTION_MESSAGES.empty).toBe('Tên không được để trống');
    expect(LOCATION_MESSAGES.addressRequired).toBe('Địa chỉ không được để trống');
    expect(LOCATION_MESSAGES.phoneRequired).toBe('Số điện thoại không được để trống');
    expect(await locationCount()).toBe(count);
  });

  it('FR-001 (3) whitespace-only name/address → VALIDATION_ERROR (edge)', async () => {
    const count = await locationCount();
    const base = valid(uniqueName('Cơ sở'));
    for (const [input, message] of [
      [{ ...base, name: '   ' }, NAME_REJECTION_MESSAGES.empty],
      [{ ...base, name: ' 　 ' }, NAME_REJECTION_MESSAGES.empty],
      [{ ...base, address: ' \t ' }, LOCATION_MESSAGES.addressRequired],
    ] as const) {
      const error = await rejected(createLocation(owner, input, ctx()));
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.message).toBe(message);
    }
    expect(await locationCount()).toBe(count);
  });

  it('FR-001 (4) phones 0281234567 and 0901234567 are accepted; GA-1 stored normalized', async () => {
    for (const [phone, stored] of [
      ['0281234567', '0281234567'],
      ['0901234567', '0901234567'],
      ['+84 90 123 4567', '0901234567'],
      ['090.123.4567', '0901234567'],
      ['02212345678', '02212345678'],
    ] as const) {
      const created = await createLocation(owner, { ...valid(uniqueName('Cơ sở')), phone }, ctx());
      expect((await getLocation(owner, { locationId: created.id }, ctx())).phone, phone).toBe(
        stored,
      );
    }
  });

  it('FR-001 (5) phones 12345 and abcdefghij are rejected with "Số điện thoại không hợp lệ"', async () => {
    const count = await locationCount();
    for (const phone of ['12345', 'abcdefghij', '0123456789', '090123456789']) {
      const error = await rejected(
        createLocation(owner, { ...valid(uniqueName('Cơ sở')), phone }, ctx()),
      );
      expect(error.code, phone).toBe('VALIDATION_ERROR');
      expect(error.message).toBe('Số điện thoại không hợp lệ');
    }
    expect(await locationCount()).toBe(count);
  });

  it('GA-2 name of 100 characters accepted, 101 rejected; address 200 accepted, 201 rejected', async () => {
    const name100 = `Cơ sở ${'ạ'.repeat(94)}`;
    expect(Array.from(name100)).toHaveLength(100);
    await expect(createLocation(owner, valid(name100), ctx())).resolves.toMatchObject({
      ok: true,
    });
    const nameError = await rejected(createLocation(owner, valid(`${name100}ạ`), ctx()));
    expect(nameError.code).toBe('VALIDATION_ERROR');
    expect(nameError.message).toBe('Tên dài tối đa 100 ký tự');

    const address200 = 'đ'.repeat(200);
    await expect(
      createLocation(owner, { ...valid(uniqueName('Cơ sở')), address: address200 }, ctx()),
    ).resolves.toMatchObject({ ok: true });
    const addressError = await rejected(
      createLocation(owner, { ...valid(uniqueName('Cơ sở')), address: `${address200}đ` }, ctx()),
    );
    expect(addressError.code).toBe('VALIDATION_ERROR');
    expect(addressError.message).toBe('Địa chỉ dài tối đa 200 ký tự');
  });

  it('R6-1 address with a control, invisible, bidi or separator character → 422 naming the address, nothing written', async () => {
    const count = await locationCount();
    const ch = (code: number) => String.fromCharCode(code);
    const forbidden: [string, string][] = [
      ['U+0000', ch(0x0000)],
      ['tab', '\t'],
      ['LF', '\n'],
      ['CRLF', '\r\n'],
      ['U+202E', ch(0x202e)],
      ['U+200B', ch(0x200b)],
      ['U+2028', ch(0x2028)],
      ['U+2029', ch(0x2029)],
      ['lone surrogate', ch(0xd83d)],
    ];
    for (const [label, bad] of forbidden) {
      const address = `Số 1${bad}Đường Lê Lợi`;
      const error = await rejected(
        createLocation(owner, { ...valid(uniqueName('Cơ sở')), address }, ctx()),
      );
      expect(error.code, label).toBe('VALIDATION_ERROR');
      expect(error.status).toBe(422);
      expect(error.message, label).toBe(LOCATION_MESSAGES.addressInvalidCharacter);
    }
    expect(LOCATION_MESSAGES.addressInvalidCharacter).toBe(
      'Địa chỉ chứa ký tự không hợp lệ (xuống dòng, tab hoặc ký tự ẩn)',
    );
    expect(await locationCount()).toBe(count);
  });

  it('R6-1 Vietnamese address with diacritics and inner spaces is kept; edge white space trimmed', async () => {
    const address = 'Số 12  Đường Nguyễn Thị Minh Khai, Phường Bến Nghé, Quận 1';
    const created = await createLocation(
      owner,
      { ...valid(uniqueName('Cơ sở')), address: `\t ${address.normalize('NFD')}\r\n` },
      ctx(),
    );
    expect((await getLocation(owner, { locationId: created.id }, ctx())).address).toBe(address);
  });

  it('R6-2 a 1 MB name/address/phone → 422 naming the field at once, nothing written', async () => {
    const count = await locationCount();
    const huge = 'ạ'.repeat(1024 * 1024);
    for (const [field, message] of [
      ['name', 'Tên dài tối đa 100 ký tự'],
      ['address', LOCATION_MESSAGES.addressTooLong],
      ['phone', LOCATION_MESSAGES.phoneInvalid],
    ] as const) {
      const error = await rejected(
        createLocation(owner, { ...valid(uniqueName('Cơ sở')), [field]: huge }, ctx()),
      );
      expect(error.code, field).toBe('VALIDATION_ERROR');
      expect(error.message, field).toBe(message);
    }
    const f = await insertLocationFixture(other);
    const error = await rejected(
      updateLocation(owner, { ...valid(f.name), locationId: huge, expectedVersion: 1 }, ctx()),
    );
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toBe(LOCATION_MESSAGES.idInvalid);
    expect(await locationCount()).toBe(count + 1);
  });

  it('RP-3 GA-2 a name sent in NFD with edge spaces is stored in NFC, trimmed', async () => {
    const name = uniqueName('Cơ sở Thủ Đức');
    const created = await createLocation(owner, valid(`  ${name.normalize('NFD')} `), ctx());
    expect((await getLocation(owner, { locationId: created.id }, ctx())).name).toBe(name);
  });

  it('NFR-002 zod strict: unknown key ("active") rejected on create, nothing written', async () => {
    const count = await locationCount();
    const error = await rejected(
      createLocation(owner, { ...valid(uniqueName('Cơ sở')), active: false } as never, ctx()),
    );
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toBe(INPUT_MESSAGES.unknownField);
    expect(await locationCount()).toBe(count);
  });

  it('FR-016 (2) manager cannot create a location; null actor → UNAUTHENTICATED', async () => {
    const own = await insertLocationFixture(other);
    const count = await locationCount();
    const error = await rejected(
      createLocation(manager(own.locationId), valid(uniqueName('Cơ sở')), ctx()),
    );
    expect(error.code).toBe('FORBIDDEN');
    expect(error.message).toBe(FORBIDDEN_MESSAGE);
    const anonymous = await rejected(createLocation(null, valid(uniqueName('Cơ sở')), ctx()));
    expect(anonymous.code).toBe('UNAUTHENTICATED');
    expect(await locationCount()).toBe(count);
  });
});

describe('FR-001 update', () => {
  it('FR-001 (6) phone change is visible on the next read (NFR-004), version + 1', async () => {
    const f = await insertLocationFixture(other);
    const result = await updateLocation(
      owner,
      {
        locationId: f.locationId,
        name: f.name,
        address: 'Số 1 Đường Lê Lợi',
        phone: '0909 876 543',
        expectedVersion: 1,
      },
      ctx(),
    );
    expect(result).toEqual({ ok: true, newVersion: 2 });
    const read = await getLocation(owner, { locationId: f.locationId }, ctx());
    expect(read.phone).toBe('0909876543');
    expect(read.version).toBe(2);
    expect((await listLocations(owner, ctx())).find((l) => l.id === f.locationId)?.phone).toBe(
      '0909876543',
    );
  });

  it('FR-001 (7) renaming A to the name of B (other case) is rejected, A keeps its name and version', async () => {
    const a = await insertLocationFixture(other, 'Cơ sở A');
    const b = await insertLocationFixture(other, 'Cơ sở B');
    const before = await locationSnapshot(other, a.locationId);
    const error = await rejected(
      updateLocation(
        owner,
        {
          locationId: a.locationId,
          name: ` ${b.name.toUpperCase()} `,
          address: 'Số 1 Đường Lê Lợi',
          phone: '0281234567',
          expectedVersion: 1,
        },
        ctx(),
      ),
    );
    expect(error.code).toBe('RULE_VIOLATION');
    expect(error.message).toBe(DB_MESSAGES.locationNameTaken);
    expect(await locationSnapshot(other, a.locationId)).toEqual(before);
  });

  it('FR-001 (3)(5) invalid fields on update → VALIDATION_ERROR, nothing written', async () => {
    const f = await insertLocationFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    const base = {
      locationId: f.locationId,
      name: f.name,
      address: 'Số 1 Đường Lê Lợi',
      phone: '0281234567',
      expectedVersion: 1,
    };
    for (const [input, message] of [
      [{ ...base, name: ' ' }, NAME_REJECTION_MESSAGES.empty],
      [{ ...base, address: '' }, LOCATION_MESSAGES.addressRequired],
      [{ ...base, phone: '12345' }, LOCATION_MESSAGES.phoneInvalid],
      [{ ...base, name: 'Cơ sở​1' }, NAME_REJECTION_MESSAGES.invalid_character],
    ] as const) {
      const error = await rejected(updateLocation(owner, input, ctx()));
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.message).toBe(message);
    }
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });

  it('NFR-002 zod strict: unknown key ("active") rejected on update, DB unchanged', async () => {
    const f = await insertLocationFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    const error = await rejected(
      updateLocation(
        owner,
        {
          locationId: f.locationId,
          name: `${f.name} 2`,
          address: 'Số 1 Đường Lê Lợi',
          phone: '0281234567',
          expectedVersion: 1,
          active: false,
        } as never,
        ctx(),
      ),
    );
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toBe(INPUT_MESSAGES.unknownField);
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });

  it('FR-016 (2) manager of the location cannot update it; DB unchanged', async () => {
    const f = await insertLocationFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    const error = await rejected(
      updateLocation(
        manager(f.locationId),
        {
          locationId: f.locationId,
          name: `${f.name} 2`,
          address: 'Số 1 Đường Lê Lợi',
          phone: '0281234567',
          expectedVersion: 1,
        },
        ctx(),
      ),
    );
    expect(error.code).toBe('FORBIDDEN');
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });

  it('C2 an id that does not exist → 404 NOT_FOUND with the plan message', async () => {
    for (const locationId of [MISSING_ROW_ID, 'not-a-uuid']) {
      const error = await rejected(
        updateLocation(
          owner,
          {
            locationId,
            name: uniqueName('Cơ sở'),
            address: 'Số 1 Đường Lê Lợi',
            phone: '0281234567',
            expectedVersion: 1,
          },
          ctx(),
        ),
      );
      expect(error.code, locationId).toBe('NOT_FOUND');
      expect(error.status).toBe(404);
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
    }
  });

  it('C2 QĐ-G2-1 location deleted between lookup and lock → 404 NOT_FOUND, nothing written', async () => {
    const f = await insertLocationFixture(other);
    testHooks.register(
      'afterResolveBeforeLock',
      async () => {
        await other.sql`DELETE FROM location WHERE id = ${f.locationId}`;
      },
      { op: 'updateLocation', callTag: 'deleted-midway' },
    );
    const error = await rejected(
      updateLocation(
        owner,
        {
          locationId: f.locationId,
          name: `${f.name} 2`,
          address: 'Số 1 Đường Lê Lợi',
          phone: '0281234567',
          expectedVersion: 1,
        },
        { db: runtime, callTag: 'deleted-midway' },
      ),
    );
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe(NOT_FOUND_MESSAGE);
    const [row] = await other.sql`SELECT 1 FROM location WHERE id = ${f.locationId}`;
    expect(row).toBeUndefined();
  });
});

describe('admin reads', () => {
  it('FR-016 manager lists only their own location; owner lists all', async () => {
    const mine = await insertLocationFixture(other, 'Cơ sở của tôi');
    const theirs = await insertLocationFixture(other, 'Cơ sở khác');
    const managed = await listLocations(manager(mine.locationId), ctx());
    expect(managed.map((l) => l.id)).toEqual([mine.locationId]);
    const all = (await listLocations(owner, ctx())).map((l) => l.id);
    expect(all).toEqual(expect.arrayContaining([mine.locationId, theirs.locationId]));
  });

  it('FR-016 manager reads their own location; another location → FORBIDDEN; missing → NOT_FOUND', async () => {
    const mine = await insertLocationFixture(other);
    const theirs = await insertLocationFixture(other);
    const who = manager(mine.locationId);
    expect((await getLocation(who, { locationId: mine.locationId }, ctx())).id).toBe(
      mine.locationId,
    );
    expect((await rejected(getLocation(who, { locationId: theirs.locationId }, ctx()))).code).toBe(
      'FORBIDDEN',
    );
    expect((await rejected(getLocation(who, { locationId: MISSING_ROW_ID }, ctx()))).code).toBe(
      'NOT_FOUND',
    );
  });

  it('R6-G5 C2 getLocation: location deleted between the lookup and the read → 404 NOT_FOUND', async () => {
    /**
     * Wraps the runtime client: runs `afterQuery(n)` after the n-th statement (1-based) returns.
     * getLocation sends exactly two statements on ctx.db: the lookup (resolveAndAuthorize) and the
     * read of the row; deleting the row after the first one reaches the C2 branch of the read.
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
    // Control: the wrapper passes both statements through; nothing deleted → the row is read.
    const kept = await insertLocationFixture(other);
    const seen: number[] = [];
    const control = interceptAfter(runtime, async (n) => {
      seen.push(n);
    });
    expect((await getLocation(owner, { locationId: kept.locationId }, { db: control })).id).toBe(
      kept.locationId,
    );
    expect(seen).toEqual([1, 2]);

    const f = await insertLocationFixture(other);
    const racing = interceptAfter(runtime, async (n) => {
      if (n === 1) await other.sql`DELETE FROM location WHERE id = ${f.locationId}`;
    });
    const error = await rejected(getLocation(owner, { locationId: f.locationId }, { db: racing }));
    expect(error.code).toBe('NOT_FOUND');
    expect(error.status).toBe(404);
    expect(error.message).toBe(NOT_FOUND_MESSAGE);
  });

  it('GA-10 listLocations sorts by name in Vietnamese order ("Dũng" before "Đức")', async () => {
    const tag = uniqueName('');
    const names = [`Đức ${tag}`, `Dũng ${tag}`, `An ${tag}`];
    for (const name of names) await createLocation(owner, valid(name), ctx());
    const listed = (await listLocations(owner, ctx()))
      .map((l) => l.name)
      .filter((n) => n.endsWith(tag));
    expect(listed).toEqual([`An ${tag}`, `Dũng ${tag}`, `Đức ${tag}`]);
  });
});
