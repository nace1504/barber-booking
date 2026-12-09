// T022: setOpeningHours through the service layer on real Postgres (FR-008 (1)-(5), D4, D6, GA-3,
// FR-016 (1), VC-7, VC-8 (4) location variant, VC-13, NFR-002, NFR-004, R7-3, C3). The D19 check
// (shifts outside the new hours) is T023 (opening-hours-d19.test.ts). VC-3 / VC-4 / VC-13 /
// FR-016 / RP-2 / VC-14 also run on its row of cases.ts; VC-5 (b) is in
// concurrency/opening-hours.test.ts.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import {
  createLocation,
  deleteLocation,
  getLocation,
  setOpeningHours,
  updateLocation,
} from '../../../src/server/catalog/index';
import { INPUT_MESSAGES } from '../../../src/server/catalog/schemas/parse';
import { SCHEDULE_MESSAGES } from '../../../src/server/catalog/schemas/schedule';
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import { testHooks } from '../../../src/server/test-hooks';
import { useFreshDb } from '../helpers/db';
import {
  insertLocationFixture,
  insertLocationWithHoursFixture,
  LOCATION_FIXTURE,
  locationSnapshot,
  TEST_OWNER,
  uniqueName,
} from '../write-ops/cases';
import { outcomeOf } from '../write-ops/helpers';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;
/** Second runtime client: the deleteLocation that commits while setOpeningHours waits (VC-8 (4)). */
let runtime2: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
  runtime2 = db().client('runtime');
});

afterEach(() => {
  testHooks.reset();
});

const ctx = () => ({ db: runtime });
const owner = TEST_OWNER;
const NOT_FOUND_MESSAGE = 'Dữ liệu không còn tồn tại, vui lòng tải lại';

async function rejected(call: Promise<unknown>): Promise<AppError> {
  const result = await outcomeOf(call);
  if (!(result.error instanceof AppError)) {
    throw new Error(`expected an AppError, got ${result.code}`, { cause: result.error });
  }
  return result.error;
}

/** Stored opening hours of a location: [weekday, open_min, close_min], by weekday. */
async function hoursOf(locationId: string): Promise<[number, number, number][]> {
  const rows = await other.sql<{ weekday: number; open_min: number; close_min: number }[]>`
    SELECT weekday, open_min, close_min FROM opening_hours
    WHERE location_id = ${locationId} ORDER BY weekday`;
  return rows.map((r) => [r.weekday, r.open_min, r.close_min]);
}

async function versionsOf(locationId: string) {
  const [row] = await other.sql<{ version: number; schedule_version: number }[]>`
    SELECT version, schedule_version FROM location WHERE id = ${locationId}`;
  return row;
}

const openInput = (locationId: string, weekday: number, open: string, close: string, v = 1) => ({
  locationId,
  weekday,
  closed: false as const,
  open,
  close,
  expectedVersion: v,
});
const closedInput = (locationId: string, weekday: number, v = 1) => ({
  locationId,
  weekday,
  closed: true as const,
  expectedVersion: v,
});

/** A copy of `input` without the given keys (a missing key, R7-3). */
function without<T extends object>(input: T, ...keys: (keyof T)[]): Record<string, unknown> {
  const copy = { ...input } as Record<string, unknown>;
  for (const key of keys) delete copy[key as string];
  return copy;
}

describe('FR-008 set opening hours', () => {
  it('FR-008 (1) Monday 08:00-20:00, Sunday closed persisted; schedule_version +1 each, location.version unchanged (NFR-004: next read)', async () => {
    const { locationId } = await insertLocationFixture(other);
    // Sunday open before, so that "closed" removes a row.
    await other.sql`
      INSERT INTO opening_hours (location_id, weekday, open_min, close_min)
      VALUES (${locationId}, 7, 540, 1020)`;
    expect(await setOpeningHours(owner, openInput(locationId, 1, '08:00', '20:00'), ctx())).toEqual(
      { ok: true, newVersion: 2 },
    );
    expect(await setOpeningHours(owner, closedInput(locationId, 7, 2), ctx())).toEqual({
      ok: true,
      newVersion: 3,
    });
    expect(await hoursOf(locationId)).toEqual([[1, 480, 1200]]);
    expect(await getLocation(owner, { locationId }, ctx())).toMatchObject({
      version: 1,
      scheduleVersion: 3,
    });
  });

  it('FR-008 (1) changing the range of a weekday that has one updates that single row (D6)', async () => {
    const { locationId } = await insertLocationWithHoursFixture(other);
    expect(await setOpeningHours(owner, openInput(locationId, 1, '09:00', '20:00'), ctx())).toEqual(
      { ok: true, newVersion: 2 },
    );
    expect(await hoursOf(locationId)).toEqual([[1, 540, 1200]]);
  });

  it('FR-008 (5) new location has no rows (closed every day)', async () => {
    const created = await createLocation(
      owner,
      { name: uniqueName('Cơ sở giờ'), address: LOCATION_FIXTURE.address, phone: '0901234567' },
      ctx(),
    );
    expect(await hoursOf(created.id)).toEqual([]);
    expect(await versionsOf(created.id)).toEqual({ version: 1, schedule_version: 1 });
  });

  it('boundary: 00:00-23:30 is stored as 0-1410 (GA-3, CHECK close_min <= 1410)', async () => {
    const { locationId } = await insertLocationFixture(other);
    await setOpeningHours(owner, openInput(locationId, 3, '00:00', '23:30'), ctx());
    expect(await hoursOf(locationId)).toEqual([[3, 0, 1410]]);
  });

  it('an inactive location can have its hours set (kept for reactivation, FR-006 (2))', async () => {
    const { locationId } = await insertLocationFixture(other);
    await other.sql`UPDATE location SET active = false WHERE id = ${locationId}`;
    expect(await setOpeningHours(owner, openInput(locationId, 2, '08:00', '20:00'), ctx())).toEqual(
      { ok: true, newVersion: 2 },
    );
    expect(await hoursOf(locationId)).toEqual([[2, 480, 1200]]);
  });
});

