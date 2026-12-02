// Shared parameter table of admin read functions (tasks.md "Quy ước chung", T013b). Every
// functional task that exports a read function (listed in READ_OPS of the catalog barrel) adds one
// row; fr016-permissions and vc14-registry run for every row automatically.
import type { Actor } from '../../../src/server/auth/actor';
import {
  getBarber,
  getLocation,
  getWeekSchedule,
  listBarbers,
  listLocations,
  listServiceAudit,
  listServices,
  publicCatalog,
} from '../../../src/server/catalog/index';
import {
  computeAvailability,
  eligibleBarbers,
  loadScheduleData,
  possibleStarts,
} from '../../../src/server/catalog/internal';
import type { DbClient } from '../../../src/server/db/client';
import type { WriteContext } from '../../../src/server/db/tx';
import {
  insertBarberFixture,
  insertLocationFixture,
  insertServiceFixture,
  MISSING_ROW_ID,
  type BarberFixture,
  type LocationFixture,
  type ServiceFixture,
} from './cases';

/**
 * - `target`: reads one entity (getLocation, getBarber, listServiceAudit of a service, the barbers
 *   of the location named by listBarbers...): the permission depends on the entity's location; a
 *   missing id → 404 before 403.
 * - `list`: lists what the actor may see (listLocations, listServices): a manager is given their
 *   own location as the target (authorize JSDoc, review G7), so the call succeeds for any manager
 *   unless the rule is owner-only.
 * - `internal`: a server-internal function for F3/F4 (T029, T030; plan "Giao diện": no actor, no
 *   permission), exported by catalog/internal.ts. Not part of matrix D1: fr016-permissions checks
 *   that the call succeeds without an actor and that the internal rows are exactly its
 *   hand-written list; vc14-registry checks that internal.ts exports exactly these rows.
 * - `public`: the customer read (T031, publicCatalog; plan "Giao diện": "công khai"), exported by
 *   the barrel index.ts. Takes no actor and returns only the allowlisted DTO (TM-11). Not part of
 *   matrix D1 either: fr016-permissions checks that the public rows are exactly its hand-written
 *   list and that each succeeds for every actor, null included.
 */
export type ReadScope = 'target' | 'list' | 'internal' | 'public';

export interface ReadCase<F = unknown, I = unknown> {
  /** Exported function name, listed in READ_OPS. */
  readonly name: string;
  /** Tells apart two rows of the same function (B-57: getWeekSchedule by location / barber). */
  readonly label?: string;
  /** Permission action of matrix D1 (key of ACTION_RULES); '-' for an `internal` or `public` row. */
  readonly action: string;
  readonly scope: ReadScope;
  /** Inserts the data the read needs (migrator client) and returns ids. */
  setup(db: DbClient): Promise<F>;
  /** Calls the read through the service layer. */
  call(ctx: WriteContext, actor: Actor | null, input: I): Promise<unknown>;
  /** An input that succeeds for the owner on fresh fixture data. */
  validInput(fixture: F): I;
  /** Like validInput but targeting an id that does not exist (`target` scope only). */
  missingInput?(fixture: F): I;
  /** Location of the entity read (null for chain-wide entities); "manager of own location". */
  locationOf(fixture: F): string | null;
}

/** Name of a row in test titles and messages: the function, plus its label if any (B-57). */
export function readCaseTitle(row: Pick<ReadCase, 'name' | 'label'>): string {
  return row.label ? `${row.name} (${row.label})` : row.name;
}

/** Keeps the fixture/input types of a row while storing it in READ_CASES. */
export function readCase<F, I>(row: ReadCase<F, I>): ReadCase {
  return row as ReadCase;
}

/** A Monday: the week read by the getWeekSchedule rows (T032). */
const WEEK_START = '2026-11-30';

/** Range of the internal rows: 31 days, the TM-17 maximum. */
const RANGE = { from: '2026-12-01', to: '2026-12-31' } as const;

/**
 * Rows of every read op in READ_OPS (T015: listLocations, getLocation; T017: listServices; T018:
 * listServiceAudit; T019: listBarbers, getBarber; T029, T030: the internal reads; T031:
 * publicCatalog; T032: getWeekSchedule, one row per form).
 */
