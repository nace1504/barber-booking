// T009: mapDbError on real Postgres errors raised by the constraints of migrations 0001-0003
// (ADR-0002 Q3, FR-007 + D8).
import { randomBytes } from 'node:crypto';
import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { DB_MESSAGES, mapDbError, type DbErrorContext } from '../../../src/server/db/errors';
import type { ErrorResult } from '../../../src/server/errors';
import { useFreshDb } from '../helpers/db';

const db = useFreshDb();
// Runtime client for ordinary writes (as the app); migrator for the test-only table and the
// audit trigger (app_runtime has no UPDATE on service_audit at all).
let runtimeSql: Sql | undefined;
let migratorSql: Sql | undefined;
const runtime = (): Sql =>
  (runtimeSql ??= db().client('runtime', { sessionLockTimeout: true }).sql);
const migrator = (): Sql =>
  (migratorSql ??= db().client('migrator', { sessionLockTimeout: true }).sql);

const uniq = (prefix: string) => `${prefix} ${randomBytes(3).toString('hex')}`;

async function mapped(action: Promise<unknown>, context?: DbErrorContext): Promise<ErrorResult> {
  const error: unknown = await action.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'expected the statement to fail').toBeDefined();
  return mapDbError(error, context).toResult();
}

const rule = (message: string): ErrorResult => ({
  ok: false,
  code: 'RULE_VIOLATION',
  status: 409,
  message,
});

async function insertLocation(s: Sql, name = uniq('Cơ sở')): Promise<string> {
  const [row] = await s`
    INSERT INTO location (name, address, phone) VALUES (${name}, '1 Lê Lợi', '0281234567')
    RETURNING id`;
  return String(row!.id);
}

async function insertBarber(s: Sql, locationId: string, name = uniq('Minh')): Promise<string> {
  const [row] = await s`
    INSERT INTO barber (location_id, display_name) VALUES (${locationId}, ${name}) RETURNING id`;
  return String(row!.id);
}

