// T005: constraints of migration 0001_catalog, exercised with plain SQL (no service layer).
import { randomBytes } from 'node:crypto';
import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import * as schema from '../../../src/server/db/schema';
import { freshDb, useFreshDb } from '../helpers/db';
import {
  expectDownUpRoundTrip,
  expectPgError,
  expectSchemaMatchesDrizzle,
} from '../helpers/schema';

const db = useFreshDb();
// One migrator client for the whole file (owner role; app_runtime grants come with 0003).
let shared: Sql | undefined;
const sql = (): Sql => (shared ??= db().client('migrator', { sessionLockTimeout: true }).sql);

let counter = 0;
/** A name unique within this file, so that tests sharing the database do not collide. */
function uniq(prefix: string): string {
  counter += 1;
  return `${prefix} ${counter}${randomBytes(2).toString('hex')}`;
}

async function insertLocation(
  s: Sql,
  values: { name?: string; phone?: string } = {},
): Promise<string> {
  const [row] = await s`
    INSERT INTO location (name, address, phone)
    VALUES (${values.name ?? uniq('Cơ sở')}, '1 Lê Lợi, Quận 1', ${values.phone ?? '0281234567'})
    RETURNING id`;
  return String(row!.id);
}

async function insertService(
  s: Sql,
  values: { name?: string; durationMin?: number; priceVnd?: number } = {},
): Promise<string> {
  const [row] = await s`
    INSERT INTO service (name, duration_min, price_vnd)
    VALUES (${values.name ?? uniq('Cắt tóc')}, ${values.durationMin ?? 30},
            ${values.priceVnd ?? 100000})
    RETURNING id`;
  return String(row!.id);
}

async function insertBarber(
  s: Sql,
  locationId: string,
  displayName = uniq('Minh'),
): Promise<string> {
  const [row] = await s`
    INSERT INTO barber (location_id, display_name) VALUES (${locationId}, ${displayName})
    RETURNING id`;
  return String(row!.id);
}

async function count(s: Sql, table: string, where: string, id: string): Promise<number> {
  const [row] = await s.unsafe(`SELECT count(*)::int AS n FROM ${table} WHERE ${where} = $1`, [id]);
  return Number(row!.n);
}

