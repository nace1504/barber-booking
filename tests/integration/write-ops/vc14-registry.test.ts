// T013b, VC-14 (framework; the exact list is fixed at T033), RP-2, QĐ-G2-1: the catalog barrel,
// the write-op registry and the test tables stay in step. Red when:
//   - an exported function is neither in READ_OPS nor declared through defineWriteOp;
//   - an exported write op, LOCK_EXEMPT_OPS included, has no row in cases.ts (one rule since
//     T033: VC-3 / VC-4 / VC-13 / FR-016 / RP-2 only run on rows);
//   - an update / setActive / replace op has no noOpInput (VC-13 (b));
//   - an op with versionUnit = null is not in CREATE_OPS;
//   - a read op of READ_OPS has no row in read-cases.ts (or is not exported);
//   - a row has no lockTarget and its op is outside LOCK_EXEMPT_OPS (createLocation,
//     createService; createBarber must lock) (RP-2, R2-3);
//   - plus stale entries: a row or a registered op that the barrel does not export.
// The rules are a pure function so that control cases can feed it broken inputs.
// T033 (VC-14 (1)-(3), FR-016, RP-2, RP-10) pins the exact lists, by hand from plan "Giao diện"
// (API table plus the two update* ops of GT-2): EXPECTED_WRITE_OPS and EXPECTED_READ_OPS.
import { describe, expect, it } from 'vitest';
import { ACTION_RULES } from '../../../src/server/auth/authorize';
import {
  listWriteOps,
  writeOpMeta,
  type VersionUnit,
  type WriteOpMeta,
} from '../../../src/server/catalog/define-op';
import * as catalog from '../../../src/server/catalog/index';
import * as internal from '../../../src/server/catalog/internal';
import { LOCK_EXEMPT_OPS, WRITE_CASES } from './cases';
import { READ_CASES, readCaseTitle, type ReadScope } from './read-cases';

/**
 * Every write op of F1 with its version unit, by hand from the plan's API table ("Version" column;
 * null = creation) plus updateLocationClosure and updateBarberTimeOff (GT-2, TĐ-4). 23 ops.
 */
const EXPECTED_WRITE_OPS: Readonly<Record<string, VersionUnit | null>> = {
  createLocation: null,
  updateLocation: 'location.version',
  setLocationActive: 'location.version',
  deleteLocation: 'location.version',
  createService: null,
  updateService: 'service.version',
  setServiceActive: 'service.version',
  deleteService: 'service.version',
  createBarber: null,
  renameBarber: 'barber.version',
  setBarberActive: 'barber.version',
  deleteBarber: 'barber.version',
  setBarberServices: 'barber.services_version',
  setOpeningHours: 'location.schedule_version',
  saveTemplateDay: 'barber.schedule_version',
  saveException: 'barber.schedule_version',
  deleteException: 'barber.schedule_version',
  addLocationClosure: 'location.schedule_version',
  updateLocationClosure: 'location.schedule_version',
  deleteLocationClosure: 'location.schedule_version',
  addBarberTimeOff: 'barber.schedule_version',
  updateBarberTimeOff: 'barber.schedule_version',
  deleteBarberTimeOff: 'barber.schedule_version',
};

/**
 * Every read op with its scope (read-cases.ts): `target` / `list` = admin reads of matrix D1
 * (actor, fr016-permissions); `public` = the customer read (no actor, allowlisted DTO);
 * `internal` = server-internal reads for F3/F4 (no actor, exported by internal.ts only, B-47).
 * Plan "Giao diện" names listServiceAudit, listServices, getWeekSchedule, publicCatalog and three
 * internal reads; listLocations, getLocation, listBarbers, getBarber (D1 "Xem cơ sở, thợ") and
 * loadScheduleData (B-51) are not in its table (report P4-T033, "Điểm cần quyết").
 */
const EXPECTED_READ_OPS: Readonly<Record<string, ReadScope>> = {
  listLocations: 'list',
  getLocation: 'target',
  listServices: 'list',
  listServiceAudit: 'target',
  listBarbers: 'target',
  getBarber: 'target',
  getWeekSchedule: 'target',
  publicCatalog: 'public',
  loadScheduleData: 'internal',
  eligibleBarbers: 'internal',
  computeAvailability: 'internal',
  possibleStarts: 'internal',
};

const sorted = (names: Iterable<string>) => [...names].sort();

/** What the rules look at; a row is reduced to the fields the rules need. */
type RegistryInput = {
  exports: Record<string, unknown>;
  /** Metadata of an exported value when it is a declared write op. */
  metaOf: (value: unknown) => Readonly<WriteOpMeta> | undefined;
  registered: readonly Readonly<WriteOpMeta>[];
  readOps: readonly string[];
  createOps: readonly string[];
  lockExempt: readonly string[];
  writeRows: readonly { name: string; hasNoOp: boolean; hasLockTarget: boolean }[];
  readRows: readonly string[];
};

