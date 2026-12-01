// T013b, VC-14 (framework; the exact list is fixed at T033), RP-2, QĐ-G2-1: the catalog barrel,
// the write-op registry and the test tables stay in step. Red when:
//   - an exported function is neither in READ_OPS nor declared through defineWriteOp;
//   - an op with a versionUnit has no row in cases.ts;
//   - an update / setActive / replace op has no noOpInput (VC-13 (b));
//   - an op with versionUnit = null is not in CREATE_OPS;
//   - a read op of READ_OPS has no row in read-cases.ts (or is not exported);
//   - an exported write op outside LOCK_EXEMPT_OPS (createLocation, createService), creations
//     included (createBarber), has no row in cases.ts, or its row has no lockTarget (RP-2, R2-3);
//   - plus stale entries: a row or a registered op that the barrel does not export.
// The rules are a pure function so that control cases can feed it broken inputs.
import { describe, expect, it } from 'vitest';
import { listWriteOps, writeOpMeta, type WriteOpMeta } from '../../../src/server/catalog/define-op';
import * as catalog from '../../../src/server/catalog/index';
import * as internal from '../../../src/server/catalog/internal';
import { LOCK_EXEMPT_OPS, WRITE_CASES } from './cases';
import { READ_CASES } from './read-cases';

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
    if (meta.versionUnit !== null && !row) {
      problems.push(`${meta.name}: has versionUnit ${meta.versionUnit} but no row in cases.ts`);
    }
    if (NEEDS_NO_OP.has(meta.kind) && !row?.hasNoOp) {
      problems.push(`${meta.name}: ${meta.kind} op without noOpInput in cases.ts (VC-13)`);
    }
    if (meta.versionUnit === null && !input.createOps.includes(meta.name)) {
      problems.push(`${meta.name}: versionUnit null but not in CREATE_OPS`);
    }
    if (!row && !input.lockExempt.includes(meta.name)) {
      problems.push(
        `${meta.name}: write op without a row in cases.ts and not in LOCK_EXEMPT_OPS (RP-2)`,
      );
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
      'renameBarber: has versionUnit barber.version but no row in cases.ts',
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
      'createBarber: write op without a row in cases.ts and not in LOCK_EXEMPT_OPS (RP-2)',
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

  for (const [label, patch, problem] of broken) {
    it(`control: ${label} is reported`, () => {
      expect(registryProblems({ ...good, ...patch })).toContain(problem);
    });
  }
});
