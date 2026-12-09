// T007: append-only service_audit, role separation and privileges (migration 0003_audit_roles).
// Privilege tests connect as the real roles: app_runtime for the application, app_migrator for
// the owner.
import { randomBytes, randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { migrateDown, migrateUp } from '../../../scripts/migrate.mjs';
import { APP_ROLES } from '../global-setup';
import { freshDb, useFreshDb, withAdmin } from '../helpers/db';
import { expectDownUpRoundTrip, expectPgError } from '../helpers/schema';

const db = useFreshDb();
let runtimeSql: Sql | undefined;
let migratorSql: Sql | undefined;
const runtime = (): Sql =>
  (runtimeSql ??= db().client('runtime', { sessionLockTimeout: true }).sql);
const migrator = (): Sql =>
  (migratorSql ??= db().client('migrator', { sessionLockTimeout: true }).sql);

const CATALOG_TABLES = [
  'barber',
  'barber_service',
  'barber_time_off',
  'location',
  'location_closure',
  'opening_hours',
  'service',
  'shift_exception',
  'shift_template',
];

async function newService(s: Sql): Promise<{ id: string; name: string }> {
  const name = `Cắt tóc ${randomBytes(4).toString('hex')}`;
  const [row] = await s`
    INSERT INTO service (name, duration_min, price_vnd) VALUES (${name}, 30, 100000)
    RETURNING id`;
  return { id: String(row!.id), name };
}

async function addAudit(s: Sql, serviceId: string, serviceName: string): Promise<number> {
  const changes = [{ field: 'price_vnd', before: 100000, after: 120000 }];
  const [row] = await s`
    INSERT INTO service_audit (service_id, service_name, action, changes, actor_user_id, actor_name)
    VALUES (${serviceId}, ${serviceName}, 'update', ${JSON.stringify(changes)}::jsonb, ${randomUUID()},
            'Chủ thương hiệu')
    RETURNING id`;
  return Number(row!.id);
}

async function auditCount(s: Sql, serviceId: string): Promise<number> {
  const [row] =
    await s`SELECT count(*)::int AS n FROM service_audit WHERE service_id = ${serviceId}`;
  return Number(row!.n);
}

describe('0003_audit_roles', () => {
  it('T007 tests run as the real roles (current_user is app_runtime / app_migrator)', async () => {
    const [r] = await runtime()`SELECT current_user AS u`;
    const [m] = await migrator()`SELECT current_user AS u`;
    expect([r?.u, m?.u]).toEqual(['app_runtime', 'app_migrator']);
  });

  it('GT-10 globalSetup roles can log in and have no superuser, createdb or createrole', async () => {
    const rows = await withAdmin(
      (admin) => admin`
        SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
        FROM pg_roles WHERE rolname IN ${admin(APP_ROLES as string[])} ORDER BY rolname`,
    );
    expect(rows).toEqual(
      ['app_migrator', 'app_runtime'].map((rolname) => ({
        rolname,
        rolcanlogin: true,
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolbypassrls: false,
      })),
    );
  });

  it('FR-003 (4) app_runtime cannot UPDATE or DELETE service_audit', async () => {
    const s = runtime();
    const svc = await newService(s);
    const id = await addAudit(s, svc.id, svc.name);
    await expectPgError(s`UPDATE service_audit SET actor_name = 'x' WHERE id = ${id}`, '42501');
    await expectPgError(s`DELETE FROM service_audit WHERE id = ${id}`, '42501');
    await expectPgError(s`TRUNCATE service_audit`, '42501');
    const [row] = await s`SELECT actor_name FROM service_audit WHERE id = ${id}`;
    expect(row?.actor_name).toBe('Chủ thương hiệu');
  });

  it('FR-003 (4) trigger blocks UPDATE/DELETE/TRUNCATE even for app_migrator', async () => {
    const s = migrator();
    const svc = await newService(s);
    const id = await addAudit(s, svc.id, svc.name);
    const before = await auditCount(s, svc.id);
    for (const statement of [
      s`UPDATE service_audit SET actor_name = 'x' WHERE id = ${id}`,
      s`DELETE FROM service_audit WHERE id = ${id}`,
      s`TRUNCATE service_audit`,
    ]) {
      await expectPgError(statement, 'P0001', 'service_audit_append_only');
    }
    expect(await auditCount(s, svc.id)).toBe(before);
  });

  it('FR-003 (2) service_audit rows survive deleting the service', async () => {
    const s = runtime();
    const svc = await newService(s);
    await addAudit(s, svc.id, svc.name);
    await addAudit(s, svc.id, svc.name);
    await s`DELETE FROM service WHERE id = ${svc.id}`;
    const [gone] = await s`SELECT count(*)::int AS n FROM service WHERE id = ${svc.id}`;
    expect(gone?.n).toBe(0);
    const rows = await s`
      SELECT service_name FROM service_audit WHERE service_id = ${svc.id} ORDER BY id`;
    expect(rows.map((r) => r.service_name)).toEqual([svc.name, svc.name]);
    // The log also accepts a service id that no longer exists (e.g. the "delete" entry).
    await addAudit(s, randomUUID(), 'Đã xóa');
  });

  it('QĐ-G2-2 service_audit.id is an identity the client cannot supply; action is checked', async () => {
    const s = runtime();
    const svc = await newService(s);
    const first = await addAudit(s, svc.id, svc.name);
    const second = await addAudit(s, svc.id, svc.name);
    expect(second).toBeGreaterThan(first);
    const [stored] =
      await s`SELECT jsonb_typeof(changes) AS t FROM service_audit WHERE id = ${first}`;
    expect(stored?.t).toBe('array');
    await expectPgError(
      s`INSERT INTO service_audit (id, service_id, service_name, action, changes, actor_user_id, actor_name)
        VALUES (1, ${svc.id}, ${svc.name}, 'update', '[]', ${randomUUID()}, 'x')`,
      '428C9',
    );
    await expectPgError(
      s`INSERT INTO service_audit (service_id, service_name, action, changes, actor_user_id, actor_name)
        VALUES (${svc.id}, ${svc.name}, 'rename', '[]', ${randomUUID()}, 'x')`,
      '23514',
      'service_audit_action_check',
    );
  });

  it('TM-24 app_runtime cannot CREATE TABLE or DROP TABLE', async () => {
    const s = runtime();
    await expectPgError(s`CREATE TABLE runtime_probe (id int)`, '42501');
    await expectPgError(s`CREATE SCHEMA runtime_probe`, '42501');
    await expectPgError(
      s`CREATE FUNCTION runtime_probe() RETURNS int AS 'SELECT 1' LANGUAGE sql`,
      '42501',
    );
    for (const table of ['location', 'service_audit', 'schema_migrations']) {
      await expectPgError(s.unsafe(`DROP TABLE ${table}`), '42501');
      await expectPgError(s.unsafe(`ALTER TABLE ${table} ADD COLUMN probe int`), '42501');
    }
    await expectPgError(s`SELECT * FROM schema_migrations`, '42501');
    await expectPgError(s`ALTER TABLE location DISABLE TRIGGER ALL`, '42501');
    const [probe] = await migrator()`SELECT to_regclass('public.runtime_probe') AS t`;
    expect(probe?.t).toBeNull();
  });

  it('TM-24 app_runtime has exactly DML on catalog tables and SELECT, INSERT on service_audit', async () => {
    const rows = await migrator()`
      SELECT table_name, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee = 'app_runtime'
      GROUP BY table_name ORDER BY table_name`;
    expect(rows).toEqual(
      [...CATALOG_TABLES, 'service_audit'].sort().map((table) => ({
        table_name: table,
        privs: table === 'service_audit' ? 'INSERT,SELECT' : 'DELETE,INSERT,SELECT,UPDATE',
      })),
    );
    // The grants work for real: one full DML cycle as app_runtime on a catalog table.
    const s = runtime();
    const svc = await newService(s);
    await s`UPDATE service SET price_vnd = 120000 WHERE id = ${svc.id}`;
    await s`DELETE FROM service WHERE id = ${svc.id}`;
    // Tables are owned by app_migrator, never by the runtime role.
    const owners = await migrator()`
      SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public'`;
    expect(owners.map((r) => r.tableowner)).toEqual(['app_migrator']);
  });

  it('TM-24 app_runtime privileges on every relation of public match the hand-written table exactly', async () => {
    // Every table of the schema must be listed here: a new table without an entry, a listed
    // table that is gone, a missing or an extra privilege all fail. schema_migrations is listed
    // with no privilege (the runtime role never reads it).
    const DML = ['DELETE', 'INSERT', 'SELECT', 'UPDATE'];
    const expectedTables: Record<string, string[]> = {
      barber: DML,
      barber_service: DML,
      barber_time_off: DML,
      location: DML,
      location_closure: DML,
      opening_hours: DML,
      schema_migrations: [],
      service: DML,
      service_audit: ['INSERT', 'SELECT'],
      shift_exception: DML,
      shift_template: DML,
    };
    // The identity sequence of service_audit needs no grant (identity values are drawn by the
    // server); app_runtime gets nothing on any sequence.
    const expectedSequences: Record<string, string[]> = { service_audit_id_seq: [] };

    const s = migrator();
    const [version] = await s`SELECT current_setting('server_version_num')::int AS n`;
    // MAINTAIN exists from PostgreSQL 17.
    const tablePrivileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES']
      .concat(['TRIGGER'], Number(version!.n) >= 170000 ? ['MAINTAIN'] : [])
      .sort();
    // has_*_privilege gives the effective privileges (direct, through PUBLIC or a member role).
    const actual = async (kinds: string[], fn: string, privileges: string[]) => {
      const rows = await s.unsafe(
        `SELECT c.relname AS name, p.privilege
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN unnest($2::text[]) AS p(privilege)
           ON ${fn}('app_runtime', c.oid, p.privilege)
         WHERE n.nspname = 'public' AND c.relkind::text = ANY ($1::text[])
         ORDER BY c.relname, p.privilege`,
        [kinds, privileges],
      );
      const result: Record<string, string[]> = {};
      for (const row of rows) {
        const list = (result[String(row.name)] ??= []);
        if (row.privilege !== null) list.push(String(row.privilege));
      }
      return result;
    };
    const sorted = (map: Record<string, string[]>) =>
      Object.fromEntries(
        Object.entries(map).map(([name, privs]) => [name, [...privs].sort()] as const),
      );
    // Tables, partitioned tables, views, materialized views, foreign tables.
    expect(await actual(['r', 'p', 'v', 'm', 'f'], 'has_table_privilege', tablePrivileges)).toEqual(
      sorted(expectedTables),
    );
    expect(await actual(['S'], 'has_sequence_privilege', ['SELECT', 'UPDATE', 'USAGE'])).toEqual(
      sorted(expectedSequences),
    );
  });

  it('TM-24 no default privileges are set for or granted to app_runtime', async () => {
    const [row] = await migrator()`
      SELECT count(*)::int AS n FROM pg_default_acl d
      WHERE d.defaclrole = 'app_runtime'::regrole
         OR EXISTS (SELECT 1 FROM aclexplode(d.defaclacl) a
                    WHERE a.grantee = 'app_runtime'::regrole)`;
    expect(row?.n).toBe(0);
  });

  it('NFR-006 after all F1 migrations: no column named customer_* or containing customer data; phone exists only on location', async () => {
    const rows = await migrator()`
      SELECT table_name || '.' || column_name AS col FROM information_schema.columns
      WHERE table_schema = 'public' ORDER BY 1`;
    const columns = rows.map((r) => String(r.col));
    expect(columns.length).toBeGreaterThan(0);
    const personal = /(customer|client|khach|email|phone|birth|gender|cccd|id_card|full_name)/i;
    expect(columns.filter((c) => personal.test(c))).toEqual(['location.phone']);
    // The only people named in F1 are barbers (display name) and audit actors (staff).
    expect(columns.filter((c) => /name$/.test(c) && !c.endsWith('name_key'))).toEqual([
      'barber.display_name',
      'location.name',
      'schema_migrations.name',
      'service.name',
      'service_audit.actor_name',
      'service_audit.service_name',
    ]);
  });

  it('T007 migration 0003 applies up then down then up cleanly', async () => {
    const scratch = await freshDb();
    try {
      const s = scratch.client('migrator', { sessionLockTimeout: true }).sql;
      await expectDownUpRoundTrip(s, '0003', {
        relations: ['service_audit'],
        functions: ['service_audit_block_change'],
      });
    } finally {
      await scratch.drop();
    }
  });

  it('T007 down of 0003 revokes every app_runtime grant', async () => {
    const scratch = await freshDb();
    try {
      const s = scratch.client('migrator', { sessionLockTimeout: true }).sql;
      expect(await migrateDown(s)).toEqual(['0003']);
      const [row] = await s`
        SELECT count(*)::int AS n FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND grantee = 'app_runtime'`;
      expect(row?.n).toBe(0);
      await migrateUp(s);
    } finally {
      await scratch.drop();
    }
  });
});