describe('NFR-002 / R7-3 direct calls with invalid input write nothing', () => {
  it('FR-008 (2)(3)(4) NFR-002 direct call setOpeningHours with 20:00-08:00 / 08:15-20:00 / two intervals → 422, opening_hours rows and schedule_version unchanged', async () => {
    const f = await insertLocationWithHoursFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    const cases: [label: string, input: unknown, message: string][] = [
      [
        '20:00-08:00',
        openInput(f.locationId, 1, '20:00', '08:00'),
        SCHEDULE_MESSAGES.openNotBeforeClose,
      ],
      ['08:15-20:00', openInput(f.locationId, 1, '08:15', '20:00'), SCHEDULE_MESSAGES.openInvalid],
      ['08:00-20:45', openInput(f.locationId, 1, '08:00', '20:45'), SCHEDULE_MESSAGES.closeInvalid],
      [
        'two intervals as lists',
        { ...openInput(f.locationId, 1, '08:00', '20:00'), open: ['08:00', '13:00'] },
        SCHEDULE_MESSAGES.openInvalid,
      ],
      [
        'a second interval in extra keys',
        { ...openInput(f.locationId, 1, '08:00', '12:00'), open2: '13:00', close2: '20:00' },
        INPUT_MESSAGES.unknownField,
      ],
      [
        '08:00-08:00',
        openInput(f.locationId, 1, '08:00', '08:00'),
        SCHEDULE_MESSAGES.openNotBeforeClose,
      ],
      ['close 24:00', openInput(f.locationId, 1, '08:00', '24:00'), SCHEDULE_MESSAGES.closeInvalid],
      ['weekday 8', closedInput(f.locationId, 8), SCHEDULE_MESSAGES.weekdayInvalid],
      ['weekday 0', openInput(f.locationId, 0, '08:00', '20:00'), SCHEDULE_MESSAGES.weekdayInvalid],
    ];
    for (const [label, input, message] of cases) {
      const error = await rejected(setOpeningHours(owner, input as never, ctx()));
      expect([error.code, error.status, error.message], label).toEqual([
        'VALIDATION_ERROR',
        422,
        message,
      ]);
    }
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });

  it('R7-3 missing closed / open / close key → 422 naming the field; the two forms cannot be mixed; nothing written', async () => {
    const f = await insertLocationWithHoursFixture(other);
    const before = await locationSnapshot(other, f.locationId);
    const full = openInput(f.locationId, 1, '09:00', '20:00');
    const noClosed = without(full, 'closed');
    const noOpen = without(full, 'open');
    const noClose = without(full, 'close');
    const cases: [label: string, input: unknown, message: string][] = [
      ['no closed key', noClosed, SCHEDULE_MESSAGES.closedRequired],
      ['no open key', noOpen, SCHEDULE_MESSAGES.openRequired],
      ['no close key', noClose, SCHEDULE_MESSAGES.closeRequired],
      ['closed: true with a range', { ...full, closed: true }, INPUT_MESSAGES.unknownField],
      [
        'unknown key',
        { ...closedInput(f.locationId, 1), active: true },
        INPUT_MESSAGES.unknownField,
      ],
    ];
    for (const [label, input, message] of cases) {
      const error = await rejected(setOpeningHours(owner, input as never, ctx()));
      expect([error.code, error.status, error.message], label).toEqual([
        'VALIDATION_ERROR',
        422,
        message,
      ]);
    }
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
  });
});