export const READ_CASES: readonly ReadCase[] = [
  readCase<LocationFixture, Record<string, never>>({
    name: 'listLocations',
    action: 'listLocations',
    scope: 'list',
    setup: (db) => insertLocationFixture(db),
    call: (ctx, actor) => listLocations(actor, ctx),
    validInput: () => ({}),
    locationOf: (f) => f.locationId,
  }),
  readCase<LocationFixture, { locationId: string }>({
    name: 'getLocation',
    action: 'getLocation',
    scope: 'target',
    setup: (db) => insertLocationFixture(db),
    call: (ctx, actor, input) => getLocation(actor, input, ctx),
    validInput: (f) => ({ locationId: f.locationId }),
    missingInput: () => ({ locationId: MISSING_ROW_ID }),
    locationOf: (f) => f.locationId,
  }),
  // G-11: chain-wide, owner and every manager (rule `staff`); no target, no location.
  readCase<ServiceFixture, Record<string, never>>({
    name: 'listServices',
    action: 'listServices',
    scope: 'list',
    setup: (db) => insertServiceFixture(db),
    call: (ctx, actor) => listServices(actor, ctx),
    validInput: () => ({}),
    locationOf: () => null,
  }),
  // FR-003 (3): owner only (rule `owner`): every manager → 403, null → 401; an id that is neither
  // a service nor in the log → 404 before 403.
  readCase<ServiceFixture, { serviceId: string }>({
    name: 'listServiceAudit',
    action: 'listServiceAudit',
    scope: 'target',
    setup: (db) => insertServiceFixture(db),
    call: (ctx, actor, input) => listServiceAudit(actor, input, ctx),
    validInput: (f) => ({ serviceId: f.serviceId }),
    missingInput: () => ({ serviceId: MISSING_ROW_ID }),
    locationOf: () => null,
  }),
  // T019: listBarbers names one location (input locationId), so it is a `target` read: a manager
  // of another location → 403, a location that does not exist → 404 before 403.
  readCase<BarberFixture, { locationId: string }>({
    name: 'listBarbers',
    action: 'listBarbers',
    scope: 'target',
    setup: (db) => insertBarberFixture(db),
    call: (ctx, actor, input) => listBarbers(actor, input, ctx),
    validInput: (f) => ({ locationId: f.locationId }),
    missingInput: () => ({ locationId: MISSING_ROW_ID }),
    locationOf: (f) => f.locationId,
  }),
  readCase<BarberFixture, { barberId: string }>({
    name: 'getBarber',
    action: 'getBarber',
    scope: 'target',
    setup: (db) => insertBarberFixture(db),
    call: (ctx, actor, input) => getBarber(actor, input, ctx),
    validInput: (f) => ({ barberId: f.barberId }),
    missingInput: () => ({ barberId: MISSING_ROW_ID }),
    locationOf: (f) => f.locationId,
  }),
  // T032: the week of a location, then the week of one barber (location from the database).
  readCase<BarberFixture, { locationId: string; weekStart: string }>({
    name: 'getWeekSchedule',
    label: 'by location',
    action: 'getWeekSchedule',
    scope: 'target',
    setup: (db) => insertBarberFixture(db),
    call: (ctx, actor, input) => getWeekSchedule(actor, input, ctx),
    validInput: (f) => ({ locationId: f.locationId, weekStart: WEEK_START }),
    missingInput: () => ({ locationId: MISSING_ROW_ID, weekStart: WEEK_START }),
    locationOf: (f) => f.locationId,
  }),
  readCase<BarberFixture, { barberId: string; weekStart: string }>({
    name: 'getWeekSchedule',
    label: 'by barber',
    action: 'getWeekSchedule',
    scope: 'target',
    setup: (db) => insertBarberFixture(db),
    call: (ctx, actor, input) => getWeekSchedule(actor, input, ctx),
    validInput: (f) => ({ barberId: f.barberId, weekStart: WEEK_START }),
    missingInput: () => ({ barberId: MISSING_ROW_ID, weekStart: WEEK_START }),
    locationOf: (f) => f.locationId,
  }),
  // T031: the customer read; the actor is not passed (there is none).
  readCase<BarberFixture, { locationId: string }>({
    name: 'publicCatalog',
    action: '-',
    scope: 'public',
    setup: (db) => insertBarberFixture(db),
    call: (ctx, _actor, input) => publicCatalog(input.locationId, ctx),
    validInput: (f) => ({ locationId: f.locationId }),
    locationOf: (f) => f.locationId,
  }),
  readCase<BarberFixture, { locationId: string }>({
    name: 'loadScheduleData',
    action: '-',
    scope: 'internal',
    setup: (db) => insertBarberFixture(db),
    call: (ctx, _actor, input) => loadScheduleData(input.locationId, RANGE.from, RANGE.to, ctx),
    validInput: (f) => ({ locationId: f.locationId }),
    locationOf: (f) => f.locationId,
  }),
  readCase<BarberFixture, { locationId: string; serviceId: string }>({
    name: 'eligibleBarbers',
    action: '-',
    scope: 'internal',
    setup: (db) => insertBarberFixture(db),
    call: (ctx, _actor, input) => eligibleBarbers(input.locationId, input.serviceId, ctx),
    validInput: (f) => ({ locationId: f.locationId, serviceId: MISSING_ROW_ID }),
    locationOf: (f) => f.locationId,
  }),
  readCase<BarberFixture, BarberFixture>({
    name: 'computeAvailability',
    action: '-',
    scope: 'internal',
    setup: (db) => insertBarberFixture(db),
    call: async (ctx, _actor, f) =>
      computeAvailability(
        await loadScheduleData(f.locationId, RANGE.from, RANGE.to, ctx),
        f.barberId,
        RANGE.from,
      ),
    validInput: (f) => f,
    locationOf: (f) => f.locationId,
  }),
  // Pure function: no data to set up.
  readCase<Record<string, never>, Record<string, never>>({
    name: 'possibleStarts',
    action: '-',
    scope: 'internal',
    setup: async () => ({}),
    call: async () => possibleStarts([{ start: 480, end: 720 }], 60),
    validInput: () => ({}),
    locationOf: () => null,
  }),
];
