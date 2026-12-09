// T013b, FR-016 (1)-(4) at integration level, NFR-002, QĐ-G2-2, TM-03: every row of cases.ts and
// read-cases.ts × {owner, manager of the target's location, manager of another location, null}.
// The expected result comes from the hand-written matrix D1 below, NOT from authorize(), so the
// test does not confirm the code with itself. A denied call leaves the data unchanged; a null
// actor → 401; an id that does not exist → 404 before 403, also for a manager of another
// location. Only the creations without a target (TARGETLESS_CREATE_OPS: createLocation,
// createService) skip the 404 check; createBarber and every other op must have missingInput
// (R2-2). Control cases run the same checks on fake ops, including ones that check the permission
// before resolving the target (403 leaks before 404) and must be reported.
import { beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/server/auth/actor';
import { ACTION_RULES } from '../../../src/server/auth/authorize';
import type { DbClient } from '../../../src/server/db/client';
import { AppError } from '../../../src/server/errors';
import { useFreshDb } from '../helpers/db';
import {
  insertLocationFixture,
  TARGETLESS_CREATE_OPS,
  TEST_OWNER,
  WRITE_CASES,
  type LocationFixture,
  type WriteCase,
} from './cases';
import {
  barberCreateRow,
  barberRenameRow,
  FAKE_READ_CASES,
  FAKE_WRITE_CASES,
  fakeAuthorizesBeforeResolving,
  fakeCreateBarber,
  fakeCreateBarberAuthorizesFirst,
  OTHER_LOCATION_ID,
} from './fake-ops';
import { outcomeOf } from './helpers';
import { READ_CASES, readCase, readCaseTitle, type ReadCase } from './read-cases';

/**
 * Rows of matrix D1; the internal reads (no actor, F3/F4) and the public read (no actor, customers,
 * T031) are checked apart below.
 */
const ADMIN_READ_CASES = READ_CASES.filter(
  (row) => row.scope !== 'internal' && row.scope !== 'public',
);
const INTERNAL_READ_CASES = READ_CASES.filter((row) => row.scope === 'internal');
const PUBLIC_READ_CASES = READ_CASES.filter((row) => row.scope === 'public');

/**
 * Matrix D1 (spec F1), written by hand from the spec, one line per action:
 * - owner: brand owner only;
 * - staff: owner and any manager, chain-wide (G-11);
 * - location: owner anywhere, a manager only on their own location.
 */
const D1: Record<string, 'owner' | 'staff' | 'location'> = {
  createLocation: 'owner',
  updateLocation: 'owner',
  setLocationActive: 'owner',
  deleteLocation: 'owner',
  createService: 'owner',
  updateService: 'owner',
  setServiceActive: 'owner',
  deleteService: 'owner',
  listServiceAudit: 'owner', // FR-003 (3)
  listServices: 'staff', // G-11
  createBarber: 'location',
  renameBarber: 'location',
  setBarberActive: 'location',
  deleteBarber: 'location',
  setBarberServices: 'location',
  setOpeningHours: 'location',
  saveTemplateDay: 'location',
  saveException: 'location',
  deleteException: 'location',
  addLocationClosure: 'location',
  updateLocationClosure: 'location',
  deleteLocationClosure: 'location',
  addBarberTimeOff: 'location',
  updateBarberTimeOff: 'location',
  deleteBarberTimeOff: 'location',
  listLocations: 'location',
  getLocation: 'location',
  listBarbers: 'location',
  getBarber: 'location',
  getWeekSchedule: 'location',
};

type Who = 'owner' | 'managerOwn' | 'managerOther' | 'null';
const WHO: readonly Who[] = ['owner', 'managerOwn', 'managerOther', 'null'];

function manager(locationId: string): Actor {
  return {
    userId: `00000000-0000-4000-8000-${locationId.slice(-12)}`,
    displayName: 'Quản lý (test)',
    role: 'manager',
    locationId,
  };
}

function actorFor(who: Who, ownLocationId: string | null): Actor | null {
  switch (who) {
    case 'owner':
      return TEST_OWNER;
    case 'managerOwn':
      // Chain-wide targets (services) have no location: any manager is "own" and "other" alike.
      return manager(ownLocationId ?? OTHER_LOCATION_ID);
    case 'managerOther':
      return manager(OTHER_LOCATION_ID);
    case 'null':
      return null;
  }
}

/** Expected code from D1: 'ok', 'FORBIDDEN' or 'UNAUTHENTICATED'. */
function expected(action: string, who: Who, scope: 'target' | 'list' = 'target'): string {
  const rule = D1[action];
  if (!rule) throw new Error(`FR-016: action ${action} is missing from the hand-written D1 table`);
  if (who === 'null') return 'UNAUTHENTICATED';
  if (who === 'owner') return 'ok';
  if (rule === 'owner') return 'FORBIDDEN';
  if (rule === 'staff' || scope === 'list') return 'ok';
  return who === 'managerOwn' ? 'ok' : 'FORBIDDEN';
}

const STATUS: Record<string, number> = { FORBIDDEN: 403, UNAUTHENTICATED: 401, NOT_FOUND: 404 };

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
});

