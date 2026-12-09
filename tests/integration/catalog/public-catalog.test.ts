// T031: publicCatalog, the customer catalog (FR-015 (2), FR-016 (5), FR-006 (1)-(5) customer side,
// FR-002 (1)(7), FR-004 (6), FR-007 (1)(3)(4), NFR-004, GA-10, TM-11, B-50). The data is written
// through the service layer (T015-T028) as the screens will, then read as a customer: no actor.
// The whole-catalog call sees the rows of every test of this file (one database per file), so the
// tests look up their own location by id (`entryOf`) or pass `locationId`.
//
// The migrator client `other` (one connection) sets lock_timeout 5s first (B-38).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  addBarberTimeOff,
  addLocationClosure,
  createBarber,
  createLocation,
  createService,
  deleteBarber,
  deleteLocation,
  deleteService,
  publicCatalog,
  renameBarber,
  setBarberActive,
  setBarberServices,
  setLocationActive,
  setServiceActive,
  updateService,
  type PublicLocation,
} from '../../../src/server/catalog/index';
import { eligibleBarbers } from '../../../src/server/catalog/internal';
import type { DbClient } from '../../../src/server/db/client';
import { STATEMENT_TIMEOUT_MS } from '../../../src/server/db/config';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy } from '../helpers/query-spy';
import { LOCATION_FIXTURE, MISSING_ROW_ID, TEST_OWNER, uniqueName } from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(async () => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
  await other.sql`SET lock_timeout = '5s'`;
});

afterEach(() => {
  testHooks.reset();
});

/** 10:00 on 01/12/2026 in Vietnam; "today" of the writes (closures). */
const NOW = new Date('2026-12-01T03:00:00Z');
const ctx = () => ({ db: runtime, now: NOW });
const read = () => ({ db: runtime });
const owner = TEST_OWNER;

/**
 * TM-11: the exact keys of each DTO, written by hand from FR-016 ("tên, địa chỉ, SĐT cơ sở; tên,
 * mô tả, thời lượng, giá dịch vụ; tên hiển thị thợ"), plus the public ids (QĐ-G2-2) and the nested
 * lists. A column added to the DTO later turns these tests red.
 */
const LOCATION_KEYS = ['address', 'id', 'name', 'phone', 'services'];
const SERVICE_KEYS = ['barbers', 'description', 'durationMin', 'id', 'name', 'priceVnd'];
const BARBER_KEYS = ['displayName', 'id'];

// --- writes through the service layer (versions read just before each write) ---

async function versionOf(table: 'location' | 'barber' | 'service', id: string, column = 'version') {
  const [row] = await other.sql<{ v: number }[]>`
    SELECT ${other.sql(column)} AS v FROM ${other.sql(table)} WHERE id = ${id}`;
  return row!.v;
}

async function newLocation(name = uniqueName('Cơ sở')): Promise<string> {
  const { id } = await createLocation(
    owner,
    { name, address: LOCATION_FIXTURE.address, phone: LOCATION_FIXTURE.phone },
    ctx(),
  );
  return id;
}

async function newService(
  name = uniqueName('Dịch vụ'),
  fields: { durationMin?: number; priceVnd?: number; description?: string } = {},
): Promise<string> {
  const { id } = await createService(
    owner,
    { name, durationMin: 30, priceVnd: 100_000, ...fields },
    ctx(),
  );
  return id;
}

async function newBarber(
  locationId: string,
  serviceIds: readonly string[] = [],
  displayName = uniqueName('Thợ'),
): Promise<string> {
  const { id } = await createBarber(owner, { locationId, displayName }, ctx());
  if (serviceIds.length > 0) await assign(id, serviceIds);
  return id;
}

async function assign(barberId: string, serviceIds: readonly string[]): Promise<void> {
  await setBarberServices(
    owner,
    {
      barberId,
      serviceIds: [...serviceIds],
      expectedVersion: await versionOf('barber', barberId, 'services_version'),
    },
    ctx(),
  );
}

