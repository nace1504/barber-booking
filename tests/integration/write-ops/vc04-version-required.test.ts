// T013b, VC-4 (QĐ-G2-1): for every row of cases.ts with a versionUnit, the 8 invalid
// expectedVersion values → 400 VERSION_REQUIRED, snapshot unchanged, and no write transaction:
// checked by two layers (tasks.md T013b):
//   (1) query-spy: 0 statements on the call's client (no BEGIN, no FOR UPDATE, no lookup), since
//       step 2 (validation) runs before step 3 (lookup);
//   (2) onTxAttempt = 0 (runWriteTx was never entered).
// Mandatory control in this file: the same op with validInput → query-spy sees ≥ 1 BEGIN and
// onTxAttempt ≥ 1 (the counters are not empty unconditionally). A second control shows why
// layer (1) is needed: an op that looks the target up before validating, outside runWriteTx,
// leaves onTxAttempt at 0 but is caught by query-spy.
// R2-G6 (deferred to the first real functions, T015): getDbClient() is replaced in this file by a
// stub that counts calls and throws, so a function that ignores ctx.db and uses the default
// client (where query-spy would see nothing, a false green of layer (1)) is reported. Control:
// fakeUsesDefaultClient.
// Not used on purpose: pg_stat_database.xact_* or xid counters (delayed / cluster-wide, flaky
// with parallel files). When F2 replaces getActor with a session lookup, change (1) to "no BEGIN
// and no statement touching a catalog table".
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DbClient } from '../../../src/server/db/client';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import { querySpy, type QuerySpy } from '../helpers/query-spy';
import { TEST_OWNER, WRITE_CASES, writeCase, type WriteCase } from './cases';
import {
  FAKE_WRITE_CASES,
  fakeLooksUpBeforeValidating,
  fakeUsesDefaultClient,
  locationAddressRow,
} from './fake-ops';
import { MISSING, outcomeOf, withVersion } from './helpers';

const defaultClient = vi.hoisted(() => ({ calls: 0 }));

vi.mock('../../../src/server/db/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/server/db/client')>();
  return {
    ...actual,
    getDbClient: () => {
      defaultClient.calls += 1;
      throw new Error('getDbClient() called although the test passed ctx.db (R2-G6)');
    },
  };
});

/** Fails when the call used the default client instead of ctx.db (R2-G6). */
function expectNoDefaultClient(callsBefore: number, what: string): void {
  if (defaultClient.calls > callsBefore) {
    throw new Error(`VC-4: ${what} called getDbClient() (ignoring ctx.db)`);
  }
}

const db = useFreshDb();
let other: DbClient;
let spy: QuerySpy;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  spy = querySpy(db());
});

afterEach(() => {
  testHooks.reset();
});

/** The 8 invalid values of VC-4 (spec): missing, null, 0, -1, "abc", "5", 1.5, 2147483648. */
const INVALID: [label: string, value: unknown][] = [
  ['missing', MISSING],
  ['null', null],
  ['0', 0],
  ['-1', -1],
  ['"abc"', 'abc'],
  ['"5"', '5'],
  ['1.5', 1.5],
  ['2147483648', 2147483648],
];

let callSeq = 0;

async function expectVersionRequired(row: WriteCase): Promise<void> {
  const name = row.op.writeOp.name;
  const fixture = await row.setup(other);
  const before = await row.snapshot(other, fixture);
  for (const [label, value] of INVALID) {
    const callTag = `vc04-${++callSeq}`;
    spy.clear();
    const callsBefore = defaultClient.calls;
    const result = await outcomeOf(
      row.call(
        { db: spy.client, callTag },
        TEST_OWNER,
        withVersion(row.validInput(fixture), value),
      ),
    );
    expectNoDefaultClient(callsBefore, `${name} with expectedVersion ${label}`);
    if (result.code !== 'VERSION_REQUIRED') {
      throw new Error(
        `VC-4: ${name} with expectedVersion ${label} gave ${result.code}, expected VERSION_REQUIRED`,
        { cause: result.error },
      );
    }
    expect(result.status, `${name} ${label}`).toBe(400);
    if (spy.statements.length > 0) {
      throw new Error(
        `VC-4: ${name} with expectedVersion ${label} sent ${spy.statements.length} statement(s) ` +
          `before rejecting (validation must run before any query): ${spy.statements[0]}`,
      );
    }
    expect(testHooks.attemptCount({ op: name, callTag }), `${name} ${label} onTxAttempt`).toBe(0);
    expect(await row.snapshot(other, fixture), `${name} unchanged after ${label}`).toEqual(before);
  }
}

