// Test-only ops for the table-driven tests of T013b (VC-3, VC-4, VC-13, FR-016). WRITE_CASES and
// READ_CASES are empty until T015, so each test file also runs its check on these fakes: correct
// ones (the check must pass) and deliberately broken ones (the check must report them). They live
// in a separate registry (createWriteOpRegistry), so the application registry and VC-14 never
// see them.
import { randomUUID } from 'node:crypto';
import type { Actor } from '../../../src/server/auth/actor';
import { authorize, requireActor } from '../../../src/server/auth/authorize';
import { resolveAndAuthorize } from '../../../src/server/auth/resolve';
import { createWriteOpRegistry } from '../../../src/server/catalog/define-op';
import { parseExpectedVersion } from '../../../src/server/catalog/version';
import { getDbClient, type DbClient } from '../../../src/server/db/client';
import { runWriteTx, withLocationLock, type WriteContext } from '../../../src/server/db/tx';
import { bumpVersion, lockVersionRow } from '../../../src/server/db/version';
import { AppError } from '../../../src/server/errors';
import { writeCase, type CaseSnapshot, type WriteCase } from './cases';
import { readCase, type ReadCase } from './read-cases';

export const fakeOps = createWriteOpRegistry();

/** Location id that exists nowhere: "manager of another location" for FR-016. */
export const OTHER_LOCATION_ID = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f';
/** An id that never exists. */
export const MISSING_ID = '9e9e9e9e-9e9e-4e9e-8e9e-9e9e9e9e9e9e';

export type WriteResult = { ok: true; newVersion: number };

type LocationInput = { locationId: string; address: string; expectedVersion?: unknown };
type BarberInput = { barberId: string; displayName: string; expectedVersion?: unknown };

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppError('VALIDATION_ERROR', `Vui lòng nhập ${field}.`);
  }
  return value.trim();
}

// --- Correct fakes: the 10-step protocol of the plan, in order. ---------------------------------

/** owner rule, location.version: edits a location address. */
export const fakeUpdateLocationAddress = fakeOps.define(
  {
    name: 'fakeUpdateLocationAddress',
    action: 'updateLocation',
    versionUnit: 'location.version',
    kind: 'update',
  },
  async (ctx: WriteContext, actor: Actor | null, input: LocationInput): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(input.expectedVersion); // 2
    const address = text(input.address, 'địa chỉ');
    return runWriteTx(ctx, 'fakeUpdateLocationAddress', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'updateLocation',
        'location',
        input.locationId,
      ); // 3, 4
      return withLocationLock(tx, target.id, async () => {
        const current = await lockVersionRow(tx, 'location', target.id, 'version', expected); // 5, 6
        const [row] = await tx.sql<{ address: string }[]>`
          SELECT address FROM location WHERE id = ${target.id}`;
        if (row!.address === address) return { ok: true as const, newVersion: current }; // 7
        await tx.sql`UPDATE location SET address = ${address} WHERE id = ${target.id}`;
        const newVersion = await bumpVersion(tx, 'location', target.id, 'version', expected); // 9
        return { ok: true as const, newVersion };
      });
    });
  },
);