function ownLocation(row: WriteCase, fixture: unknown): string | null {
  const target = row.lockTarget?.(fixture);
  return target?.table === 'location' ? target.id : null;
}

async function checkWriteRow(row: WriteCase): Promise<void> {
  const { name, action, kind } = row.op.writeOp;
  for (const who of WHO) {
    const fixture = await row.setup(other);
    const actor = actorFor(who, ownLocation(row, fixture));
    const want = expected(action, who);
    const before = await row.snapshot(other, fixture);
    const got = await outcomeOf(row.call({ db: runtime }, actor, row.validInput(fixture)));
    if (got.code !== want) {
      throw new Error(`FR-016: ${name} (${action}) as ${who} gave ${got.code}, expected ${want}`, {
        cause: got.error,
      });
    }
    if (want !== 'ok') {
      expect(got.status, `${name} as ${who}`).toBe(STATUS[want]);
      // FR-016 (1), NFR-002: a denied call changes nothing.
      expect(await row.snapshot(other, fixture), `${name} as ${who} unchanged`).toEqual(before);
    }
  }
  // Creations without a target name no existing row, so there is no id to miss (R2-2).
  if (kind === 'create' && TARGETLESS_CREATE_OPS.includes(name)) return;
  // QĐ-G2-2: an id that does not exist → 404 before 403, for every signed-in actor.
  if (!row.missingInput) throw new Error(`FR-016: ${name} has no missingInput in cases.ts`);
  for (const who of WHO) {
    const fixture = await row.setup(other);
    const actor = actorFor(who, ownLocation(row, fixture));
    const want = who === 'null' ? 'UNAUTHENTICATED' : 'NOT_FOUND';
    const got = await outcomeOf(row.call({ db: runtime }, actor, row.missingInput(fixture)));
    if (got.code !== want) {
      throw new Error(
        `FR-016: ${name} (${action}) on a missing id as ${who} gave ${got.code}, expected ${want}`,
        { cause: got.error },
      );
    }
    expect(got.status).toBe(STATUS[want]);
  }
}