describe('VC-7 / VC-13 version units', () => {
  it('VC-7 update address (location.version) then save hours with old schedule_version → ok', async () => {
    const f = await insertLocationWithHoursFixture(other);
    const read = await getLocation(owner, { locationId: f.locationId }, ctx());
    expect(
      await updateLocation(
        owner,
        {
          locationId: f.locationId,
          name: f.name,
          address: 'Số 9 Đường Hai Bà Trưng',
          phone: LOCATION_FIXTURE.phone,
          expectedVersion: read.version,
        },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(
      await setOpeningHours(
        owner,
        openInput(f.locationId, 1, '08:00', '20:00', read.scheduleVersion),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
    expect(await versionsOf(f.locationId)).toEqual({ version: 2, schedule_version: 2 });
    expect(await hoursOf(f.locationId)).toEqual([[1, 480, 1200]]);
    // And the other way round: the hours change did not move location.version.
    expect(
      await updateLocation(
        owner,
        {
          locationId: f.locationId,
          name: f.name,
          address: LOCATION_FIXTURE.address,
          phone: LOCATION_FIXTURE.phone,
          expectedVersion: 2,
        },
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 3 });
  });

  it('VC-13 same hours → no-op; closed on a day already closed → no-op; nothing written', async () => {
    const f = await insertLocationWithHoursFixture(other);
    const rowAt = async () => {
      const [row] = await other.sql<{ at: string }[]>`
        SELECT updated_at::text AS at FROM opening_hours
        WHERE location_id = ${f.locationId} AND weekday = 1`;
      return row!.at;
    };
    const before = await locationSnapshot(other, f.locationId);
    const rowBefore = await rowAt();
    expect(
      await setOpeningHours(owner, openInput(f.locationId, 1, '08:00', '21:00'), ctx()),
    ).toEqual({ ok: true, newVersion: 1 });
    expect(await setOpeningHours(owner, closedInput(f.locationId, 7), ctx())).toEqual({
      ok: true,
      newVersion: 1,
    });
    expect(await locationSnapshot(other, f.locationId)).toEqual(before);
    expect(await rowAt()).toBe(rowBefore);
  });
});

describe('VC-8 (4) / FR-016 (1)', () => {
  it('VC-8 (4) variant: setOpeningHours waits at hook while deleteLocation commits → 404', async () => {
    const f = await insertLocationWithHoursFixture(other);
    let deletedMidway: unknown;
    testHooks.register(
      'afterResolveBeforeLock',
      async () => {
        // Commits on its own connection before setOpeningHours takes the location lock.
        deletedMidway = await deleteLocation(
          owner,
          { locationId: f.locationId, expectedVersion: 1 },
          { db: runtime2, callTag: 'deleter' },
        );
      },
      { op: 'setOpeningHours', callTag: 'setter' },
    );
    const error = await rejected(
      setOpeningHours(owner, openInput(f.locationId, 1, '09:00', '20:00'), {
        db: runtime,
        callTag: 'setter',
      }),
    );
    expect(deletedMidway).toEqual({ ok: true });
    // 404 (the location lock found no row, plan step 5), not 409; nothing written.
    expect([error.code, error.status, error.message]).toEqual([
      'NOT_FOUND',
      404,
      NOT_FOUND_MESSAGE,
    ]);
    expect(await hoursOf(f.locationId)).toEqual([]);
    expect(await versionsOf(f.locationId)).toBeUndefined();
  });

  it('FR-016 (1) manager of B1 cannot set hours of B2; manager of B2 can; signed out → 401', async () => {
    const b1 = await insertLocationFixture(other);
    const b2 = await insertLocationWithHoursFixture(other);
    const managerOf = (locationId: string): Actor => ({
      userId: '00000000-0000-4000-8000-00000000a022',
      displayName: 'Quản lý (test)',
      role: 'manager',
      locationId,
    });
    const before = await locationSnapshot(other, b2.locationId);
    const forbidden = await rejected(
      setOpeningHours(
        managerOf(b1.locationId),
        openInput(b2.locationId, 1, '09:00', '20:00'),
        ctx(),
      ),
    );
    expect([forbidden.code, forbidden.status]).toEqual(['FORBIDDEN', 403]);
    const signedOut = await rejected(
      setOpeningHours(null, openInput(b2.locationId, 1, '09:00', '20:00'), ctx()),
    );
    expect([signedOut.code, signedOut.status]).toEqual(['UNAUTHENTICATED', 401]);
    expect(await locationSnapshot(other, b2.locationId)).toEqual(before);
    expect(
      await setOpeningHours(
        managerOf(b2.locationId),
        openInput(b2.locationId, 1, '09:00', '20:00'),
        ctx(),
      ),
    ).toEqual({ ok: true, newVersion: 2 });
  });
});