describe('0001_catalog constraints', () => {
  it("G-5/FR-001 (2) UNIQUE name_key rejects 'Cơ sở Quận 1' vs 'cơ sở quận 1'", async () => {
    const s = sql();
    const suffix = randomBytes(2).toString('hex');
    await insertLocation(s, { name: `Cơ sở Quận 1 ${suffix}` });
    await expectPgError(
      insertLocation(s, { name: `cơ sở quận 1 ${suffix}` }),
      '23505',
      'location_name_key_unique',
    );
    // Vietnamese "Đ"/"đ" fold to the same key.
    await insertLocation(s, { name: `Đa Kao ${suffix}` });
    await expectPgError(
      insertLocation(s, { name: `đa kao ${suffix}` }),
      '23505',
      'location_name_key_unique',
    );
    // Services follow the same rule (G-5).
    await insertService(s, { name: `Đắp mặt ${suffix}` });
    await expectPgError(
      insertService(s, { name: `ĐẮP MẶT ${suffix}` }),
      '23505',
      'service_name_key_unique',
    );
  });

  it('FR-004 (4)(5) barber name unique per location, allowed across locations', async () => {
    const s = sql();
    const a = await insertLocation(s);
    const b = await insertLocation(s);
    await insertBarber(s, a, 'Đức');
    await expectPgError(insertBarber(s, a, 'đức'), '23505', 'barber_location_name_key_unique');
    await expect(insertBarber(s, b, 'Đức')).resolves.toBeTypeOf('string');
  });

  it('FR-001 CHECK phone/name btrim', async () => {
    const s = sql();
    for (const phone of [
      '12345',
      'abcdefghij',
      '028123456',
      '0281234',
      '1281234567',
      '090123456a',
    ]) {
      await expectPgError(insertLocation(s, { phone }), '23514', 'location_phone_check');
    }
    await expect(insertLocation(s, { phone: '0901234567' })).resolves.toBeTypeOf('string');
    await expect(insertLocation(s, { phone: '02812345678' })).resolves.toBeTypeOf('string');
    for (const name of [' Quận 1', 'Quận 1 ', '', '   ']) {
      await expectPgError(insertLocation(s, { name }), '23514', 'location_name_check');
    }
    await expectPgError(insertService(s, { name: ' Gội ' }), '23514', 'service_name_check');
    const loc = await insertLocation(s);
    await expectPgError(insertBarber(s, loc, ' Minh'), '23514', 'barber_display_name_check');
    await expectPgError(insertBarber(s, loc, ''), '23514', 'barber_display_name_check');
  });

  it('FR-001/FR-002/FR-004 CHECK name: no whitespace of any kind at either end, not empty', async () => {
    const s = sql();
    const loc = await insertLocation(s);
    // Plain SQL per column: [constraint, INSERT of one row with the given name].
    const columns: [string, (name: string) => Promise<unknown>][] = [
      ['location_name_check', (name) => insertLocation(s, { name })],
      ['service_name_check', (name) => insertService(s, { name })],
      ['barber_display_name_check', (name) => insertBarber(s, loc, name)],
    ];
    const invalid: [string, string][] = [
      ['leading tab', '\tMinh'],
      ['trailing tab', 'Minh\t'],
      ['leading newline', '\nMinh'],
      ['trailing newline', 'Minh\n'],
      ['trailing CRLF', 'Minh\r\n'],
      ['empty', ''],
      ['spaces only', '   '],
      ['whitespace only', ' \t\r\n '],
    ];
    for (const [constraint, insert] of columns) {
      for (const [label, name] of invalid) {
        await expectPgError(insert(name), '23514', constraint).catch((error: unknown) => {
          throw new Error(`${constraint}: ${label} ${JSON.stringify(name)}`, { cause: error });
        });
      }
      const suffix = randomBytes(2).toString('hex');
      for (const name of [
        // One character (single-character names are unique per table in this file).
        'Ợ',
        `Cắt  tóc\tgội ${suffix}`,
        `Nguyễn Văn Ánh ${suffix}`,
      ]) {
        await expect(insert(name), `${constraint}: ${JSON.stringify(name)}`).resolves.toBeTypeOf(
          'string',
        );
      }
    }
  });

  it('FR-002 (4)(6) CHECK duration/price; FR-002 (3) 30 and 240 are accepted', async () => {
    const s = sql();
    for (const durationMin of [0, 15, 270, -30, 45]) {
      await expectPgError(insertService(s, { durationMin }), '23514', 'service_duration_min_check');
    }
    for (const priceVnd of [0, -1]) {
      await expectPgError(insertService(s, { priceVnd }), '23514', 'service_price_vnd_check');
    }
    await expect(insertService(s, { durationMin: 30 })).resolves.toBeTypeOf('string');
    await expect(insertService(s, { durationMin: 240 })).resolves.toBeTypeOf('string');
  });

  it('QĐ-G2-1 version columns default 1 and reject 0', async () => {
    const s = sql();
    const loc = await insertLocation(s);
    const svc = await insertService(s);
    const bar = await insertBarber(s, loc);
    const [l] = await s`SELECT version, schedule_version FROM location WHERE id = ${loc}`;
    const [v] = await s`SELECT version FROM service WHERE id = ${svc}`;
    const [b] = await s`
      SELECT version, services_version, schedule_version FROM barber WHERE id = ${bar}`;
    expect(l).toEqual({ version: 1, schedule_version: 1 });
    expect(v).toEqual({ version: 1 });
    expect(b).toEqual({ version: 1, services_version: 1, schedule_version: 1 });

    const cases: [string, string, string, string][] = [
      ['location', 'version', loc, 'location_version_check'],
      ['location', 'schedule_version', loc, 'location_schedule_version_check'],
      ['service', 'version', svc, 'service_version_check'],
      ['barber', 'version', bar, 'barber_version_check'],
      ['barber', 'services_version', bar, 'barber_services_version_check'],
      ['barber', 'schedule_version', bar, 'barber_schedule_version_check'],
    ];
    for (const [table, column, id, constraint] of cases) {
      await expectPgError(
        s.unsafe(`UPDATE ${table} SET ${column} = 0 WHERE id = $1`, [id]),
        '23514',
        constraint,
      );
      // The column is integer: version + 1 up to 2147483647 is valid (VC-4 upper bound).
      await s.unsafe(`UPDATE ${table} SET ${column} = 2147483647 WHERE id = $1`, [id]);
    }
  });

  it('D20/FR-007 (2) deleting location with a barber fails 23503 (active and inactive barber)', async () => {
    const s = sql();
    for (const active of [true, false]) {
      const loc = await insertLocation(s);
      const bar = await insertBarber(s, loc);
      await s`UPDATE barber SET active = ${active} WHERE id = ${bar}`;
      await expectPgError(
        s`DELETE FROM location WHERE id = ${loc}`,
        '23503',
        'barber_location_id_fkey',
      );
      expect(await count(s, 'location', 'id', loc)).toBe(1);
    }
    const empty = await insertLocation(s);
    await s`DELETE FROM location WHERE id = ${empty}`;
    expect(await count(s, 'location', 'id', empty)).toBe(0);
  });

  it('FR-007 (3) deleting service cascades barber_service; FR-007 (4) deleting barber cascades barber_service', async () => {
    const s = sql();
    const loc = await insertLocation(s);
    const svc1 = await insertService(s);
    const svc2 = await insertService(s);
    const bar1 = await insertBarber(s, loc);
    const bar2 = await insertBarber(s, loc);
    await s`
      INSERT INTO barber_service (barber_id, service_id)
      VALUES (${bar1}, ${svc1}), (${bar1}, ${svc2}), (${bar2}, ${svc1})`;

    await expectPgError(
      s`INSERT INTO barber_service (barber_id, service_id) VALUES (${bar1}, ${svc1})`,
      '23505',
      'barber_service_pkey',
    );

    await s`DELETE FROM service WHERE id = ${svc1}`;
    expect(await count(s, 'barber_service', 'service_id', svc1)).toBe(0);
    expect(await count(s, 'barber_service', 'barber_id', bar1)).toBe(1);

    await s`DELETE FROM barber WHERE id = ${bar1}`;
    expect(await count(s, 'barber_service', 'barber_id', bar1)).toBe(0);
    expect(await count(s, 'service', 'id', svc2)).toBe(1);

    await expectPgError(
      s`INSERT INTO barber_service (barber_id, service_id) VALUES (${bar2}, ${svc1})`,
      '23503',
      'barber_service_service_id_fkey',
    );
  });

  it('A5/FR-004 (3) trigger blocks UPDATE barber.location_id', async () => {
    const s = sql();
    const a = await insertLocation(s);
    const b = await insertLocation(s);
    const bar = await insertBarber(s, a);
    await expectPgError(
      s`UPDATE barber SET location_id = ${b} WHERE id = ${bar}`,
      '23514',
      'barber_location_id_immutable',
    );
    const [row] = await s`SELECT location_id FROM barber WHERE id = ${bar}`;
    expect(row?.location_id).toBe(a);
    // Other updates, including a no-op assignment of location_id, still work.
    await s`UPDATE barber SET location_id = ${a}, display_name = ${uniq('Tuấn')} WHERE id = ${bar}`;
  });

  it('updated_at is set by the trigger on UPDATE; created_at is kept', async () => {
    const s = sql();
    const loc = await insertLocation(s);
    await s`UPDATE location SET created_at = now() - interval '1 day',
                                updated_at = now() - interval '1 day' WHERE id = ${loc}`;
    await s`UPDATE location SET address = '2 Lê Lợi' WHERE id = ${loc}`;
    const [row] = await s`
      SELECT now() - created_at > interval '1 hour' AS old_created,
             now() - updated_at < interval '1 hour' AS fresh_updated
      FROM location WHERE id = ${loc}`;
    expect(row).toEqual({ old_created: true, fresh_updated: true });
  });

  it('NFR-006 barber has only id, location_id, display_name, name_key, active, version columns, timestamps', async () => {
    const rows = await sql()`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'barber' ORDER BY column_name`;
    expect(rows.map((r) => r.column_name)).toEqual(
      [
        'active',
        'created_at',
        'display_name',
        'id',
        'location_id',
        'name_key',
        'schedule_version',
        'services_version',
        'updated_at',
        'version',
      ].sort(),
    );
  });

  it('QĐ-G2-2 primary keys default to gen_random_uuid()', async () => {
    const s = sql();
    const rows = await s`
      SELECT table_name, column_name, data_type, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'id'
        AND table_name IN ('location', 'service', 'barber') ORDER BY table_name`;
    expect(rows).toEqual(
      ['barber', 'location', 'service'].map((table) => ({
        table_name: table,
        column_name: 'id',
        data_type: 'uuid',
        column_default: 'gen_random_uuid()',
      })),
    );
    // Random v4 values: the version nibble is 4.
    const id = await insertLocation(s);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('FR-013→F3 barber has UNIQUE (id, location_id)', async () => {
    const [row] = await sql()`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'public.barber'::regclass AND conname = 'barber_id_location_id_unique'`;
    expect(row?.def).toBe('UNIQUE (id, location_id)');
  });

  it('GT-3 src/server/db/schema.ts matches the migrated tables', async () => {
    await expectSchemaMatchesDrizzle(sql(), schema.tables);
  });

  it('T005 migration 0001 applies up then down then up cleanly', async () => {
    const scratch = await freshDb();
    try {
      await expectDownUpRoundTrip(
        scratch.client('migrator', { sessionLockTimeout: true }).sql,
        '0001',
        {
          relations: ['location', 'service', 'barber', 'barber_service'],
          functions: ['set_updated_at', 'barber_block_location_change'],
          extensions: ['btree_gist'],
        },
      );
    } finally {
      await scratch.drop();
    }
  });
});