async function checkReadRow(row: ReadCase): Promise<void> {
  const title = readCaseTitle(row);
  if (row.scope === 'internal' || row.scope === 'public') {
    throw new Error(`FR-016: ${title} is ${row.scope}, not in D1`);
  }
  const scope = row.scope;
  for (const who of WHO) {
    const fixture = await row.setup(other);
    const actor = actorFor(who, row.locationOf(fixture));
    const want = expected(row.action, who, scope);
    const got = await outcomeOf(row.call({ db: runtime }, actor, row.validInput(fixture)));
    if (got.code !== want) {
      throw new Error(
        `FR-016: ${title} (${row.action}) as ${who} gave ${got.code}, expected ${want}`,
        { cause: got.error },
      );
    }
    if (want !== 'ok') expect(got.status).toBe(STATUS[want]);
    // A `list` read with a location (listLocations) filters instead of refusing (review T033,
    // security): the fixture's entity is listed for the owner and its manager, and never for a
    // manager of another location. Chain-wide lists (listServices, locationOf null) are exempt.
    const location = row.locationOf(fixture);
    if (scope === 'list' && location !== null && want === 'ok') {
      const listed = JSON.stringify(got.value).includes(location);
      if (listed !== (who !== 'managerOther')) {
        throw new Error(
          `FR-016: ${title} as ${who} ${listed ? 'lists' : 'does not list'} the location of the fixture`,
        );
      }
    }
  }
  if (row.scope === 'list') return;
  if (!row.missingInput) throw new Error(`FR-016: ${title} has no missingInput in read-cases.ts`);
  for (const who of WHO) {
    const fixture = await row.setup(other);
    const actor = actorFor(who, row.locationOf(fixture));
    const want = who === 'null' ? 'UNAUTHENTICATED' : 'NOT_FOUND';
    const got = await outcomeOf(row.call({ db: runtime }, actor, row.missingInput(fixture)));
    if (got.code !== want) {
      throw new Error(
        `FR-016: ${title} on a missing id as ${who} gave ${got.code}, expected ${want}`,
        { cause: got.error },
      );
    }
  }
}

describe('FR-016 every write and read op follows matrix D1', () => {
  it('R2-G8 the hand-written D1 table names exactly the actions of ACTION_RULES (names only)', () => {
    // Only the key sets are compared, never the rules: the expected rule of each action still
    // comes from the hand-written table, not from authorize().
    const sorted = (keys: string[]) => [...keys].sort();
    expect(sorted(Object.keys(D1))).toEqual(sorted(Object.keys(ACTION_RULES)));
  });

  it('the hand-written D1 table names every action used by the tables', () => {
    const actions = [
      ...WRITE_CASES.map((row) => row.op.writeOp.action as string),
      ...ADMIN_READ_CASES.map((row) => row.action),
    ];
    expect(actions.filter((a) => !Object.hasOwn(D1, a))).toEqual([]);
  });

  it('R2-2 only createLocation and createService skip the missing-id check (createBarber does not)', () => {
    expect([...TARGETLESS_CREATE_OPS]).toEqual(['createLocation', 'createService']);
  });

  it('D1 expectations: owner ok; manager own/other by rule; null → 401', () => {
    expect(WHO.map((w) => expected('createLocation', w))).toEqual([
      'ok',
      'FORBIDDEN',
      'FORBIDDEN',
      'UNAUTHENTICATED',
    ]);
    expect(WHO.map((w) => expected('listServices', w))).toEqual([
      'ok',
      'ok',
      'ok',
      'UNAUTHENTICATED',
    ]);
    expect(WHO.map((w) => expected('saveTemplateDay', w))).toEqual([
      'ok',
      'ok',
      'FORBIDDEN',
      'UNAUTHENTICATED',
    ]);
    expect(WHO.map((w) => expected('listBarbers', w, 'list'))).toEqual([
      'ok',
      'ok',
      'ok',
      'UNAUTHENTICATED',
    ]);
  });

  for (const row of WRITE_CASES) {
    it(`FR-016 ${row.op.writeOp.name} × {owner, manager own, manager other, null} and 404 before 403`, async () => {
      await checkWriteRow(row);
    });
  }
  for (const row of ADMIN_READ_CASES) {
    it(`FR-016 read ${readCaseTitle(row)} × {owner, manager own, manager other, null} and 404 before 403`, async () => {
      await checkReadRow(row);
    });
  }

  // T030: the internal reads take no actor (plan "Giao diện"). Only an exact, hand-written list
  // may skip matrix D1, so that an admin read cannot escape it by being marked internal.
  it('internal reads (no actor) are exactly loadScheduleData, eligibleBarbers, computeAvailability, possibleStarts', () => {
    expect(INTERNAL_READ_CASES.map((row) => row.name).sort()).toEqual([
      'computeAvailability',
      'eligibleBarbers',
      'loadScheduleData',
      'possibleStarts',
    ]);
  });
  for (const row of INTERNAL_READ_CASES) {
    it(`internal read ${row.name} succeeds without an actor`, async () => {
      const fixture = await row.setup(other);
      const got = await outcomeOf(row.call({ db: runtime }, null, row.validInput(fixture)));
      expect(got.code, row.name).toBe('ok');
    });
  }

  // T031: the customer read takes no actor (FR-016: "Khách ... chỉ đọc được danh sách dành cho
  // khách"). Same rule as above: only an exact, hand-written list may skip matrix D1.
  // The "same result for every actor" case documents the contract only: the row's `call`
  // ignores the actor (publicCatalog takes none), so it cannot fail on its own (review T031).
  it('public reads (no actor, customers) are exactly publicCatalog', () => {
    expect(PUBLIC_READ_CASES.map((row) => row.name).sort()).toEqual(['publicCatalog']);
  });
  for (const row of PUBLIC_READ_CASES) {
    it(`public read ${row.name} succeeds for every actor, null included, with the same result`, async () => {
      const fixture = await row.setup(other);
      const results: unknown[] = [];
      for (const who of WHO) {
        const actor = actorFor(who, row.locationOf(fixture));
        const got = await outcomeOf(row.call({ db: runtime }, actor, row.validInput(fixture)));
        expect(got.code, `${row.name} as ${who}`).toBe('ok');
        results.push(got.value);
      }
      for (const result of results) expect(result).toEqual(results[0]);
    });
  }
});

