// T013: defineWriteOp registry (VC-14 base, QĐ-G2-1). Uses a fresh registry per test so that the
// application registry stays untouched.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriteOpRegistry,
  defineWriteOp,
  listWriteOps,
  writeOpMeta,
  WriteOpDefinitionError,
  type WriteOpMeta,
} from '../../../src/server/catalog/define-op';
import { CREATE_OPS, READ_OPS } from '../../../src/server/catalog/index';

// R3-G4: a production build is simulated by mocking build-mode.ts; by default the real function
// runs (Vitest does not replace process.env.NODE_ENV).
const buildMode = vi.hoisted(() => ({ production: false, useReal: true }));

vi.mock('../../../src/server/build-mode', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/server/build-mode')>();
  return {
    isProductionBuild: () => (buildMode.useReal ? real.isProductionBuild() : buildMode.production),
  };
});

const sample: WriteOpMeta = {
  name: 'saveTemplateDay',
  action: 'saveTemplateDay',
  versionUnit: 'barber.schedule_version',
  kind: 'replace',
};

afterEach(() => {
  buildMode.production = false;
  buildMode.useReal = true;
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('defineWriteOp', () => {
  it('defineWriteOp records name, action, versionUnit, kind and rejects duplicate names', async () => {
    const registry = createWriteOpRegistry();
    const fn = async (x: number) => x + 1;
    const op = registry.define(sample, fn);
    // The function itself is returned and still works.
    expect(await op(1)).toBe(2);
    expect(op.writeOp).toEqual(sample);
    expect(Object.isFrozen(op.writeOp)).toBe(true);
    expect(registry.list()).toEqual([sample]);
    expect(registry.get('saveTemplateDay')).toEqual(sample);

    const changed = { ...sample, kind: 'update' as const };
    expect(() => registry.define(changed, async () => 0)).toThrow(WriteOpDefinitionError);
    expect(() => registry.define(changed, async () => 0)).toThrow(
      'defineWriteOp("saveTemplateDay"): duplicate write op name with different metadata (kind)',
    );
    expect(registry.list()).toHaveLength(1);

    const create = registry.define(
      { name: 'createBarber', action: 'createBarber', versionUnit: null, kind: 'create' },
      async () => 'id',
    );
    expect(create.writeOp.versionUnit).toBeNull();
    expect(registry.list().map((m) => m.name)).toEqual(['saveTemplateDay', 'createBarber']);
  });

  it('R2-4 outside development a duplicate name with identical metadata throws (default registry option and the application registry under test)', () => {
    const registry = createWriteOpRegistry();
    registry.define(sample, async () => 'v1');
    expect(() => registry.define({ ...sample }, async () => 'v2')).toThrow(
      'defineWriteOp("saveTemplateDay"): duplicate write op name',
    );
    expect(registry.list()).toEqual([sample]);

    expect(process.env.NODE_ENV).toBe('test');
    const appMeta: WriteOpMeta = {
      name: 'defineOpDuplicateUnitTestOnly',
      action: 'renameBarber',
      versionUnit: 'barber.version',
      kind: 'update',
    };
    const before = listWriteOps().length;
    const first = defineWriteOp(appMeta, async () => 1);
    expect(() => defineWriteOp({ ...appMeta }, async () => 2)).toThrow(WriteOpDefinitionError);
    expect(listWriteOps()).toHaveLength(before + 1);
    expect(writeOpMeta(first)).toBe(first.writeOp);
  });

  it('R2-4 writeOp is read-only: assigning or redefining fn.writeOp does not change it', () => {
    const op = createWriteOpRegistry().define(sample, async () => 0);
    const original = op.writeOp;
    const forged = { ...sample, action: 'createLocation' };
    expect(() => {
      (op as unknown as { writeOp: unknown }).writeOp = forged;
    }).toThrow(TypeError);
    expect(() => Object.defineProperty(op, 'writeOp', { value: forged })).toThrow(TypeError);
    expect(() => delete (op as unknown as { writeOp?: unknown }).writeOp).toThrow(TypeError);
    expect(op.writeOp).toBe(original);
    expect(op.writeOp).toEqual(sample);
    // A function that already is a write op cannot be defined again (in any registry).
    expect(() => createWriteOpRegistry().define(sample, op)).toThrow(
      'defineWriteOp("saveTemplateDay"): the function is already a defined write op',
    );
  });

  it('R2-4 the application registry accepts identical redefinition when NODE_ENV=development (next dev HMR)', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.resetModules();
    const fresh = await import('../../../src/server/catalog/define-op');
    const appMeta: WriteOpMeta = {
      name: 'defineOpDevHmrUnitTestOnly',
      action: 'renameBarber',
      versionUnit: 'barber.version',
      kind: 'update',
    };
    const a = fresh.defineWriteOp(appMeta, async () => 1);
    const b = fresh.defineWriteOp({ ...appMeta }, async () => 2);
    expect(await b()).toBe(2);
    expect(fresh.writeOpMeta(b)).toBe(a.writeOp);
    expect(fresh.listWriteOps().map((m) => m.name)).toEqual(['defineOpDevHmrUnitTestOnly']);
    // Different metadata still throws in development.
    expect(() => fresh.defineWriteOp({ ...appMeta, kind: 'setActive' }, async () => 3)).toThrow(
      'duplicate write op name with different metadata (kind)',
    );
  });

  it('R3-G4 in a production build the application registry never accepts redefinition, whatever NODE_ENV is', async () => {
    buildMode.useReal = false;
    buildMode.production = true;
    const appMeta: WriteOpMeta = {
      name: 'defineOpProdBuildUnitTestOnly',
      action: 'renameBarber',
      versionUnit: 'barber.version',
      kind: 'update',
    };
    for (const nodeEnv of ['development', 'test', 'production', '']) {
      vi.stubEnv('NODE_ENV', nodeEnv);
      vi.resetModules();
      const fresh = await import('../../../src/server/catalog/define-op');
      fresh.defineWriteOp(appMeta, async () => 1);
      expect(() => fresh.defineWriteOp({ ...appMeta }, async () => 2), nodeEnv).toThrow(
        'defineWriteOp("defineOpProdBuildUnitTestOnly"): duplicate write op name',
      );
    }
  });

  it('HMR: with allowIdenticalRedefinition, redefining a name with identical metadata returns the new function with the registered metadata, no throw', async () => {
    const registry = createWriteOpRegistry({ allowIdenticalRedefinition: true });
    const first = registry.define(sample, async () => 'v1');
    const reloaded = registry.define({ ...sample }, async () => 'v2');
    // The reloaded code runs; its metadata is the very object already registered.
    expect(await reloaded()).toBe('v2');
    expect(reloaded.writeOp).toBe(first.writeOp);
    expect(registry.get('saveTemplateDay')).toBe(first.writeOp);
    expect(registry.list()).toEqual([sample]);
  });

  it('a duplicate name with any different field (action, versionUnit, kind) throws, naming the op and the fields', () => {
    const registry = createWriteOpRegistry({ allowIdenticalRedefinition: true });
    registry.define(sample, async () => 0);
    const variants: [string, WriteOpMeta][] = [
      ['action', { ...sample, action: 'renameBarber' }],
      ['versionUnit', { ...sample, versionUnit: 'barber.version' }],
      ['kind', { ...sample, kind: 'update' }],
      [
        'action, versionUnit, kind',
        { ...sample, action: 'createBarber', versionUnit: null, kind: 'create' },
      ],
    ];
    for (const [fields, meta] of variants) {
      expect(() => registry.define(meta, async () => 0), fields).toThrow(
        `defineWriteOp("saveTemplateDay"): duplicate write op name with different metadata (${fields})`,
      );
    }
    expect(registry.list()).toEqual([sample]);
  });

  it('QĐ-G2-1 versionUnit is null exactly for kind "create"; unknown action, kind or unit rejected', () => {
    const registry = createWriteOpRegistry();
    const bad: [string, WriteOpMeta][] = [
      ['create with a version', { ...sample, name: 'a1', kind: 'create' }],
      ['update without a version', { ...sample, name: 'a2', kind: 'update', versionUnit: null }],
      ['unknown action', { ...sample, name: 'a3', action: 'dropDatabase' as never }],
      ['inherited property as action', { ...sample, name: 'a4', action: 'toString' as never }],
      ['unknown kind', { ...sample, name: 'a5', kind: 'upsert' as never }],
      ['unknown version unit', { ...sample, name: 'a6', versionUnit: 'barber.x' as never }],
      ['not a function name', { ...sample, name: 'Save Template' }],
    ];
    for (const [label, meta] of bad) {
      expect(() => registry.define(meta, async () => 0), label).toThrow(WriteOpDefinitionError);
    }
    expect(registry.list()).toEqual([]);
  });

  it('writeOpMeta recognises only functions defined in the application registry', () => {
    const before = listWriteOps().length;
    const op = defineWriteOp(
      {
        name: 'defineOpUnitTestOnly',
        action: 'renameBarber',
        versionUnit: 'barber.version',
        kind: 'update',
      },
      async () => undefined,
    );
    expect(writeOpMeta(op)?.name).toBe('defineOpUnitTestOnly');
    expect(listWriteOps()).toHaveLength(before + 1);
    // A look-alike object, or a function from another registry, is not a declared write op.
    const other = createWriteOpRegistry().define({ ...sample }, async () => 0);
    expect(writeOpMeta(other)).toBeUndefined();
    const fake = Object.assign(async () => 0, { writeOp: { ...sample } });
    expect(writeOpMeta(fake)).toBeUndefined();
    expect(writeOpMeta(async () => 0)).toBeUndefined();
    expect(writeOpMeta(sample)).toBeUndefined();
  });

  it('VC-14 barrel: READ_OPS has no duplicate and no write op, CREATE_OPS lists the three creations', () => {
    // READ_OPS grows with each functional task (T015: listLocations, getLocation); its rows are
    // checked against the barrel by vc14-registry.test.ts.
    expect(new Set(READ_OPS).size).toBe(READ_OPS.length);
    expect(READ_OPS.filter((name) => listWriteOps().some((m) => m.name === name))).toEqual([]);
    expect([...CREATE_OPS]).toEqual(['createLocation', 'createService', 'createBarber']);
  });
});
