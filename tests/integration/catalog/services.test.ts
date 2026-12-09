// T017: createService, updateService (+ service_audit in the same transaction) and listServices
// through the service layer on real Postgres (FR-002 (1)(2)(5)(7), FR-003 (1), D3, D12, D14, GA-4,
// G-11, FR-016 (2), VC-2, VC-12, VC-13 (a)(c)(d), NFR-002, TM-10, R6-1, C2, C3). VC-3 / VC-4 /
// VC-13 (b) / FR-016 / RP-2 / VC-14 run on the rows of cases.ts and read-cases.ts.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { formatDateTime, formatPrice } from '../../../src/lib/format';
import { serviceAuditFieldLabel } from '../../../src/lib/service-audit';
import type { Actor } from '../../../src/server/auth/actor';
import { createService, listServices, updateService } from '../../../src/server/catalog/index';
import { SERVICE_MESSAGES } from '../../../src/server/catalog/schemas/service';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import type { DbClient } from '../../../src/server/db/client';
import { DB_MESSAGES } from '../../../src/server/db/errors';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import {
  auditCountOf,
  insertLocationFixture,
  insertServiceFixture,
  MISSING_ROW_ID,
  serviceSnapshot,
  TEST_OWNER,
  uniqueName,
  type ServiceFixture,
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
const ch = (code: number) => String.fromCharCode(code);

/** Plan "Bảng mã lỗi", word for word (C3). */
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';
const FORBIDDEN_MESSAGE = 'Bạn không có quyền thực hiện thao tác này';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại';

function manager(locationId: string): Actor {
  return {
    userId: '00000000-0000-4000-8000-0000000000b1',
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

type AuditRow = {
  service_name: string;
  action: string;
  changes: { field: string; before: unknown; after: unknown }[];
  actor_user_id: string;
  actor_name: string;
  /** timestamptz as returned by the test client (string or Date): read through `new Date()`. */
  occurred_at: string | Date;
};

async function auditOf(serviceId: string): Promise<AuditRow[]> {
  return other.sql<AuditRow[]>`
    SELECT service_name, action, changes, actor_user_id, actor_name, occurred_at
    FROM service_audit WHERE service_id = ${serviceId} ORDER BY id`;
}

async function serviceCount(): Promise<number> {
  const [row] = await other.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM service`;
  return row!.n;
}

/** Full update input of a fixture (description key included, R7-3), with `patch` applied. */
function edit(f: ServiceFixture, patch: Record<string, unknown> = {}) {
  return {
    serviceId: f.serviceId,
    name: f.name,
    description: null as string | null,
    durationMin: 30,
    priceVnd: 100_000,
    expectedVersion: 1,
    ...patch,
  };
}

const readService = async (id: string) =>
  (await listServices(owner, ctx())).find((s) => s.id === id);

describe('FR-002 create', () => {
  it('FR-002 (1) creates "Cắt tóc nam" 30 phút 100000: active, shown as "30 phút" and "100.000 đ"', async () => {
    const name = uniqueName('Cắt tóc nam');
    const created = await createService(owner, { name, durationMin: 30, priceVnd: 100_000 }, ctx());
    expect(created).toEqual({ ok: true, id: expect.any(String), newVersion: 1 });
    const read = await readService(created.id);
    expect(read).toEqual({
      id: created.id,
      name,
      description: null,
      durationMin: 30,
      priceVnd: 100_000,
      active: true,
      version: 1,
    });
    expect(`${read!.durationMin} phút`).toBe('30 phút');
    expect(formatPrice(read!.priceVnd)).toBe('100.000 đ');
  });

  it('FR-003 create writes one "create" entry with every set field, the actor and the name (TM-10)', async () => {
    const name = uniqueName('Gội đầu');
    const created = await createService(
      owner,
      { name, description: 'Gội và massage', durationMin: 60, priceVnd: 80_000 },
      ctx(),
    );
    const entries = await auditOf(created.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      service_name: name,
      action: 'create',
      actor_user_id: owner.userId,
      actor_name: owner.displayName,
      changes: [
        { field: 'name', before: null, after: name },
        { field: 'description', before: null, after: 'Gội và massage' },
        { field: 'duration_min', before: null, after: 60 },
        { field: 'price_vnd', before: null, after: 80_000 },
      ],
    });
  });

  it('R7-G6 create without a description (missing, null, "") → the "create" entry has no description field', async () => {
    for (const description of [undefined, null, '', '  ']) {
      const name = uniqueName('Cắt tóc');
      const input = { name, durationMin: 30, priceVnd: 100_000 };
      const created = await createService(
        owner,
        description === undefined ? input : { ...input, description },
        ctx(),
      );
      const entries = await auditOf(created.id);
      expect(entries, JSON.stringify(description)).toHaveLength(1);
      expect(entries[0]!.changes).toEqual([
        { field: 'name', before: null, after: name },
        { field: 'duration_min', before: null, after: 30 },
        { field: 'price_vnd', before: null, after: 100_000 },
      ]);
      expect(entries[0]!.changes.map((c) => c.field)).not.toContain('description');
    }
  });

  it('FR-002 (2) duplicate "cắt tóc nam" (case, NFD, edge spaces) rejected; count and log unchanged', async () => {
    const name = uniqueName('Cắt tóc nam');
    await createService(owner, { name, durationMin: 30, priceVnd: 100_000 }, ctx());
    const count = await serviceCount();
    const [audit] = await other.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM service_audit`;
    for (const dup of [name.toLowerCase(), ` ${name.toUpperCase().normalize('NFD')} `]) {
      const error = await rejected(
        createService(owner, { name: dup, durationMin: 60, priceVnd: 1 }, ctx()),
      );
      expect(error.code, dup).toBe('RULE_VIOLATION');
      expect(error.status).toBe(409);
      expect(error.message).toBe(DB_MESSAGES.serviceNameTaken);
      expect(error.message).toBe('Tên dịch vụ đã tồn tại');
    }
    expect(await serviceCount()).toBe(count);
    const [after] = await other.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM service_audit`;
    expect(after!.n).toBe(audit!.n);
  });

  it('NFR-002 invalid duration, price, name and unknown key → 422 naming the field, nothing written', async () => {
    const count = await serviceCount();
    const base = { name: uniqueName('Dịch vụ'), durationMin: 30, priceVnd: 100_000 };
    for (const [input, message] of [
      [{ ...base, durationMin: 45 }, SERVICE_MESSAGES.durationInvalid],
      [{ ...base, durationMin: 270 }, SERVICE_MESSAGES.durationInvalid],
      [{ ...base, priceVnd: 0 }, SERVICE_MESSAGES.priceInvalid],
      [{ ...base, priceVnd: 2_147_483_648 }, SERVICE_MESSAGES.priceTooHigh],
      [{ ...base, name: '   ' }, 'Tên không được để trống'],
      [{ ...base, active: false }, INPUT_MESSAGES.unknownField],
      [{ ...base, actorUserId: MISSING_ROW_ID }, INPUT_MESSAGES.unknownField],
    ] as const) {
      const error = await rejected(createService(owner, input as never, ctx()));
      expect(error.code, message).toBe('VALIDATION_ERROR');
      expect(error.status).toBe(422);
      expect(error.message).toBe(message);
    }
    expect(await serviceCount()).toBe(count);
  });

  it('R6-1 description: LF kept and CRLF stored as LF; U+0000, U+2028 → 422, nothing written', async () => {
    const lf = await createService(
      owner,
      { name: uniqueName('Dịch vụ'), description: 'Cắt\nGội', durationMin: 30, priceVnd: 1 },
      ctx(),
    );
    expect((await readService(lf.id))!.description).toBe('Cắt\nGội');
    const crlf = await createService(
      owner,
      { name: uniqueName('Dịch vụ'), description: 'Cắt\r\nGội\r\n', durationMin: 30, priceVnd: 1 },
      ctx(),
    );
    expect((await readService(crlf.id))!.description).toBe('Cắt\nGội');
    const count = await serviceCount();
    for (const bad of [ch(0), ch(0x2028)]) {
      const error = await rejected(
        createService(
          owner,
          {
            name: uniqueName('Dịch vụ'),
            description: `Cắt${bad}gội`,
            durationMin: 30,
            priceVnd: 1,
          },
          ctx(),
        ),
      );
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.message).toBe(SERVICE_MESSAGES.descriptionInvalidCharacter);
    }
    const f = await insertServiceFixture(other);
    const before = await serviceSnapshot(other, f.serviceId);
    const error = await rejected(
      updateService(owner, edit(f, { description: `A${ch(0)}B` }), ctx()),
    );
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(await serviceSnapshot(other, f.serviceId)).toEqual(before);
    expect(await serviceCount()).toBe(count + 1);
  });

  it('FR-016 (2) manager cannot create a service; null actor → UNAUTHENTICATED; nothing written', async () => {
    const own = await insertLocationFixture(other);
    const count = await serviceCount();
    const input = { name: uniqueName('Dịch vụ'), durationMin: 30, priceVnd: 1 };
    const error = await rejected(createService(manager(own.locationId), input, ctx()));
    expect(error.code).toBe('FORBIDDEN');
    expect(error.message).toBe(FORBIDDEN_MESSAGE);
    expect((await rejected(createService(null, input, ctx()))).code).toBe('UNAUTHENTICATED');
    expect(await serviceCount()).toBe(count);
  });
});

describe('FR-002 / FR-003 update', () => {
  it('FR-002 (7) price change 100000 → 120000 is visible on the next read (NFR-004), version + 1', async () => {
    const f = await insertServiceFixture(other);
    expect(await updateService(owner, edit(f, { priceVnd: 120_000 }), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    const read = await readService(f.serviceId);
    expect(read).toMatchObject({ priceVnd: 120_000, version: 2 });
    expect(formatPrice(read!.priceVnd)).toBe('120.000 đ');
  });

  it('FR-003 (1) price change writes exactly one entry: actor, time, field price_vnd (shown "Giá"), 100000 → 120000', async () => {
    const f = await insertServiceFixture(other);
    const before = new Date(Date.now() - 1000);
    await updateService(owner, edit(f, { priceVnd: 120_000 }), ctx());
    const after = new Date(Date.now() + 1000);
    const entries = await auditOf(f.serviceId);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({
      service_name: f.name,
      action: 'update',
      actor_user_id: owner.userId,
      actor_name: owner.displayName,
      changes: [{ field: 'price_vnd', before: 100_000, after: 120_000 }],
    });
    const at = new Date(entry!.occurred_at);
    expect(at.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(at.getTime()).toBeLessThanOrEqual(after.getTime());
    expect(formatDateTime(at)).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(serviceAuditFieldLabel(entry!.changes[0]!.field)).toBe('Giá');
    expect(formatPrice(entry!.changes[0]!.before as number)).toBe('100.000 đ');
    expect(formatPrice(entry!.changes[0]!.after as number)).toBe('120.000 đ');
  });

  it('D12 only the fields that changed are logged, in a fixed order, with the new name', async () => {
    const f = await insertServiceFixture(other);
    const name = `${f.name} mới`;
    await updateService(owner, edit(f, { name, description: 'Mô tả mới', durationMin: 60 }), ctx());
    const [entry] = await auditOf(f.serviceId);
    expect(entry).toMatchObject({
      service_name: name,
      changes: [
        { field: 'name', before: f.name, after: name },
        { field: 'description', before: null, after: 'Mô tả mới' },
        { field: 'duration_min', before: 30, after: 60 },
      ],
    });
  });

  it('VC-2 second update with the stale version → 409, price stays 120000, exactly one new entry', async () => {
    const f = await insertServiceFixture(other);
    await updateService(owner, edit(f, { priceVnd: 120_000 }), ctx());
    const error = await rejected(updateService(owner, edit(f, { priceVnd: 150_000 }), ctx()));
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(error.status).toBe(409);
    expect(error.message).toBe(VERSION_CONFLICT_MESSAGE);
    expect((await readService(f.serviceId))!.priceVnd).toBe(120_000);
    expect(await auditCountOf(other, f.serviceId)).toBe(1);
  });

  it('VC-12 two updates chained by newVersion → version + 2, data of the second, two entries', async () => {
    const f = await insertServiceFixture(other);
    const first = await updateService(owner, edit(f, { priceVnd: 120_000 }), ctx());
    const second = await updateService(
      owner,
      edit(f, { priceVnd: 150_000, expectedVersion: first.newVersion }),
      ctx(),
    );
    expect(second).toEqual({ ok: true, newVersion: 3 });
    expect(await readService(f.serviceId)).toMatchObject({ priceVnd: 150_000, version: 3 });
    expect(await auditCountOf(other, f.serviceId)).toBe(2);
  });

  it('VC-13 (a) same values with spaces/NFD name and empty description vs NULL → no-op, no entry', async () => {
    const f = await insertServiceFixture(other);
    const before = await serviceSnapshot(other, f.serviceId);
    const result = await updateService(
      owner,
      edit(f, { name: `  ${f.name.normalize('NFD')} `, description: '   ' }),
      ctx(),
    );
    expect(result).toEqual({ ok: true, newVersion: 1 });
    expect(await serviceSnapshot(other, f.serviceId)).toEqual(before);
    expect(before.auditEntries).toBe(0);
  });

  it('VC-13 (c) a case-only rename is a change: version + 1 and an entry', async () => {
    const f = await insertServiceFixture(other, 'cắt tóc');
    const name = f.name.replace('cắt tóc', 'Cắt Tóc');
    expect(name).not.toBe(f.name);
    expect(await updateService(owner, edit(f, { name }), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    const [entry] = await auditOf(f.serviceId);
    expect(entry!.changes).toEqual([{ field: 'name', before: f.name, after: name }]);
  });

  it('VC-13 (d) the no-op input with a stale version → 409, nothing written', async () => {
    const f = await insertServiceFixture(other);
    await other.sql`UPDATE service SET version = 4 WHERE id = ${f.serviceId}`;
    const before = await serviceSnapshot(other, f.serviceId);
    const error = await rejected(
      updateService(owner, edit(f, { description: '', expectedVersion: 3 }), ctx()),
    );
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(await serviceSnapshot(other, f.serviceId)).toEqual(before);
  });

  it('FR-002 (2) renaming to an existing name (other case) → RULE_VIOLATION, unchanged, no entry', async () => {
    const a = await insertServiceFixture(other, 'Dịch vụ A');
    const b = await insertServiceFixture(other, 'Dịch vụ B');
    const before = await serviceSnapshot(other, a.serviceId);
    const error = await rejected(
      updateService(owner, edit(a, { name: ` ${b.name.toUpperCase()} ` }), ctx()),
    );
    expect(error.code).toBe('RULE_VIOLATION');
    expect(error.message).toBe('Tên dịch vụ đã tồn tại');
    expect(await serviceSnapshot(other, a.serviceId)).toEqual(before);
  });

  it('FR-016 (2) manager cannot update a service or change its price; DB and log unchanged', async () => {
    const own = await insertLocationFixture(other);
    const f = await insertServiceFixture(other);
    const before = await serviceSnapshot(other, f.serviceId);
    const error = await rejected(
      updateService(manager(own.locationId), edit(f, { priceVnd: 1 }), ctx()),
    );
    expect(error.code).toBe('FORBIDDEN');
    expect(error.message).toBe(FORBIDDEN_MESSAGE);
    expect((await rejected(updateService(null, edit(f, { priceVnd: 1 }), ctx()))).code).toBe(
      'UNAUTHENTICATED',
    );
    expect(await serviceSnapshot(other, f.serviceId)).toEqual(before);
  });

  it('C2 a missing or non-UUID id → 404 with the plan message', async () => {
    for (const serviceId of [MISSING_ROW_ID, 'not-a-uuid']) {
      const error = await rejected(
        updateService(
          owner,
          {
            serviceId,
            name: uniqueName('Dịch vụ'),
            description: null,
            durationMin: 30,
            priceVnd: 1,
            expectedVersion: 1,
          },
          ctx(),
        ),
      );
      expect(error.code, serviceId).toBe('NOT_FOUND');
      expect(error.message).toBe(NOT_FOUND_MESSAGE);
    }
  });

  it('R7-3 (a) an edit without the description key → 422 naming the field; nothing written', async () => {
    const f = await insertServiceFixture(other);
    await other.sql`UPDATE service SET description = 'X' WHERE id = ${f.serviceId}`;
    const before = await serviceSnapshot(other, f.serviceId);
    const input: Record<string, unknown> = edit(f, { priceVnd: 120_000 });
    delete input.description;
    const error = await rejected(updateService(owner, input as never, ctx()));
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.status).toBe(422);
    expect(error.message).toBe(SERVICE_MESSAGES.descriptionRequired);
    expect(await serviceSnapshot(other, f.serviceId)).toEqual(before);
  });

  it('R7-3 (a) description "X" then an edit with description null → NULL, the log records the change', async () => {
    const f = await insertServiceFixture(other);
    await updateService(owner, edit(f, { description: 'X' }), ctx());
    expect((await readService(f.serviceId))!.description).toBe('X');
    expect(
      await updateService(owner, edit(f, { description: null, expectedVersion: 2 }), ctx()),
    ).toEqual({ ok: true, newVersion: 3 });
    const [row] = await other.sql<{ description: string | null }[]>`
      SELECT description FROM service WHERE id = ${f.serviceId}`;
    expect(row!.description).toBeNull();
    const entries = await auditOf(f.serviceId);
    expect(entries).toHaveLength(2);
    expect(entries[1]!.changes).toEqual([{ field: 'description', before: 'X', after: null }]);
    // "" is the same as null: no change, no entry.
    expect(
      await updateService(owner, edit(f, { description: '', expectedVersion: 3 }), ctx()),
    ).toEqual({ ok: true, newVersion: 3 });
    expect(await auditCountOf(other, f.serviceId)).toBe(2);
  });

  it('R7-2 the service_audit INSERT fails → INTERNAL_ERROR; price, version, log and updated_at unchanged', async () => {
    /**
     * Wraps the runtime client: inside a transaction (`sql.begin`), the statement whose text
     * starts with "INSERT INTO service_audit" throws instead of running; every other statement
     * (including `unsafe` locks) goes through. If the audit row were written outside the
     * transaction of the UPDATE, the UPDATE would already be committed when it fails.
     */
    function failingAuditClient(inner: DbClient, failed: string[]): DbClient {
      const forward = (target: object, prop: string | symbol) => {
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      };
      const wrapTx = (tx: object) =>
        new Proxy(tx, {
          apply(target, thisArg, args: unknown[]) {
            const strings = args[0];
            if (Array.isArray(strings) && /^\s*INSERT INTO service_audit\b/.test(strings[0])) {
              failed.push(strings[0] as string);
              throw new Error('injected service_audit failure');
            }
            return Reflect.apply(target as (...a: unknown[]) => unknown, thisArg, args);
          },
          get: forward,
        });
      const sql = new Proxy(inner.sql, {
        get(target, prop) {
          if (prop !== 'begin') return forward(target, prop);
          return (...args: unknown[]) => {
            const fn = args.pop() as (tx: object) => unknown;
            return target.begin(...(args as []), (tx) => fn(wrapTx(tx)));
          };
        },
      });
      return { sql, db: inner.db };
    }
    // Control: the wrapper lets a creation through until its audit INSERT, which it refuses.
    const failed: string[] = [];
    const wrapped = failingAuditClient(runtime, failed);
    const name = uniqueName('Dịch vụ');
    const createError = await rejected(
      createService(owner, { name, durationMin: 30, priceVnd: 1 }, { db: wrapped }),
    );
    expect(createError.code).toBe('INTERNAL_ERROR');
    expect(failed).toHaveLength(1);
    expect((await listServices(owner, ctx())).some((s) => s.name === name)).toBe(false);

    const f = await insertServiceFixture(other);
    const before = await serviceSnapshot(other, f.serviceId);
    // R8-3: serviceSnapshot does not read updated_at, so it is compared here, as text (keeps the
    // microseconds a JS Date would drop).
    const updatedAt = async () => {
      const [row] = await other.sql<{ updated_at: string }[]>`
        SELECT updated_at::text AS updated_at FROM service WHERE id = ${f.serviceId}`;
      return row!.updated_at;
    };
    const updatedAtBefore = await updatedAt();
    const error = await rejected(
      updateService(owner, edit(f, { priceVnd: 120_000 }), { db: wrapped }),
    );
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.status).toBe(500);
    expect(failed).toHaveLength(2);
    const after = await serviceSnapshot(other, f.serviceId);
    expect(after).toEqual(before);
    expect(after.children).toMatchObject({ service: { priceVnd: 100_000 } });
    expect(after.versions).toEqual({ 'service.version': 1 });
    expect(after.auditEntries).toBe(0);
    expect(await updatedAt()).toBe(updatedAtBefore);
    // The same edit through the plain client succeeds: the failure came only from the wrapper.
    expect(await updateService(owner, edit(f, { priceVnd: 120_000 }), ctx())).toEqual({
      ok: true,
      newVersion: 2,
    });
    // Control: a committed edit does move updated_at, so the equality above is meaningful.
    expect(await updatedAt()).not.toBe(updatedAtBefore);
  });

  it('C2 service deleted between lookup and lock → 404, nothing logged', async () => {
    const f = await insertServiceFixture(other);
    testHooks.register(
      'afterResolveBeforeLock',
      async () => {
        await other.sql`DELETE FROM service WHERE id = ${f.serviceId}`;
      },
      { op: 'updateService', callTag: 'deleted-midway' },
    );
    const error = await rejected(
      updateService(owner, edit(f, { priceVnd: 120_000 }), {
        db: runtime,
        callTag: 'deleted-midway',
      }),
    );
    expect(error.code).toBe('NOT_FOUND');
    expect(await auditCountOf(other, f.serviceId)).toBe(0);
  });
});

describe('G-11 listServices', () => {
  it('G-11 a manager lists every service of the chain, active or not, in Vietnamese order (GA-10)', async () => {
    const own = await insertLocationFixture(other);
    const tag = uniqueName('');
    const ids: string[] = [];
    for (const label of ['Đức', 'Dũng', 'An']) {
      ids.push(
        (
          await createService(
            owner,
            { name: `${label} ${tag}`, durationMin: 30, priceVnd: 1 },
            ctx(),
          )
        ).id,
      );
    }
    await other.sql`UPDATE service SET active = false WHERE id = ${ids[0]!}`;
    const listed = (await listServices(manager(own.locationId), ctx())).filter((s) =>
      s.name.endsWith(tag),
    );
    expect(listed.map((s) => s.name)).toEqual([`An ${tag}`, `Dũng ${tag}`, `Đức ${tag}`]);
    expect(listed.find((s) => s.id === ids[0])?.active).toBe(false);
    expect(await listServices(owner, ctx())).toEqual(
      expect.arrayContaining(listed.map((s) => expect.objectContaining({ id: s.id }))),
    );
  });

  it('G-11 null actor → 401; manager without a location → 403', async () => {
    expect((await rejected(listServices(null, ctx()))).code).toBe('UNAUTHENTICATED');
    const orphan: Actor = { ...manager(MISSING_ROW_ID), locationId: null };
    expect((await rejected(listServices(orphan, ctx()))).code).toBe('FORBIDDEN');
  });
});
