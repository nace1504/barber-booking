// R6-G2 (security review, round 6): pinning tests for the location functions of T015-T016.
// - `__proto__` / `constructor` keys (as JSON.parse produces them: own properties) → 422;
// - an id that is not a UUID, sent by a manager → 404 before any query on a catalog table
//   (the write functions still open their transaction: BEGIN + set_config only);
// - a manager whose locationId is null → listLocations 403 without any query.
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import {
  createLocation,
  deleteLocation,
  getLocation,
  listLocations,
  setLocationActive,
  updateLocation,
} from '../../../src/server/catalog/index';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import { useFreshDb } from '../helpers/db';
import { querySpy, type QuerySpy } from '../helpers/query-spy';
import {
  insertLocationFixture,
  LOCATION_FIXTURE,
  locationSnapshot,
  TEST_OWNER,
  uniqueName,
} from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let spy: QuerySpy;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  spy = querySpy(db());
});

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

/** Statements other than the transaction frame of runWriteTx (BEGIN, set_config, ROLLBACK). */
function catalogStatements(statements: readonly string[]): string[] {
  return statements.filter(
    (s) => !/^(begin|rollback|commit)\b/i.test(s) && !/^SELECT set_config\(/i.test(s),
  );
}

/** Adds a key the way JSON.parse does (an own property, even for `__proto__`). */
function withKey(input: object, key: string): unknown {
  return JSON.parse(`{${JSON.stringify(key)}:{"active":false},${JSON.stringify(input).slice(1)}`);
}

describe('R6-G2 __proto__ and constructor keys are rejected (zod strict)', () => {
  it('createLocation, updateLocation, setLocationActive, deleteLocation, getLocation → 422, DB unchanged', async () => {
    const f = await insertLocationFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    const calls: [string, (input: unknown) => Promise<unknown>, object][] = [
      [
        'createLocation',
        (i) => createLocation(TEST_OWNER, i as never, { db: spy.client }),
        { name: uniqueName('Cơ sở'), address: LOCATION_FIXTURE.address, phone: '0901234567' },
      ],
      [
        'updateLocation',
        (i) => updateLocation(TEST_OWNER, i as never, { db: spy.client }),
        {
          locationId: f.locationId,
          name: `${f.name} 2`,
          address: LOCATION_FIXTURE.address,
          phone: LOCATION_FIXTURE.phone,
          expectedVersion: 1,
        },
      ],
      [
        'setLocationActive',
        (i) => setLocationActive(TEST_OWNER, i as never, { db: spy.client }),
        { locationId: f.locationId, active: false, expectedVersion: 1 },
      ],
      [
        'deleteLocation',
        (i) => deleteLocation(TEST_OWNER, i as never, { db: spy.client }),
        { locationId: f.locationId, expectedVersion: 1 },
      ],
      [
        'getLocation',
        (i) => getLocation(TEST_OWNER, i as never, { db: spy.client }),
        { locationId: f.locationId },
      ],
    ];
    for (const [name, call, input] of calls) {
      for (const key of ['__proto__', 'constructor']) {
        const payload = withKey(input, key);
        expect(Object.keys(payload as object), `${name} ${key}`).toContain(key);
        spy.clear();
        const error = await rejected(call(payload));
        expect(error.code, `${name} ${key}`).toBe('VALIDATION_ERROR');
        expect(error.status).toBe(422);
        expect(error.message).toBe(INPUT_MESSAGES.unknownField);
        expect(spy.statements, `${name} ${key}`).toEqual([]);
      }
    }
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });
});

describe('R6-G2 non-UUID ids from a manager → 404 without touching the catalog', () => {
  it('getLocation, updateLocation, setLocationActive, deleteLocation', async () => {
    const own = await insertLocationFixture(other);
    const manager: Actor = {
      userId: '00000000-0000-4000-8000-00000000a001',
      displayName: 'Quản lý',
      role: 'manager',
      locationId: own.locationId,
    };
    const ctx = { db: spy.client };
    for (const id of ['not-a-uuid', `${own.locationId}x`, "' OR 1=1 --", '']) {
      const calls: [string, () => Promise<unknown>, boolean][] = [
        ['getLocation', () => getLocation(manager, { locationId: id }, ctx), false],
        [
          'updateLocation',
          () =>
            updateLocation(
              manager,
              {
                locationId: id,
                name: own.name,
                address: LOCATION_FIXTURE.address,
                phone: LOCATION_FIXTURE.phone,
                expectedVersion: 1,
              },
              ctx,
            ),
          true,
        ],
        [
          'setLocationActive',
          () =>
            setLocationActive(manager, { locationId: id, active: false, expectedVersion: 1 }, ctx),
          true,
        ],
        [
          'deleteLocation',
          () => deleteLocation(manager, { locationId: id, expectedVersion: 1 }, ctx),
          true,
        ],
      ];
      for (const [name, call, opensTx] of calls) {
        const where = `${name}(${JSON.stringify(id)})`;
        spy.clear();
        const error = await rejected(call());
        expect(error.code, where).toBe('NOT_FOUND');
        expect(error.status, where).toBe(404);
        expect(catalogStatements(spy.statements), where).toEqual([]);
        // Reads open no transaction at all; writes only their frame (BEGIN, set_config).
        expect(spy.begins(), where).toBe(opensTx ? 1 : 0);
        if (!opensTx) expect(spy.statements, where).toEqual([]);
      }
    }
  });
});

describe('R6-G2 manager without a location', () => {
  it('listLocations → 403 FORBIDDEN without any query', async () => {
    const orphan: Actor = {
      userId: '00000000-0000-4000-8000-00000000a002',
      displayName: 'Quản lý chưa gán cơ sở',
      role: 'manager',
      locationId: null,
    };
    spy.clear();
    const error = await rejected(listLocations(orphan, { db: spy.client }));
    expect(error.code).toBe('FORBIDDEN');
    expect(error.status).toBe(403);
    expect(spy.statements).toEqual([]);
  });
});
