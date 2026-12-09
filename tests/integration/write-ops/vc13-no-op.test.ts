// T013b, VC-13 (b) and (d) in general: for every row of cases.ts with a noOpInput (input equal to
// the stored state after normalisation), the call returns ok with newVersion = the current
// version and changes nothing (versions, child rows, audit entries, updated_at); the same input
// with an older version → 409 VERSION_CONFLICT, unchanged. Control cases run the same check on
// fake ops: a correct one passes, one that always writes is reported.
import { beforeAll, describe, expect, it } from 'vitest';
import type { DbClient } from '../../../src/server/db/client';
import { useFreshDb } from '../helpers/db';
import { TEST_OWNER, WRITE_CASES, type WriteCase } from './cases';
import { FAKE_WRITE_CASES, fakeAlwaysWrites, locationAddressRow } from './fake-ops';
import { outcomeOf, setUnitVersion, withVersion } from './helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
});

const CURRENT = 5;

async function expectNoOp(row: WriteCase): Promise<void> {
  const name = row.op.writeOp.name;
  if (!row.noOpInput) throw new Error(`VC-13: ${name} has no noOpInput`);
  const fixture = await row.setup(other);
  await setUnitVersion(other, row, fixture, CURRENT);
  const before = await row.snapshot(other, fixture);

  const result = await outcomeOf(
    row.call({ db: runtime }, TEST_OWNER, withVersion(row.noOpInput(fixture), CURRENT)),
  );
  if (result.code !== 'ok') {
    throw new Error(`VC-13: ${name} no-op input gave ${result.code}, expected ok`, {
      cause: result.error,
    });
  }
  const value = result.value as { ok?: unknown; newVersion?: unknown };
  if (value?.ok !== true || value.newVersion !== CURRENT) {
    throw new Error(
      `VC-13: ${name} no-op result ${JSON.stringify(value)}, expected ok with newVersion ${CURRENT}`,
    );
  }
  const after = await row.snapshot(other, fixture);
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    throw new Error(
      `VC-13: ${name} no-op input changed the stored state: ${JSON.stringify(before)} → ` +
        JSON.stringify(after),
    );
  }

  // VC-13 (d): the same no-op input with an older version is still a conflict.
  const stale = await outcomeOf(
    row.call({ db: runtime }, TEST_OWNER, withVersion(row.noOpInput(fixture), CURRENT - 1)),
  );
  expect(stale.code, `${name} no-op with stale version`).toBe('VERSION_CONFLICT');
  expect(stale.status).toBe(409);
  expect(await row.snapshot(other, fixture), `${name} unchanged after stale no-op`).toEqual(before);
}

const withNoOp = (rows: readonly WriteCase[]) => rows.filter((r) => r.noOpInput);

describe('VC-13 (b) no-op input writes nothing; (d) with a stale version → 409', () => {
  it('every row with a noOpInput has a versionUnit and a unitId', () => {
    const bad = withNoOp(WRITE_CASES)
      .filter((row) => !row.op.writeOp.versionUnit || !row.unitId)
      .map((row) => row.op.writeOp.name);
    expect(bad).toEqual([]);
  });

  for (const row of withNoOp(WRITE_CASES)) {
    it(`VC-13 ${row.op.writeOp.name}: no-op → ok, newVersion unchanged, nothing written; stale → 409`, async () => {
      await expectNoOp(row);
    });
  }
});

describe('VC-13 control cases (fake ops)', () => {
  for (const row of FAKE_WRITE_CASES) {
    it(`control: correct fake ${row.op.writeOp.name} passes`, async () => {
      await expectNoOp(row);
    });
  }

  it('control: a fake op that writes even when nothing changes is reported', async () => {
    await expect(expectNoOp(locationAddressRow(fakeAlwaysWrites))).rejects.toThrow(
      'VC-13: fakeAlwaysWrites no-op result {"ok":true,"newVersion":6}, expected ok with newVersion 5',
    );
  });
});
