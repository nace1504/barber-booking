// T013: defineWriteOp registry (VC-14 base, QĐ-G2-1). Uses a fresh registry per test so that the
// application registry stays untouched.
import { describe, expect, it } from 'vitest';
import {
  createWriteOpRegistry,
  defineWriteOp,
  listWriteOps,
  writeOpMeta,
  WriteOpDefinitionError,
  type WriteOpMeta,
} from '../../../src/server/catalog/define-op';
import { CREATE_OPS, READ_OPS } from '../../../src/server/catalog/index';

const sample: WriteOpMeta = {
  name: 'saveTemplateDay',
  action: 'saveTemplateDay',
  versionUnit: 'barber.schedule_version',
  kind: 'replace',
};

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

  it('HMR: redefining a name with identical metadata returns the new function with the registered metadata, no throw', async () => {
    const registry = createWriteOpRegistry();
    const first = registry.define(sample, async () => 'v1');
    const reloaded = registry.define({ ...sample }, async () => 'v2');
    // The reloaded code runs; its metadata is the very object already registered.
    expect(await reloaded()).toBe('v2');
    expect(reloaded.writeOp).toBe(first.writeOp);
    expect(registry.get('saveTemplateDay')).toBe(first.writeOp);
    expect(registry.list()).toEqual([sample]);

    // Same through the application registry: writeOpMeta still recognises the reloaded function.
    const appMeta: WriteOpMeta = {
      name: 'defineOpHmrUnitTestOnly',
      action: 'renameBarber',
      versionUnit: 'barber.version',
      kind: 'update',
    };
    const before = listWriteOps().length;
    const a = defineWriteOp(appMeta, async () => 1);
    const b = defineWriteOp({ ...appMeta }, async () => 2);
    expect(writeOpMeta(b)).toBe(a.writeOp);
    expect(writeOpMeta(a)).toBe(a.writeOp);
    expect(listWriteOps()).toHaveLength(before + 1);
  });

  it('a duplicate name with any different field (action, versionUnit, kind) throws, naming the op and the fields', () => {
    const registry = createWriteOpRegistry();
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

  it('VC-14 barrel: READ_OPS starts empty, CREATE_OPS lists the three creations', () => {
    expect(READ_OPS).toEqual([]);
    expect([...CREATE_OPS]).toEqual(['createLocation', 'createService', 'createBarber']);
  });
});