const NEEDS_NO_OP = new Set(['update', 'setActive', 'replace']);

function registryProblems(input: RegistryInput): string[] {
  const problems: string[] = [];
  const writeOps = new Map<string, Readonly<WriteOpMeta>>();
  for (const [name, value] of Object.entries(input.exports)) {
    if (typeof value !== 'function') continue;
    const meta = input.metaOf(value);
    if (meta) {
      if (meta.name !== name)
        problems.push(`${name}: exported under another name than ${meta.name}`);
      writeOps.set(meta.name, meta);
    } else if (!input.readOps.includes(name)) {
      problems.push(
        `${name}: exported function is neither in READ_OPS nor declared with defineWriteOp`,
      );
    }
  }
  const rows = new Map(input.writeRows.map((row) => [row.name, row]));
  for (const meta of writeOps.values()) {
    const row = rows.get(meta.name);
    if (NEEDS_NO_OP.has(meta.kind) && !row?.hasNoOp) {
      problems.push(`${meta.name}: ${meta.kind} op without noOpInput in cases.ts (VC-13)`);
    }
    if (meta.versionUnit === null && !input.createOps.includes(meta.name)) {
      problems.push(`${meta.name}: versionUnit null but not in CREATE_OPS`);
    }
    // One rule for a missing row (review T033): it covers versioned ops (VC-3/VC-4), ops outside
    // LOCK_EXEMPT_OPS (RP-2) and the exempt ones (VC-13/FR-016 run on rows only).
    if (!row) {
      problems.push(`${meta.name}: write op without a row in cases.ts (T033, exempt ops included)`);
    }
  }
  for (const row of input.writeRows) {
    if (!writeOps.has(row.name)) problems.push(`${row.name}: row in cases.ts but not exported`);
    if (!row.hasLockTarget && !input.lockExempt.includes(row.name)) {
      problems.push(`${row.name}: row without lockTarget and not in LOCK_EXEMPT_OPS (RP-2)`);
    }
  }
  for (const meta of input.registered) {
    if (!writeOps.has(meta.name)) {
      problems.push(`${meta.name}: defined with defineWriteOp but not exported by the barrel`);
    }
  }
  for (const name of input.readOps) {
    if (typeof input.exports[name] !== 'function') {
      problems.push(`${name}: in READ_OPS but not an exported function`);
    }
    if (!input.readRows.includes(name))
      problems.push(`${name}: read op without a row in read-cases.ts`);
  }
  for (const name of input.readRows) {
    if (!input.readOps.includes(name))
      problems.push(`${name}: row in read-cases.ts but not in READ_OPS`);
  }
  return problems;
}

function realInput(): RegistryInput {
  return {
    // T030: READ_OPS also names the internal reads, exported by internal.ts.
    exports: { ...catalog, ...internal } as unknown as Record<string, unknown>,
    metaOf: writeOpMeta,
    registered: listWriteOps(),
    readOps: catalog.READ_OPS,
    createOps: catalog.CREATE_OPS,
    lockExempt: LOCK_EXEMPT_OPS,
    writeRows: WRITE_CASES.map((row) => ({
      name: row.op.writeOp.name,
      hasNoOp: row.noOpInput !== undefined,
      hasLockTarget: row.lockTarget !== undefined,
    })),
    readRows: READ_CASES.map((row) => row.name),
  };
}