async function setActive(kind: 'location' | 'service' | 'barber', id: string, active: boolean) {
  const expectedVersion = await versionOf(kind, id);
  if (kind === 'location') {
    await setLocationActive(owner, { locationId: id, active, expectedVersion }, ctx());
  } else if (kind === 'service') {
    await setServiceActive(owner, { serviceId: id, active, expectedVersion }, ctx());
  } else {
    await setBarberActive(owner, { barberId: id, active, expectedVersion }, ctx());
  }
}

// --- reads as a customer ---

/** The entry of `locationId` in the whole catalog (no locationId argument), or undefined. */
async function entryOf(locationId: string): Promise<PublicLocation | undefined> {
  return (await publicCatalog(undefined, read())).find((l) => l.id === locationId);
}

/** Service ids shown at a location, in order; undefined when the location is not shown. */
async function servicesAt(locationId: string): Promise<string[] | undefined> {
  return (await entryOf(locationId))?.services.map((s) => s.id);
}

/** Barber ids shown for a service at a location, in order. */
async function barbersFor(locationId: string, serviceId: string): Promise<string[] | undefined> {
  const service = (await entryOf(locationId))?.services.find((s) => s.id === serviceId);
  return service?.barbers.map((b) => b.id);
}

describe('T031 publicCatalog: what a customer sees', () => {
  it('FR-015 (2) active service without eligible barber in B is not listed for B', async () => {
    const s = await newService();
    const b = await newLocation();
    const b2 = await newLocation();
    const t = await newBarber(b); // of B, not assigned S
    const t2 = await newBarber(b2, [s]);
    expect(await servicesAt(b)).toEqual([]);
    expect(await servicesAt(b2)).toEqual([s]);
    expect(await barbersFor(b2, s)).toEqual([t2]);
    // Assigning S to a barber of B makes S appear for B (eligible barber).
    await assign(t, [s]);
    expect(await servicesAt(b)).toEqual([s]);
    expect(await barbersFor(b, s)).toEqual([t]);
  });

  it('FR-006 (1)(2) deactivated location hidden, reactivated shown with its services and barbers', async () => {
    const s = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s]);
    const before = await entryOf(b);
    expect(before?.services.map((x) => x.id)).toEqual([s]);
    await setActive('location', b, false);
    expect(await entryOf(b)).toBeUndefined();
    expect(await publicCatalog(b, read())).toEqual([]);
    await setActive('location', b, true);
    expect(await entryOf(b)).toEqual(before);
    expect(await barbersFor(b, s)).toEqual([t]);
  });

  it('FR-006 (3)(4) service hidden when deactivated, shown again on reactivation without reassigning', async () => {
    const s = await newService();
    const s2 = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s, s2]);
    await setActive('service', s, false);
    expect(await servicesAt(b)).toEqual([s2]);
    await setActive('service', s, true);
    expect((await servicesAt(b))?.sort()).toEqual([s, s2].sort());
    expect(await barbersFor(b, s)).toEqual([t]);
  });

  it('FR-006 (5) inactive barber hidden; the other barber of the service stays', async () => {
    const s = await newService();
    const b = await newLocation();
    const t1 = await newBarber(b, [s], 'An');
    const t2 = await newBarber(b, [s], 'Bình');
    expect(await barbersFor(b, s)).toEqual([t1, t2]);
    await setActive('barber', t1, false);
    expect(await barbersFor(b, s)).toEqual([t2]);
    await setActive('barber', t1, true);
    expect(await barbersFor(b, s)).toEqual([t1, t2]);
  });

  it('FR-006 (5) barber of an active location who is inactive does not make a service visible', async () => {
    const s = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s]);
    await setActive('barber', t, false);
    const entry = await entryOf(b);
    expect(entry).toBeDefined(); // the location itself is still shown
    expect(entry?.services).toEqual([]);
  });

  it('FR-002 (1)(7) duration and price identical for every location; price 120000 visible for every location right after save', async () => {
    const name = uniqueName('Cắt tóc nam');
    const s = await newService(name, { durationMin: 30, priceVnd: 100_000 });
    const b1 = await newLocation();
    const b2 = await newLocation();
    await newBarber(b1, [s]);
    await newBarber(b2, [s]);
    const shown = async (b: string) => (await entryOf(b))?.services.find((x) => x.id === s) ?? null;
    for (const b of [b1, b2]) {
      expect(await shown(b), b).toMatchObject({ name, durationMin: 30, priceVnd: 100_000 });
    }
    await updateService(
      owner,
      {
        serviceId: s,
        name,
        description: null,
        durationMin: 30,
        priceVnd: 120_000,
        expectedVersion: await versionOf('service', s),
      },
      ctx(),
    );
    // NFR-004: the next read shows the new price at every location (no cache).
    for (const b of [b1, b2]) {
      expect(await shown(b), b).toMatchObject({ name, durationMin: 30, priceVnd: 120_000 });
    }
  });

  it('FR-004 (6) renamed barber visible on the next read', async () => {
    const s = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s], 'Minh');
    await renameBarber(
      owner,
      { barberId: t, displayName: 'Minh A', expectedVersion: await versionOf('barber', t) },
      ctx(),
    );
    const service = (await entryOf(b))?.services.find((x) => x.id === s);
    expect(service?.barbers).toEqual([{ id: t, displayName: 'Minh A' }]);
  });

  it('FR-007 (1)(3)(4) deleted location, service and barber are absent', async () => {
    const s = await newService();
    const sGone = await newService();
    const b = await newLocation();
    const empty = await newLocation(); // no barber: can be deleted (FR-007 (2))
    const t = await newBarber(b, [s, sGone]);
    const tGone = await newBarber(b, [s]);
    expect(await entryOf(empty)).toBeDefined();
    await deleteLocation(
      owner,
      { locationId: empty, expectedVersion: await versionOf('location', empty) },
      ctx(),
    );
    await deleteService(
      owner,
      { serviceId: sGone, expectedVersion: await versionOf('service', sGone) },
      ctx(),
    );
    await deleteBarber(
      owner,
      { barberId: tGone, expectedVersion: await versionOf('barber', tGone) },
      ctx(),
    );
    const catalog = await publicCatalog(undefined, read());
    expect(catalog.find((l) => l.id === empty)).toBeUndefined();
    expect(await servicesAt(b)).toEqual([s]);
    expect(await barbersFor(b, s)).toEqual([t]);
    const text = JSON.stringify(catalog);
    for (const id of [empty, sGone, tGone]) expect(text).not.toContain(id);
  });

  it('FR-016 (5) closure reason "sửa điện" never appears in JSON.stringify(publicCatalog())', async () => {
    const s = await newService();
    const b = await newLocation();
    const t = await newBarber(b, [s]);
    const closure = async (from: string, to: string) =>
      addLocationClosure(
        owner,
        {
          locationId: b,
          from,
          to,
          reason: 'sửa điện',
          expectedVersion: await versionOf('location', b, 'schedule_version'),
        },
        ctx(),
      );
    await closure('2026-12-01', '2026-12-03'); // under way today (ctx.now 01/12/2026)
    await closure('2027-01-10', '2027-01-12'); // in the future
    await addBarberTimeOff(
      owner,
      {
        barberId: t,
        from: '2026-12-01',
        to: '2026-12-02',
        expectedVersion: await versionOf('barber', t, 'schedule_version'),
      },
      ctx(),
    );
    const [stored] = await other.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM location_closure WHERE location_id = ${b} AND reason = 'sửa điện'`;
    expect(stored?.n).toBe(2); // the reason is stored; the control that the test is not vacuous
    for (const text of [
      JSON.stringify(await publicCatalog(undefined, read())),
      JSON.stringify(await publicCatalog(b, read())),
    ]) {
      expect(text).toContain(b); // the location is shown (a closure does not hide it)
      expect(text).not.toContain('sửa điện');
      expect(text.normalize('NFD')).not.toContain('sửa điện'.normalize('NFD'));
      // Nor the service log (actor of the creation), nor versions or active flags.
      expect(text).not.toContain(owner.displayName);
      for (const word of ['reason', 'audit', 'version', 'active', 'Version', 'Active']) {
        expect(text).not.toContain(word);
      }
    }
  });
});

describe('T031 TM-11 DTO allowlist', () => {
  it('TM-11 DTO keys are exactly the allowlist (no active, version, reason, audit)', async () => {
    const s = await newService(uniqueName('Gội đầu'), { description: 'Gội và sấy' });
    const sNoDescription = await newService();
    const b = await newLocation();
    await newBarber(b, [s, sNoDescription]);
    const [entry] = await publicCatalog(b, read());
    expect(entry).toBeDefined();
    expect(Object.keys(entry!).sort()).toEqual(LOCATION_KEYS);
    expect(entry!.services).toHaveLength(2);
    for (const service of entry!.services) {
      expect(Object.keys(service).sort()).toEqual(SERVICE_KEYS);
      for (const barber of service.barbers) expect(Object.keys(barber).sort()).toEqual(BARBER_KEYS);
    }
    // A missing description is a null value, the key is still there (same shape for every service).
    const bySId = new Map(entry!.services.map((x) => [x.id, x]));
    expect(bySId.get(s)?.description).toBe('Gội và sấy');
    expect(bySId.get(sNoDescription)?.description).toBeNull();
    expect(entry).toMatchObject({
      id: b,
      address: LOCATION_FIXTURE.address,
      phone: LOCATION_FIXTURE.phone,
    });
  });

  it('TM-11 every object of the whole catalog has exactly the allowlisted keys', async () => {
    // Own data (review T031): two services with a description or none, three barbers, a location
    // without any service; the scan then covers the whole catalog, whatever else it holds.
    const s1 = await newService(uniqueName('Uốn'), { description: 'Uốn lạnh' });
    const s2 = await newService();
    const b1 = await newLocation();
    const b2 = await newLocation();
    const empty = await newLocation();
    const own = [
      await newBarber(b1, [s1, s2]),
      await newBarber(b1, [s1]),
      await newBarber(b2, [s2]),
    ];
    const catalog = await publicCatalog(undefined, read());
    const ids = new Set<string>();
    let services = 0;
    for (const location of catalog) {
      ids.add(location.id);
      expect(Object.keys(location).sort()).toEqual(LOCATION_KEYS);
      for (const service of location.services) {
        services += 1;
        ids.add(service.id);
        expect(Object.keys(service).sort()).toEqual(SERVICE_KEYS);
        expect(service.barbers.length).toBeGreaterThan(0); // FR-015 (2)
        for (const barber of service.barbers) {
          ids.add(barber.id);
          expect(Object.keys(barber).sort()).toEqual(BARBER_KEYS);
        }
      }
    }
    // The scan saw the data of this test: 3 locations, 3 (location, service) entries, 3 barbers.
    for (const id of [s1, s2, b1, b2, empty, ...own]) expect(ids.has(id), id).toBe(true);
    expect(services).toBeGreaterThanOrEqual(3);
  });
});

describe('T031 GA-10 Vietnamese order', () => {
  // Expected orders written by hand (Vietnamese alphabet: a < ă < â, d < đ; a tone mark sorts
  // after the bare letter), not computed with compareVi. Code point order would differ: "Ánh"
  // (U+00C1) and "Đức" (U+0110) would come after every ASCII initial.
  const NAMES = ['Đức', 'Hà', 'Ánh', 'Dũng', 'an', 'Bảo', 'Ăn', 'Anh', 'Hải', 'Âu'];
  const SORTED = ['an', 'Anh', 'Ánh', 'Ăn', 'Âu', 'Bảo', 'Dũng', 'Đức', 'Hà', 'Hải'];

  it('GA-10 sorted by Vietnamese collation: locations, services and barbers', async () => {
    // Location and service names are unique chain-wide, so they share a per-test prefix; the
    // prefix is the same for all, so only the suffix decides the order.
    const prefix = uniqueName('GA10');
    const locations = new Map<string, string>();
    const services = new Map<string, string>();
    for (const name of NAMES) {
      locations.set(await newLocation(`${prefix} ${name}`), name);
      services.set(await newService(`${prefix} ${name}`), name);
    }
    const b = [...locations.keys()][0]!;
    for (const name of NAMES) await newBarber(b, [...services.keys()], name);

    const catalog = await publicCatalog(undefined, read());
    expect(catalog.filter((l) => locations.has(l.id)).map((l) => locations.get(l.id))).toEqual(
      SORTED,
    );
    const [entry] = await publicCatalog(b, read());
    expect(entry!.services.map((s) => services.get(s.id))).toEqual(SORTED);
    for (const service of entry!.services) {
      expect(service.barbers.map((x) => x.displayName)).toEqual(SORTED);
    }
  });
});

describe('T031 eligibility agrees with eligibleBarbers (FR-015 (1))', () => {
  it('FR-015 for every location and service: shown barbers = eligibleBarbers, service shown iff not empty', async () => {
    // A mix: inactive barber, inactive service, unassigned barber, inactive location.
    const s1 = await newService();
    const s2 = await newService();
    const s3 = await newService();
    const b1 = await newLocation();
    const b2 = await newLocation();
    const bOff = await newLocation();
    await newBarber(b1, [s1, s2]);
    const off = await newBarber(b1, [s1]);
    await newBarber(b1);
    await newBarber(b2, [s2, s3]);
    await newBarber(bOff, [s1]);
    await setActive('barber', off, false);
    await setActive('service', s3, false);
    await setActive('location', bOff, false);

    const catalog = await publicCatalog(undefined, read());
    const shown = new Map(catalog.map((l) => [l.id, l]));
    const allLocations = await other.sql<{ id: string }[]>`SELECT id FROM location`;
    const allServices = await other.sql<{ id: string }[]>`SELECT id FROM service`;
    let pairs = 0;
    let nonEmpty = 0;
    for (const { id: l } of allLocations) {
      for (const { id: s } of allServices) {
        const eligible = await eligibleBarbers(l, s, read());
        const got = shown.get(l)?.services.find((x) => x.id === s);
        pairs += 1;
        if (eligible.length === 0) {
          expect(got, `${l} ${s}`).toBeUndefined();
        } else {
          nonEmpty += 1;
          expect(got?.barbers.map((x) => x.id).sort(), `${l} ${s}`).toEqual(eligible);
        }
      }
    }
    expect(pairs).toBeGreaterThan(100);
    expect(nonEmpty).toBeGreaterThan(10);
    expect(shown.has(bOff)).toBe(false);
  });
});

describe('T031 locationId argument', () => {
  it('only that location; unknown, inactive or malformed id → [] (malformed sends no query)', async () => {
    const s = await newService();
    const b = await newLocation();
    await newBarber(b, [s]);
    const one = await publicCatalog(b, read());
    expect(one.map((l) => l.id)).toEqual([b]);
    expect(one).toEqual([await entryOf(b)]);
    expect(await publicCatalog(b.toUpperCase(), read())).toEqual(one);
    expect(await publicCatalog(MISSING_ROW_ID, read())).toEqual([]);
    const spy = querySpy(db());
    for (const id of ['not-a-uuid', "x' OR 1=1 --", '', 42 as unknown as string]) {
      expect(await publicCatalog(id, { db: spy.client }), String(id)).toEqual([]);
    }
    expect(spy.statements).toEqual([]);
  });
});

describe('T031 queries and B-50 statement_timeout', () => {
  for (const size of [1, 4]) {
    it(`NFR-005 one SELECT per call in a READ ONLY transaction with statement_timeout (${size} barber(s))`, async () => {
      const s = await newService();
      const b = await newLocation();
      for (let i = 0; i < size; i += 1) await newBarber(b, [s]);
      const spy = querySpy(db());
      await spy.client.sql`SELECT 1`; // postgres.js may look up types on a new connection
      spy.clear();
      await publicCatalog(undefined, { db: spy.client });
      const [entry] = await publicCatalog(b, { db: spy.client });
      expect(entry?.services[0]?.barbers).toHaveLength(size);
      // Two calls: each is BEGIN, the timeout, one SELECT of the catalog, COMMIT.
      expect(spy.statements).toHaveLength(8);
      expect(spy.begins()).toBe(2);
      for (const call of [spy.statements.slice(0, 4), spy.statements.slice(4)]) {
        expect(call[0]).toMatch(/^begin read only$/i);
        expect(call[1]).toMatch(/^SELECT set_config\('statement_timeout', \$1, true\)$/);
        expect(call[2]).toMatch(/^SELECT l\.id AS location_id/);
        expect(call[3]).toMatch(/^commit$/i);
      }
      // SET LOCAL: the timeout does not stay on the pooled connection after the call.
      const [setting] = await spy.client.sql<{ statement_timeout: string }[]>`
        SHOW statement_timeout`;
      expect(setting?.statement_timeout).toBe('0');
    });
  }

  it('B-50 the timeout sent is STATEMENT_TIMEOUT_MS (5000 ms) by default, ctx.statementTimeoutMs in tests', async () => {
    const sent: unknown[] = [];
    const client = db().client('runtime', {
      max: 1,
      debug: (_connection, query, parameters) => {
        if (query.includes("set_config('statement_timeout'")) sent.push(...parameters);
      },
    });
    await publicCatalog(undefined, { db: client });
    await publicCatalog(undefined, { db: client, statementTimeoutMs: 300 });
    expect(STATEMENT_TIMEOUT_MS).toBe(5000);
    expect(sent).toEqual(['5000ms', '300ms']);
  });

  it('B-50 statementTimeoutMs outside 1..5000 is refused before any query', async () => {
    const spy = querySpy(db());
    for (const value of [0, -1, 5001, 1.5, Number.NaN]) {
      await expect(
        publicCatalog(undefined, { db: spy.client, statementTimeoutMs: value }),
        String(value),
      ).rejects.toThrow(/statementTimeoutMs must be an integer from 1 to 5000/);
    }
    expect(spy.statements).toEqual([]);
  });

  it('B-50 a read blocked longer than statement_timeout → BUSY; the connection is left clean', async () => {
    const one = db().client('runtime', { max: 1 });
    const started = Date.now();
    const got = await other.sql.begin(async (sql) => {
      // ACCESS EXCLUSIVE blocks even plain reads of service until this transaction ends.
      await sql`LOCK TABLE service IN ACCESS EXCLUSIVE MODE`;
      return outcomeOf(publicCatalog(undefined, { db: one, statementTimeoutMs: 300 }));
    });
    const elapsed = Date.now() - started;
    expect(got.code).toBe('BUSY');
    expect(got.status).toBe(503);
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(3000);
    // The same (only) connection: no transaction left open, the timeout not left set.
    // SAVEPOINT is refused outside a transaction block (25P01) and accepted inside one, so it
    // tells whether a transaction was left open. (pg_stat_activity.state of another role's backend
    // is hidden from the test roles.)
    await expect(one.sql`SAVEPOINT left_open`).rejects.toMatchObject({ code: '25P01' });
    await expect(one.sql.begin((sql) => sql`SAVEPOINT control`)).resolves.toBeDefined(); // control
    const [setting] = await one.sql<{ statement_timeout: string }[]>`SHOW statement_timeout`;
    expect(setting?.statement_timeout).toBe('0');
    // The next read on it works.
    await expect(publicCatalog(undefined, { db: one })).resolves.toBeInstanceOf(Array);
  });

  it('C1 a row missing a column the query guarantees → INTERNAL_ERROR, not a blank DTO field', async () => {
    const id = MISSING_ROW_ID;
    const complete = {
      location_id: id,
      location_name: 'Cơ sở',
      address: LOCATION_FIXTURE.address,
      phone: LOCATION_FIXTURE.phone,
      service_id: id,
      service_name: 'Dịch vụ',
      description: null,
      duration_min: 30,
      price_vnd: 100_000,
      barber_id: id,
      display_name: 'Thợ',
    };
    // A client whose transaction returns the given rows (no database).
    const fake = (row: Record<string, unknown>) =>
      ({ sql: { begin: async () => [row] } }) as unknown as DbClient;
    const ok = await publicCatalog(undefined, { db: fake(complete) });
    expect(ok[0]?.services[0]).toMatchObject({ description: null, durationMin: 30 });
    const noService = await publicCatalog(undefined, {
      db: fake({
        ...complete,
        service_id: null,
        service_name: null,
        duration_min: null,
        price_vnd: null,
        barber_id: null,
        display_name: null,
      }),
    });
    expect(noService[0]?.services).toEqual([]);
    for (const column of [
      'service_id',
      'service_name',
      'duration_min',
      'price_vnd',
      'barber_id',
      'display_name',
    ]) {
      const got = await outcomeOf(
        publicCatalog(undefined, { db: fake({ ...complete, [column]: null }) }),
      );
      expect(got.code, column).toBe('INTERNAL_ERROR');
    }
  });
});