/** location rule, barber.version: renames a barber (locks its location first). */
export const fakeRenameBarber = fakeOps.define(
  {
    name: 'fakeRenameBarber',
    action: 'renameBarber',
    versionUnit: 'barber.version',
    kind: 'update',
  },
  async (ctx: WriteContext, actor: Actor | null, input: BarberInput): Promise<WriteResult> => {
    const who = requireActor(actor);
    const expected = parseExpectedVersion(input.expectedVersion);
    const displayName = text(input.displayName, 'tên thợ');
    return runWriteTx(ctx, 'fakeRenameBarber', async (tx) => {
      const target = await resolveAndAuthorize(tx, who, 'renameBarber', 'barber', input.barberId);
      return withLocationLock(tx, target.locationId!, async () => {
        const current = await lockVersionRow(tx, 'barber', target.id, 'version', expected);
        const [row] = await tx.sql<{ display_name: string }[]>`
          SELECT display_name FROM barber WHERE id = ${target.id}`;
        if (row!.display_name === displayName) return { ok: true as const, newVersion: current };
        await tx.sql`UPDATE barber SET display_name = ${displayName} WHERE id = ${target.id}`;
        const newVersion = await bumpVersion(tx, 'barber', target.id, 'version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);

type CreateBarberInput = { locationId: string; displayName: string };

/**
 * location rule, creation with a target (R2-2): adds a barber to a location, so the location is
 * resolved (404) before the permission check (403), like any op with a target.
 */
export const fakeCreateBarber = fakeOps.define(
  { name: 'fakeCreateBarber', action: 'createBarber', versionUnit: null, kind: 'create' },
  async (
    ctx: WriteContext,
    actor: Actor | null,
    input: CreateBarberInput,
  ): Promise<{ ok: true; id: string }> => {
    const who = requireActor(actor);
    const displayName = text(input.displayName, 'tên thợ');
    return runWriteTx(ctx, 'fakeCreateBarber', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'createBarber',
        'location',
        input.locationId,
      );
      return withLocationLock(tx, target.id, async () => {
        const [row] = await tx.sql<{ id: string }[]>`
          INSERT INTO barber (location_id, display_name)
          VALUES (${target.id}, ${displayName}) RETURNING id`;
        return { ok: true as const, id: row!.id };
      });
    });
  },
);

// --- Broken fakes (controls): each one breaks exactly one rule. ----------------------------------

/**
 * FR-016 control (R2-2): a creation with a target that checks the permission on the location id
 * of the input before resolving it, so a manager gets 403 for a location that does not exist.
 */
export const fakeCreateBarberAuthorizesFirst = fakeOps.define(
  {
    name: 'fakeCreateBarberAuthorizesFirst',
    action: 'createBarber',
    versionUnit: null,
    kind: 'create',
  },
  async (
    ctx: WriteContext,
    actor: Actor | null,
    input: CreateBarberInput,
  ): Promise<{ ok: true; id: string }> => {
    const who = requireActor(actor);
    // Bug on purpose: authorize runs on the client's id before the location is resolved.
    authorize(who, 'createBarber', input.locationId);
    return fakeCreateBarber(ctx, who, input);
  },
);

/** VC-3 control: never compares the version (writes with whatever version it finds). */
export const fakeIgnoresVersion = fakeOps.define(
  {
    name: 'fakeIgnoresVersion',
    action: 'updateLocation',
    versionUnit: 'location.version',
    kind: 'update',
  },
  async (ctx: WriteContext, actor: Actor | null, input: LocationInput): Promise<WriteResult> => {
    const who = requireActor(actor);
    parseExpectedVersion(input.expectedVersion);
    const address = text(input.address, 'địa chỉ');
    return runWriteTx(ctx, 'fakeIgnoresVersion', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'updateLocation',
        'location',
        input.locationId,
      );
      return withLocationLock(tx, target.id, async () => {
        const [row] = await tx.sql<{ version: number }[]>`
          UPDATE location SET address = ${address}, version = version + 1
          WHERE id = ${target.id} RETURNING version`;
        return { ok: true as const, newVersion: row!.version };
      });
    });
  },
);

/** VC-4 control: looks the target up (outside runWriteTx) before validating expectedVersion. */
export const fakeLooksUpBeforeValidating = fakeOps.define(
  {
    name: 'fakeLooksUpBeforeValidating',
    action: 'updateLocation',
    versionUnit: 'location.version',
    kind: 'update',
  },
  async (ctx: WriteContext, actor: Actor | null, input: LocationInput): Promise<WriteResult> => {
    const who = requireActor(actor);
    const db = ctx.db ?? getDbClient();
    await db.sql`SELECT id FROM location WHERE id = ${input.locationId}`; // too early
    return fakeUpdateLocationAddress(ctx, who, input);
  },
);

/**
 * VC-4 control (R2-G6): looks the target up on the default client (getDbClient(), ignoring
 * ctx.db) before validating. query-spy on ctx.db sees nothing; only the getDbClient stub of
 * vc04-version-required.test.ts catches it.
 */
export const fakeUsesDefaultClient = fakeOps.define(
  {
    name: 'fakeUsesDefaultClient',
    action: 'updateLocation',
    versionUnit: 'location.version',
    kind: 'update',
  },
  async (ctx: WriteContext, actor: Actor | null, input: LocationInput): Promise<WriteResult> => {
    const who = requireActor(actor);
    await getDbClient().sql`SELECT id FROM location WHERE id = ${input.locationId}`; // wrong client
    return fakeUpdateLocationAddress(ctx, who, input);
  },
);

/** VC-13 control: writes and bumps the version even when nothing changes. */
export const fakeAlwaysWrites = fakeOps.define(
  {
    name: 'fakeAlwaysWrites',
    action: 'updateLocation',
    versionUnit: 'location.version',
    kind: 'update',
  },
  async (ctx: WriteContext, actor: Actor | null, input: LocationInput): Promise<WriteResult> => {
    const who = requireActor(actor);
    const expected = parseExpectedVersion(input.expectedVersion);
    const address = text(input.address, 'địa chỉ');
    return runWriteTx(ctx, 'fakeAlwaysWrites', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'updateLocation',
        'location',
        input.locationId,
      );
      return withLocationLock(tx, target.id, async () => {
        await lockVersionRow(tx, 'location', target.id, 'version', expected);
        await tx.sql`UPDATE location SET address = ${address} WHERE id = ${target.id}`;
        const newVersion = await bumpVersion(tx, 'location', target.id, 'version', expected);
        return { ok: true as const, newVersion };
      });
    });
  },
);

/**
 * FR-016 control: checks the permission before deciding "not found", so a manager gets 403 for an
 * id that does not exist (QĐ-G2-2 requires 404 first). Valid ids behave like fakeRenameBarber.
 */
export const fakeAuthorizesBeforeResolving = fakeOps.define(
  {
    name: 'fakeAuthorizesBeforeResolving',
    action: 'renameBarber',
    versionUnit: 'barber.version',
    kind: 'update',
  },
  async (ctx: WriteContext, actor: Actor | null, input: BarberInput): Promise<WriteResult> => {
    const who = requireActor(actor);
    parseExpectedVersion(input.expectedVersion);
    text(input.displayName, 'tên thợ');
    const db = ctx.db ?? getDbClient();
    const [row] = await db.sql<{ location_id: string }[]>`
      SELECT location_id FROM barber WHERE id = ${input.barberId}`;
    // Bug on purpose: authorize runs before the missing row is reported.
    authorize(who, 'renameBarber', row?.location_id ?? null);
    if (!row) throw new AppError('NOT_FOUND');
    return fakeRenameBarber(ctx, who, input);
  },
);

// --- Fixtures and rows. --------------------------------------------------------------------------

let seq = 0;
const unique = (label: string) => `${label} ${++seq} ${randomUUID().slice(0, 8)}`;

async function insertLocation(db: DbClient): Promise<string> {
  const [row] = await db.sql<{ id: string }[]>`
    INSERT INTO location (name, address, phone)
    VALUES (${unique('Cơ sở giả')}, 'Địa chỉ cũ', '0281234567') RETURNING id`;
  return row!.id;
}

async function updatedAt(db: DbClient, table: 'location' | 'barber', id: string) {
  const [row] = await db.sql<{ at: string }[]>`
    SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
    FROM ${db.sql(table)} WHERE id = ${id}`;
  return row?.at ?? null;
}

type LocationFixture = { locationId: string };

/** A row for an op with the input shape of fakeUpdateLocationAddress. */
export function locationAddressRow(
  op: typeof fakeUpdateLocationAddress,
): WriteCase<LocationFixture, LocationInput> {
  return {
    op,
    setup: async (db) => ({ locationId: await insertLocation(db) }),
    call: (ctx, actor, input) => op(ctx, actor, input),
    validInput: (f) => ({ locationId: f.locationId, address: 'Địa chỉ mới', expectedVersion: 1 }),
    noOpInput: (f) => ({ locationId: f.locationId, address: '  Địa chỉ cũ ', expectedVersion: 1 }),
    missingInput: () => ({ locationId: MISSING_ID, address: 'Địa chỉ mới', expectedVersion: 1 }),
    lockTarget: (f) => ({ table: 'location', id: f.locationId }),
    unitId: (f) => f.locationId,
    async snapshot(db, f): Promise<CaseSnapshot> {
      const [row] = await db.sql<{ version: number; schedule_version: number; address: string }[]>`
        SELECT version, schedule_version, address FROM location WHERE id = ${f.locationId}`;
      return {
        versions: {
          'location.version': row!.version,
          'location.schedule_version': row!.schedule_version,
        },
        children: [{ address: row!.address }],
        auditEntries: 0,
        updatedAt: await updatedAt(db, 'location', f.locationId),
      };
    },
  };
}

type BarberFixture = { locationId: string; barberId: string };

/** A row for an op with the input shape of fakeRenameBarber. */
export function barberRenameRow(
  op: typeof fakeRenameBarber,
): WriteCase<BarberFixture, BarberInput> {
  return {
    op,
    async setup(db) {
      const locationId = await insertLocation(db);
      const [row] = await db.sql<{ id: string }[]>`
        INSERT INTO barber (location_id, display_name) VALUES (${locationId}, 'Minh') RETURNING id`;
      return { locationId, barberId: row!.id };
    },
    call: (ctx, actor, input) => op(ctx, actor, input),
    validInput: (f) => ({ barberId: f.barberId, displayName: 'Minh A', expectedVersion: 1 }),
    noOpInput: (f) => ({ barberId: f.barberId, displayName: ' Minh  ', expectedVersion: 1 }),
    missingInput: () => ({ barberId: MISSING_ID, displayName: 'Minh A', expectedVersion: 1 }),
    lockTarget: (f) => ({ table: 'location', id: f.locationId }),
    unitId: (f) => f.barberId,
    async snapshot(db, f): Promise<CaseSnapshot> {
      const [row] = await db.sql<
        { version: number; services_version: number; schedule_version: number; name: string }[]
      >`
        SELECT version, services_version, schedule_version, display_name AS name
        FROM barber WHERE id = ${f.barberId}`;
      return {
        versions: {
          'barber.version': row!.version,
          'barber.services_version': row!.services_version,
          'barber.schedule_version': row!.schedule_version,
        },
        children: [{ displayName: row!.name }],
        auditEntries: 0,
        updatedAt: await updatedAt(db, 'barber', f.barberId),
      };
    },
  };
}

/**
 * A row for a creation with a target (shape of fakeCreateBarber). Not in FAKE_WRITE_CASES: it has
 * no versionUnit or noOpInput, and only FR-016 uses it (R2-2).
 */
export function barberCreateRow(
  op: typeof fakeCreateBarber,
): WriteCase<LocationFixture, CreateBarberInput> {
  return {
    op,
    setup: async (db) => ({ locationId: await insertLocation(db) }),
    call: (ctx, actor, input) => op(ctx, actor, input),
    validInput: (f) => ({ locationId: f.locationId, displayName: 'Thợ mới' }),
    missingInput: () => ({ locationId: MISSING_ID, displayName: 'Thợ mới' }),
    lockTarget: (f) => ({ table: 'location', id: f.locationId }),
    async snapshot(db, f): Promise<CaseSnapshot> {
      const [location] = await db.sql<{ version: number; schedule_version: number }[]>`
        SELECT version, schedule_version FROM location WHERE id = ${f.locationId}`;
      const barbers = await db.sql<{ display_name: string }[]>`
        SELECT display_name FROM barber WHERE location_id = ${f.locationId} ORDER BY id`;
      return {
        versions: {
          'location.version': location!.version,
          'location.schedule_version': location!.schedule_version,
        },
        children: barbers.map((b) => ({ displayName: b.display_name })),
        auditEntries: 0,
        updatedAt: await updatedAt(db, 'location', f.locationId),
      };
    },
  };
}

/** Correct fake write rows (the checks must pass on them). */
export const FAKE_WRITE_CASES: readonly WriteCase[] = [
  writeCase(locationAddressRow(fakeUpdateLocationAddress)),
  writeCase(barberRenameRow(fakeRenameBarber)),
];

// --- Fake read op. -------------------------------------------------------------------------------

/** location rule (getLocation): reads one location after resolve (404) and authorize (403). */
export async function fakeGetLocation(
  ctx: WriteContext,
  actor: Actor | null,
  input: { locationId: string },
): Promise<{ id: string; version: number }> {
  const db = ctx.db ?? getDbClient();
  const target = await resolveAndAuthorize(db, actor, 'getLocation', 'location', input.locationId);
  const [row] = await db.sql<{ id: string; version: number }[]>`
    SELECT id, version FROM location WHERE id = ${target.id}`;
  return row!;
}

export const FAKE_READ_CASES: readonly ReadCase[] = [
  readCase<LocationFixture, { locationId: string }>({
    name: 'fakeGetLocation',
    action: 'getLocation',
    scope: 'target',
    setup: async (db) => ({ locationId: await insertLocation(db) }),
    call: (ctx, actor, input) => fakeGetLocation(ctx, actor, input),
    validInput: (f) => ({ locationId: f.locationId }),
    missingInput: () => ({ locationId: MISSING_ID }),
    locationOf: (f) => f.locationId,
  }),
];