describe('VC-14 registry, barrel and test tables agree', () => {
  it('VC-14 no problem in the real barrel, registry, cases.ts and read-cases.ts', () => {
    expect(registryProblems(realInput())).toEqual([]);
  });

  it('T030 internal reads: exported by internal.ts only, exactly the internal rows of read-cases.ts', () => {
    const functionsOf = (module: object) =>
      Object.entries(module)
        .filter(([, value]) => typeof value === 'function')
        .map(([name]) => name)
        .sort();
    const internalRows = READ_CASES.filter((row) => row.scope === 'internal')
      .map((row) => row.name)
      .sort();
    expect(functionsOf(internal)).toEqual(internalRows);
    const barrel = functionsOf(catalog);
    expect(internalRows.filter((name) => barrel.includes(name))).toEqual([]);
  });

  it('VC-14 exported write ops equal EXPECTED_WRITE_OPS exactly', () => {
    const exported = Object.entries({ ...catalog, ...internal })
      .filter(([, value]) => typeof value === 'function' && writeOpMeta(value) !== undefined)
      .map(([name]) => name);
    expect(Object.keys(EXPECTED_WRITE_OPS)).toHaveLength(23);
    expect(sorted(exported)).toEqual(sorted(Object.keys(EXPECTED_WRITE_OPS)));
    expect(sorted(listWriteOps().map((m) => m.name))).toEqual(
      sorted(Object.keys(EXPECTED_WRITE_OPS)),
    );
    // VC-14 (2)(3), RP-10: each op checks the version unit of the plan.
    const units = Object.fromEntries(listWriteOps().map((m) => [m.name, m.versionUnit]));
    expect(units).toEqual(EXPECTED_WRITE_OPS);
  });

  it('VC-14 READ_OPS equals EXPECTED_READ_OPS exactly, each read-cases.ts row with its scope', () => {
    expect(sorted(catalog.READ_OPS)).toEqual(sorted(Object.keys(EXPECTED_READ_OPS)));
    for (const row of READ_CASES) {
      expect(row.scope, `${readCaseTitle(row)} scope`).toBe(EXPECTED_READ_OPS[row.name]);
    }
    expect(sorted(new Set(READ_CASES.map((row) => row.name)))).toEqual(
      sorted(Object.keys(EXPECTED_READ_OPS)),
    );
  });

  it('VC-14 every op with versionUnit has VC-3/VC-4 rows; every update op has a VC-13 row', () => {
    for (const [name, unit] of Object.entries(EXPECTED_WRITE_OPS)) {
      const row = WRITE_CASES.find((r) => r.op.writeOp.name === name);
      if (unit === null) continue;
      // vc03 and vc04 run every row whose op has a versionUnit; vc03 needs unitId.
      expect(row?.unitId, `${name}: VC-3/VC-4 row with unitId`).toBeTypeOf('function');
      const kind = row!.op.writeOp.kind;
      if (kind === 'update' || kind === 'setActive' || kind === 'replace') {
        expect(row!.noOpInput, `${name}: VC-13 row (noOpInput)`).toBeTypeOf('function');
      }
    }
  });

  it('VC-14 every write op checks the D1 action of its own name (all 23)', () => {
    // Review T033 (security): an op declared with another op's action would be authorized by the
    // wrong rule of matrix D1 (e.g. a location op under a barber rule).
    const mismatched = listWriteOps()
      .filter((m) => m.action !== m.name)
      .map((m) => `${m.name} → ${m.action}`);
    expect(listWriteOps()).toHaveLength(23);
    expect(mismatched).toEqual([]);
  });

  it('VC-14 only createLocation/createService/createBarber have versionUnit null', () => {
    const creations = listWriteOps()
      .filter((m) => m.versionUnit === null)
      .map((m) => m.name);
    expect(sorted(creations)).toEqual(['createBarber', 'createLocation', 'createService']);
    expect(sorted(catalog.CREATE_OPS)).toEqual(sorted(creations));
  });

  it('VC-14 every write op except the exempt list has a lockTarget row (RP-2)', () => {
    const withoutLock = Object.keys(EXPECTED_WRITE_OPS).filter(
      (name) => !WRITE_CASES.find((r) => r.op.writeOp.name === name)?.lockTarget,
    );
    expect(sorted(withoutLock)).toEqual(sorted(LOCK_EXEMPT_OPS));
  });

  it('VC-14 every exported write op has a cases.ts row (exempt ops included)', () => {
    expect(sorted(WRITE_CASES.map((r) => r.op.writeOp.name))).toEqual(
      sorted(Object.keys(EXPECTED_WRITE_OPS)),
    );
  });

  it('FR-016 every write and read op has a permission row', () => {
    // fr016-permissions runs every row of cases.ts (all write ops, checked just above) and every
    // target/list row of read-cases.ts through matrix D1; the internal and public rows are
    // matched there against hand-written lists.
    for (const name of Object.keys(EXPECTED_WRITE_OPS)) {
      const action = WRITE_CASES.find((r) => r.op.writeOp.name === name)?.op.writeOp.action;
      expect(Object.hasOwn(ACTION_RULES, action ?? ''), `${name} action in D1`).toBe(true);
    }
    for (const [name, scope] of Object.entries(EXPECTED_READ_OPS)) {
      const rows = READ_CASES.filter((r) => r.name === name);
      expect(rows.length, `${name} has a read-cases.ts row`).toBeGreaterThan(0);
      for (const r of rows) {
        if (scope === 'internal' || scope === 'public') expect(r.action).toBe('-');
        else expect(Object.hasOwn(ACTION_RULES, r.action), `${name} action in D1`).toBe(true);
      }
    }
  });

  it('B-57 read-cases.ts rows have unique test titles', () => {
    const titles = READ_CASES.map(readCaseTitle);
    expect(titles.filter((t, i) => titles.indexOf(t) !== i)).toEqual([]);
  });

  it('RP-2 LOCK_EXEMPT_OPS is exactly createLocation and createService (createBarber must lock)', () => {
    expect([...LOCK_EXEMPT_OPS]).toEqual(['createLocation', 'createService']);
    expect(LOCK_EXEMPT_OPS).not.toContain('createBarber');
    for (const name of LOCK_EXEMPT_OPS) expect(catalog.CREATE_OPS).toContain(name);
  });
});