/** Control: a valid call is seen by both counters. */
async function expectValidCallCounted(row: WriteCase): Promise<void> {
  const name = row.op.writeOp.name;
  const fixture = await row.setup(other);
  const callTag = `vc04-valid-${++callSeq}`;
  spy.clear();
  const callsBefore = defaultClient.calls;
  const result = await outcomeOf(
    row.call({ db: spy.client, callTag }, TEST_OWNER, withVersion(row.validInput(fixture), 1)),
  );
  expectNoDefaultClient(callsBefore, `${name} with validInput`);
  expect(result.code, name).toBe('ok');
  expect(spy.begins(), `${name} BEGIN seen by query-spy`).toBeGreaterThanOrEqual(1);
  expect(
    testHooks.attemptCount({ op: name, callTag }),
    `${name} onTxAttempt`,
  ).toBeGreaterThanOrEqual(1);
}

const versioned = (rows: readonly WriteCase[]) => rows.filter((r) => r.op.writeOp.versionUnit);

describe('VC-4 invalid expectedVersion → 400 VERSION_REQUIRED without any query', () => {
  it('the 8 invalid values of VC-4 are all covered', () => {
    expect(INVALID.map(([label]) => label)).toEqual([
      'missing',
      'null',
      '0',
      '-1',
      '"abc"',
      '"5"',
      '1.5',
      '2147483648',
    ]);
  });

  for (const row of versioned(WRITE_CASES)) {
    it(`VC-4 ${row.op.writeOp.name}: 8 invalid values → VERSION_REQUIRED, 0 statements, onTxAttempt 0, unchanged`, async () => {
      await expectVersionRequired(row);
    });
    it(`VC-4 control ${row.op.writeOp.name}: validInput → query-spy sees BEGIN, onTxAttempt ≥ 1`, async () => {
      await expectValidCallCounted(row);
    });
  }
});

describe('VC-4 control cases (fake ops)', () => {
  for (const row of FAKE_WRITE_CASES) {
    it(`control: correct fake ${row.op.writeOp.name} passes`, async () => {
      await expectVersionRequired(row);
    });
    it(`control: ${row.op.writeOp.name} with validInput → query-spy sees BEGIN, onTxAttempt ≥ 1`, async () => {
      await expectValidCallCounted(row);
    });
  }

  it('control: an op that looks the target up before validating is caught by query-spy, though onTxAttempt stays 0', async () => {
    const row = writeCase(locationAddressRow(fakeLooksUpBeforeValidating));
    await expect(expectVersionRequired(row)).rejects.toThrow(
      /^VC-4: fakeLooksUpBeforeValidating with expectedVersion missing sent \d+ statement\(s\) before rejecting/,
    );
    // The other layer alone would not have seen it.
    const fixture = await row.setup(other);
    spy.clear();
    const callTag = 'vc04-lookup-first';
    const result = await outcomeOf(
      row.call({ db: spy.client, callTag }, TEST_OWNER, withVersion(row.validInput(fixture), null)),
    );
    expect(result.code).toBe('VERSION_REQUIRED');
    expect(testHooks.attemptCount({ op: 'fakeLooksUpBeforeValidating', callTag })).toBe(0);
    expect(spy.begins()).toBe(0);
    expect(spy.statements.some((s) => /FROM location WHERE id/.test(s))).toBe(true);
  });

  it('control (R2-G6): an op that queries the default client instead of ctx.db is reported', async () => {
    const row = writeCase(locationAddressRow(fakeUsesDefaultClient));
    await expect(expectVersionRequired(row)).rejects.toThrow(
      'VC-4: fakeUsesDefaultClient with expectedVersion missing called getDbClient() (ignoring ctx.db)',
    );
    // query-spy alone would not have seen it: nothing was sent on the call's client.
    expect(spy.statements).toEqual([]);
  });
});