describe('FR-016 control cases (fake ops)', () => {
  for (const row of FAKE_WRITE_CASES) {
    it(`control: correct fake ${row.op.writeOp.name} (${row.op.writeOp.action}) passes`, async () => {
      await checkWriteRow(row);
    });
  }
  for (const row of FAKE_READ_CASES) {
    it(`control: correct fake read ${row.name} passes`, async () => {
      await checkReadRow(row);
    });
  }

  // A list read by location: the correct fake keeps a manager's own location only.
  const fakeListRow = (filters: boolean) =>
    readCase<LocationFixture, Record<string, never>>({
      name: filters ? 'fakeListOwnLocations' : 'fakeListAllLocations',
      action: 'listLocations',
      scope: 'list',
      setup: (db) => insertLocationFixture(db),
      call: async (ctx, actor) => {
        if (!actor) throw new AppError('UNAUTHENTICATED');
        const rows = await ctx.db!.sql<{ id: string }[]>`SELECT id FROM location ORDER BY id`;
        return filters && actor.role === 'manager'
          ? rows.filter((r) => r.id === actor.locationId)
          : rows;
      },
      validInput: () => ({}),
      locationOf: (f) => f.locationId,
    });

  it('control: a list read that keeps a manager to their own location passes (review T033)', async () => {
    await checkReadRow(fakeListRow(true));
  });

  it('control: a list read that shows a manager every location is reported (review T033)', async () => {
    await expect(checkReadRow(fakeListRow(false))).rejects.toThrow(
      'FR-016: fakeListAllLocations as managerOther lists the location of the fixture',
    );
  });

  it('control: a correct fake createBarber passes, including the missing-location check (R2-2)', async () => {
    await checkWriteRow(barberCreateRow(fakeCreateBarber));
  });

  it('control: a createBarber row without missingInput is reported (R2-2)', async () => {
    const row = barberCreateRow(fakeCreateBarber);
    delete row.missingInput;
    await expect(checkWriteRow(row)).rejects.toThrow(
      'FR-016: fakeCreateBarber has no missingInput in cases.ts',
    );
  });

  it('control: a createBarber that checks permission before resolving the location is reported (R2-2)', async () => {
    await expect(checkWriteRow(barberCreateRow(fakeCreateBarberAuthorizesFirst))).rejects.toThrow(
      'FR-016: fakeCreateBarberAuthorizesFirst (createBarber) on a missing id as managerOwn gave FORBIDDEN, expected NOT_FOUND',
    );
  });

  it('control: an op that checks permission before resolving the target is reported (403 before 404)', async () => {
    await expect(checkWriteRow(barberRenameRow(fakeAuthorizesBeforeResolving))).rejects.toThrow(
      'FR-016: fakeAuthorizesBeforeResolving (renameBarber) on a missing id as managerOwn gave FORBIDDEN, expected NOT_FOUND',
    );
  });
});