describe('VC-14 control cases (broken inputs are reported)', () => {
  const meta = (m: Partial<WriteOpMeta> & { name: string }): Readonly<WriteOpMeta> => ({
    action: 'renameBarber',
    versionUnit: 'barber.version',
    kind: 'update',
    ...m,
  });
  const fn = (m?: Readonly<WriteOpMeta>) => Object.assign(async () => 0, m ? { writeOp: m } : {});
  const metaOf = (value: unknown) => (value as { writeOp?: WriteOpMeta }).writeOp;

  const rename = meta({ name: 'renameBarber' });
  const create = meta({
    name: 'createBarber',
    action: 'createBarber',
    versionUnit: null,
    kind: 'create',
  });
  const good: RegistryInput = {
    exports: {
      renameBarber: fn(rename),
      createBarber: fn(create),
      listBarbers: fn(),
      READ_OPS: [],
    },
    metaOf,
    registered: [rename, create],
    readOps: ['listBarbers'],
    createOps: ['createLocation', 'createService', 'createBarber'],
    lockExempt: ['createLocation', 'createService'],
    writeRows: [
      { name: 'renameBarber', hasNoOp: true, hasLockTarget: true },
      { name: 'createBarber', hasNoOp: false, hasLockTarget: true },
    ],
    readRows: ['listBarbers'],
  };

  it('control: a consistent input has no problem', () => {
    expect(registryProblems(good)).toEqual([]);
  });

  const broken: [string, Partial<RegistryInput>, string][] = [
    [
      'exported function not declared and not in READ_OPS',
      { exports: { ...good.exports, sneakyWrite: fn() } },
      'sneakyWrite: exported function is neither in READ_OPS nor declared with defineWriteOp',
    ],
    [
      'versioned op without a row',
      { writeRows: good.writeRows.filter((r) => r.name !== 'renameBarber') },
      'renameBarber: write op without a row in cases.ts (T033, exempt ops included)',
    ],
    [
      'update op without noOpInput',
      {
        writeRows: [
          { name: 'renameBarber', hasNoOp: false, hasLockTarget: true },
          good.writeRows[1]!,
        ],
      },
      'renameBarber: update op without noOpInput in cases.ts (VC-13)',
    ],
    [
      'versionUnit null outside CREATE_OPS',
      { createOps: ['createLocation', 'createService'] },
      'createBarber: versionUnit null but not in CREATE_OPS',
    ],
    [
      'read op without a row',
      { readRows: [] },
      'listBarbers: read op without a row in read-cases.ts',
    ],
    [
      'createBarber row without lockTarget',
      {
        writeRows: [
          good.writeRows[0]!,
          { name: 'createBarber', hasNoOp: false, hasLockTarget: false },
        ],
      },
      'createBarber: row without lockTarget and not in LOCK_EXEMPT_OPS (RP-2)',
    ],
    [
      'exported createBarber without a row (R2-3)',
      { writeRows: good.writeRows.filter((r) => r.name !== 'createBarber') },
      'createBarber: write op without a row in cases.ts (T033, exempt ops included)',
    ],
    [
      'defined but not exported',
      { exports: { createBarber: fn(create), listBarbers: fn(), READ_OPS: [] } },
      'renameBarber: defined with defineWriteOp but not exported by the barrel',
    ],
    [
      'READ_OPS entry not exported',
      { readOps: ['listBarbers', 'getBarber'], readRows: ['listBarbers', 'getBarber'] },
      'getBarber: in READ_OPS but not an exported function',
    ],
  ];

  it('control: an exported exempt op (createLocation) without a row is reported (T033)', () => {
    const createLocation = meta({
      name: 'createLocation',
      action: 'createLocation',
      versionUnit: null,
      kind: 'create',
    });
    const input: RegistryInput = {
      ...good,
      exports: { ...good.exports, createLocation: fn(createLocation) },
      registered: [...good.registered, createLocation],
    };
    expect(registryProblems(input)).toEqual([
      'createLocation: write op without a row in cases.ts (T033, exempt ops included)',
    ]);
  });

  for (const [label, patch, problem] of broken) {
    it(`control: ${label} is reported`, () => {
      expect(registryProblems({ ...good, ...patch })).toContain(problem);
    });
  }
});
