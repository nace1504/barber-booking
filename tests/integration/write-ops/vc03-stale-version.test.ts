// T013b, VC-3 (QĐ-G2-1): for every row of cases.ts with a versionUnit, with the unit's version set
// to 5 in the database, expectedVersion 1 (older), 6 (newer) and 2147483647 → 409
// VERSION_CONFLICT, and the snapshot (versions, child rows, audit entries, updated_at) unchanged.
// With the stored version the call succeeds: newVersion = 6, or `{ ok: true }` for a row declaring
// `deletesUnit` (a deletion of the unit row itself), which then leaves no version.
// Control cases run the same check on fake ops: a correct one passes, one that ignores the
// version is reported.
import { beforeAll, describe, expect, it } from 'vitest';
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import { useFreshDb } from '../helpers/db';
import { TEST_OWNER, WRITE_CASES, type WriteCase } from './cases';
import { FAKE_WRITE_CASES, fakeIgnoresVersion, locationAddressRow } from './fake-ops';
import { setUnitVersion, withVersion } from './helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
});

const STORED = 5;
const STALE = [1, 6, 2147483647];

async function expectStaleRejected(row: WriteCase): Promise<void> {
  const name = row.op.writeOp.name;
  const fixture = await row.setup(other);
  await setUnitVersion(other, row, fixture, STORED);
  const before = await row.snapshot(other, fixture);
  expect(before.versions[row.op.writeOp.versionUnit!], `${name} stored version`).toBe(STORED);
  for (const expectedVersion of STALE) {
    const input = withVersion(row.validInput(fixture), expectedVersion);
    const error = await row.call({ db: runtime }, TEST_OWNER, input).then(
      () => null,
      (e: unknown) => e,
    );
    if (!(error instanceof AppError) || error.code !== 'VERSION_CONFLICT') {
      throw new Error(
        `VC-3: ${name} with expectedVersion ${expectedVersion} (stored ${STORED}) gave ` +
          `${error instanceof AppError ? error.code : error === null ? 'success' : String(error)}, ` +
          'expected VERSION_CONFLICT',
        { cause: error },
      );
    }
    expect(error.status, name).toBe(409);
    expect(
      await row.snapshot(other, fixture),
      `${name} unchanged after ${expectedVersion}`,
    ).toEqual(before);
  }
  // The fixture is right: the stored version itself is accepted.
  const ok = await row.call(
    { db: runtime },
    TEST_OWNER,
    withVersion(row.validInput(fixture), STORED),
  );
  // Deleting the unit row leaves no row and returns no version (T016: deleteLocation returns
  // { ok: true }). Deleting a child row (deleteException, T026) keeps the unit row and bumps it.
  // Declared by the row (B-29), not inferred from the snapshot.
  const versionsAfter = (await row.snapshot(other, fixture)).versions;
  if (row.deletesUnit) {
    expect(ok, name).toEqual({ ok: true });
    expect(versionsAfter, `${name} unit row gone`).toEqual({});
  } else {
    expect(ok, name).toMatchObject({ ok: true, newVersion: STORED + 1 });
  }
}

const versioned = (rows: readonly WriteCase[]) => rows.filter((r) => r.op.writeOp.versionUnit);

describe('VC-3 stale expectedVersion is rejected with 409 and nothing changes', () => {
  it('every row with a versionUnit has a unitId (needed to set the stored version)', () => {
    const missing = versioned(WRITE_CASES)
      .filter((row) => !row.unitId)
      .map((row) => row.op.writeOp.name);
    expect(missing).toEqual([]);
  });

  for (const row of versioned(WRITE_CASES)) {
    it(`VC-3 ${row.op.writeOp.name}: expectedVersion 1, 6, 2147483647 vs stored 5 → 409, unchanged`, async () => {
      await expectStaleRejected(row);
    });
  }
});

describe('VC-3 control cases (fake ops)', () => {
  for (const row of FAKE_WRITE_CASES) {
    it(`control: correct fake ${row.op.writeOp.name} passes`, async () => {
      await expectStaleRejected(row);
    });
  }

  it('control: a fake op that ignores the version is reported', async () => {
    await expect(expectStaleRejected(locationAddressRow(fakeIgnoresVersion))).rejects.toThrow(
      'VC-3: fakeIgnoresVersion with expectedVersion 1 (stored 5) gave success, expected VERSION_CONFLICT',
    );
  });
});