describe('mapDbError on real constraint violations', () => {
  it('ADR-0002 Q3 23505 on location name_key → RULE_VIOLATION "tên đã tồn tại"', async () => {
    const s = runtime();
    const name = uniq('Cơ sở Quận 1');
    await insertLocation(s, name);
    expect(await mapped(insertLocation(s, name.toLowerCase()))).toEqual(
      rule(DB_MESSAGES.locationNameTaken),
    );
    expect(DB_MESSAGES.locationNameTaken).toBe('Tên cơ sở đã tồn tại');

    const service = uniq('Cắt tóc');
    const insertService = (n: string) =>
      s`INSERT INTO service (name, duration_min, price_vnd) VALUES (${n}, 30, 100000)`;
    await insertService(service);
    expect(await mapped(insertService(service.toUpperCase()))).toEqual(
      rule('Tên dịch vụ đã tồn tại'),
    );

    const loc = await insertLocation(s);
    await insertBarber(s, loc, 'Minh');
    expect(await mapped(insertBarber(s, loc, 'minh'))).toEqual(
      rule('Tên thợ đã tồn tại ở cơ sở này'),
    );
  });

  it('ADR-0002 Q3 23P01 on shift_template → "trùng ca" (also shift_exception)', async () => {
    const s = runtime();
    const barber = await insertBarber(s, await insertLocation(s));
    const template = (start: number, end: number) => s`
      INSERT INTO shift_template (barber_id, weekday, start_min, end_min)
      VALUES (${barber}, 1, ${start}, ${end})`;
    await template(540, 720);
    expect(await mapped(template(660, 840))).toEqual(rule('Ca làm việc bị trùng với ca khác'));

    const exception = (start: number, end: number) => s`
      INSERT INTO shift_exception (barber_id, work_date, start_min, end_min)
      VALUES (${barber}, '2026-12-08', ${start}, ${end})`;
    await exception(540, 720);
    expect(await mapped(exception(600, 660))).toEqual(rule(DB_MESSAGES.shiftOverlap));
  });

  it('ADR-0002 Q3 23P01 on closures → "trùng ngày nghỉ" (location_closure, barber_time_off)', async () => {
    const s = runtime();
    const loc = await insertLocation(s);
    const closure = (days: string) =>
      s`INSERT INTO location_closure (location_id, days) VALUES (${loc}, ${days}::daterange)`;
    await closure('[2026-12-24,2026-12-27)');
    expect(await mapped(closure('[2026-12-26,2026-12-28)'))).toEqual(
      rule('Ngày nghỉ bị trùng với ngày nghỉ đã có'),
    );

    const barber = await insertBarber(s, loc);
    const timeOff = (days: string) =>
      s`INSERT INTO barber_time_off (barber_id, days) VALUES (${barber}, ${days}::daterange)`;
    await timeOff('[2026-12-24,2026-12-27)');
    expect(await mapped(timeOff('[2026-12-20,2026-12-25)'))).toEqual(
      rule(DB_MESSAGES.closureOverlap),
    );
  });

  it('ADR-0002 Q3 / FR-007 23503 from barber → "phải xóa thợ trước"', async () => {
    const s = runtime();
    const loc = await insertLocation(s);
    await insertBarber(s, loc);
    expect(
      await mapped(s`DELETE FROM location WHERE id = ${loc}`, { operation: 'delete' }),
    ).toEqual(rule('Cơ sở còn thợ, phải xóa thợ trước'));
  });

  it('D8 23503 from a test-only referencing table → "chỉ có thể ngừng hoạt động"', async () => {
    // Stands in for F3's appointment table; created in this test database only, never migrated.
    const m = migrator();
    await m`
      CREATE TABLE test_ref_location (
        id serial PRIMARY KEY,
        location_id uuid NOT NULL REFERENCES location (id) ON DELETE RESTRICT)`;
    const loc = await insertLocation(m);
    await m`INSERT INTO test_ref_location (location_id) VALUES (${loc})`;
    expect(
      await mapped(m`DELETE FROM location WHERE id = ${loc}`, { operation: 'delete' }),
    ).toEqual(rule('Dữ liệu đang được sử dụng nên không thể xóa, chỉ có thể ngừng hoạt động'));
    await m`DROP TABLE test_ref_location`;
  });

  it('QĐ-G2-1 23503 outside a delete (referenced row is gone) → NOT_FOUND', async () => {
    const s = runtime();
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await mapped(insertBarber(s, missing))).code).toBe('NOT_FOUND');
  });

  it('ADR-0002 Q3 23514 → VALIDATION_ERROR', async () => {
    const s = runtime();
    expect(
      await mapped(
        s`INSERT INTO location (name, address, phone) VALUES (${uniq('Cơ sở')}, 'x', '12345')`,
      ),
    ).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      status: 422,
      message: 'Dữ liệu không hợp lệ',
    });
    expect(
      (await mapped(s`INSERT INTO service (name, duration_min, price_vnd) VALUES ('A', 45, 1)`))
        .code,
    ).toBe('VALIDATION_ERROR');
  });

  it('A5 trigger barber_location_id_immutable (23514) → VALIDATION_ERROR like a CHECK', async () => {
    const s = runtime();
    const barber = await insertBarber(s, await insertLocation(s));
    const other = await insertLocation(s);
    expect(await mapped(s`UPDATE barber SET location_id = ${other} WHERE id = ${barber}`)).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      status: 422,
      message: 'Không thể chuyển thợ sang cơ sở khác',
    });
  });

  it('FR-003 (4) trigger service_audit_append_only (P0001) and 42501 fall into INTERNAL_ERROR', async () => {
    const m = migrator();
    const [row] = await m`
      INSERT INTO service_audit (service_id, service_name, action, changes, actor_user_id, actor_name)
      VALUES (gen_random_uuid(), 'Cắt tóc', 'create', '{}'::jsonb, gen_random_uuid(), 'Chủ')
      RETURNING id`;
    const internal = {
      ok: false,
      code: 'INTERNAL_ERROR',
      status: 500,
      message: 'Đã có lỗi xảy ra, vui lòng thử lại sau',
    };
    expect(
      await mapped(m`UPDATE service_audit SET actor_name = 'X' WHERE id = ${String(row!.id)}`),
    ).toEqual(internal);
    expect(await mapped(runtime()`DELETE FROM service_audit`)).toEqual(internal);
  });
});
