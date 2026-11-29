// Services (FR-002, FR-003, D3, D12, D14, G-11; plan F1 "Giao diện", luồng 7). Write functions
// follow the 10-step protocol of the plan (see locations.ts); a service is chain-wide, so its lock
// is the service row itself (withServiceLock, ADR-0002 Q2: allowed as the first lock). Every
// change writes its service_audit entry in the same transaction (audit.ts). Signature:
// (actor, input, ctx); `ctx` is built by server code or tests only.
import { compareVi } from '../../lib/normalize';
import type { Actor } from '../auth/actor';
import { authorize, requireActor } from '../auth/authorize';
import { resolveAndAuthorize } from '../auth/resolve';
import { getDbClient } from '../db/client';
import { runWriteTx, withServiceLock, type WriteContext } from '../db/tx';
import { bumpVersion, lockVersionRow } from '../db/version';
import { AppError } from '../errors';
import { log } from '../log';
import { testHooks } from '../test-hooks';
import {
  activeChange,
  deletedServiceChanges,
  insertServiceAudit,
  serviceChanges,
  type ServiceAuditAction,
  type ServiceAuditValue,
} from './audit';
import { defineWriteOp } from './define-op';
import { runRead } from './read';
import { expectedVersionOf, parseInput } from './schemas/parse';
import {
  createServiceSchema,
  deleteServiceSchema,
  LIST_SERVICES_LIMIT,
  listServiceAuditSchema,
  setServiceActiveSchema,
  updateServiceSchema,
  type CreateServiceInput,
  type DeleteServiceInput,
  type ListServiceAuditInput,
  type ServiceFields,
  type SetServiceActiveInput,
  type UpdateServiceInput,
} from './schemas/service';
import type { CreateResult, DeleteResult, ReadContext, WriteResult } from './types';
import { parseExpectedVersion } from './version';

/** A service as the admin screens see it. */
export type ServiceView = {
  id: string;
  name: string;
  description: string | null;
  durationMin: number;
  priceVnd: number;
  active: boolean;
  /** `service.version`: fields, active state, deletion. */
  version: number;
};

type ServiceRow = {
  id: string;
  name: string;
  description: string | null;
  duration_min: number;
  price_vnd: number;
  active: boolean;
  version: number;
};

function toView(row: ServiceRow): ServiceView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    durationMin: row.duration_min,
    priceVnd: row.price_vnd,
    active: row.active,
    version: row.version,
  };
}

/**
 * FR-002 (1)-(6), FR-003: creates an active service and its 'create' log entry. Owner only; no
 * target and no lock (LOCK_EXEMPT_OPS): name uniqueness (G-5) is service_name_key_unique.
 */
export const createService = defineWriteOp(
  { name: 'createService', action: 'createService', versionUnit: null, kind: 'create' },
  async (
    actor: Actor | null,
    input: CreateServiceInput,
    ctx: WriteContext = {},
  ): Promise<CreateResult> => {
    const who = requireActor(actor); // 1
    const data = parseInput(createServiceSchema, input); // 2
    authorize(who, 'createService', null); // 4 (no existing target)
    return runWriteTx(ctx, 'createService', async (tx) => {
      // 23505 on service_name_key_unique → RULE_VIOLATION "Tên dịch vụ đã tồn tại".
      const [row] = await tx.sql<{ id: string; version: number }[]>`
        INSERT INTO service (name, description, duration_min, price_vnd)
        VALUES (${data.name}, ${data.description}, ${data.durationMin}, ${data.priceVnd})
        RETURNING id, version`;
      await insertServiceAudit(tx, who, {
        serviceId: row!.id,
        serviceName: data.name,
        action: 'create',
        changes: serviceChanges(null, data),
      });
      return { ok: true as const, id: row!.id, newVersion: row!.version };
    });
  },
);

/**
 * FR-002 (7), FR-003 (1), luồng 7: edits name, description, duration and price (all sent).
 * Owner only; service.version. Only the fields that really changed are logged; no change → no
 * write, no log entry, same version (VC-13).
 */
export const updateService = defineWriteOp(
  {
    name: 'updateService',
    action: 'updateService',
    versionUnit: 'service.version',
    kind: 'update',
  },
  async (
    actor: Actor | null,
    input: UpdateServiceInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2: 400 before 422
    const parsed = parseInput(updateServiceSchema, input);
    const serviceId = parsed.serviceId;
    const data: ServiceFields = {
      name: parsed.name,
      description: parsed.description,
      durationMin: parsed.durationMin,
      priceVnd: parsed.priceVnd,
    };
    return runWriteTx(ctx, 'updateService', async (tx) => {
      const target = await resolveAndAuthorize(tx, who, 'updateService', 'service', serviceId); // 3, 4
      return withServiceLock(tx, target.id, async () => {
        // 5
        const current = await lockVersionRow(tx, 'service', target.id, 'version', expected); // 6
        const [row] = await tx.sql<ServiceRow[]>`
          SELECT id, name, description, duration_min, price_vnd, active, version
          FROM service WHERE id = ${target.id}`;
        const stored = toView(row!);
        const changes = serviceChanges(stored, data);
        if (changes.length === 0) return { ok: true as const, newVersion: current }; // 7
        // 9 (8: name uniqueness is service_name_key_unique; 23505 → RULE_VIOLATION).
        await tx.sql`
          UPDATE service SET name = ${data.name}, description = ${data.description},
            duration_min = ${data.durationMin}, price_vnd = ${data.priceVnd}
          WHERE id = ${target.id}`;
        const newVersion = await bumpVersion(tx, 'service', target.id, 'version', expected);
        await insertServiceAudit(tx, who, {
          serviceId: target.id,
          serviceName: data.name,
          action: 'update',
          changes,
        });
        return { ok: true as const, newVersion };
      });
    });
  },
);

/**
 * FR-006 (3)(4) (data side; eligibility is T030, the customer side T031): deactivates or
 * reactivates a service. Owner only; service.version. Only `active` changes: the assignments to
 * barbers are kept, so they apply again after reactivation. Logs a 'deactivate' or 'reactivate'
 * entry with the change of `active` (before, after). Requesting the current state is a no-op, no entry (VC-13).
 */
export const setServiceActive = defineWriteOp(
  {
    name: 'setServiceActive',
    action: 'setServiceActive',
    versionUnit: 'service.version',
    kind: 'setActive',
  },
  async (
    actor: Actor | null,
    input: SetServiceActiveInput,
    ctx: WriteContext = {},
  ): Promise<WriteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(setServiceActiveSchema, input);
    return runWriteTx(ctx, 'setServiceActive', async (tx) => {
      const target = await resolveAndAuthorize(
        tx,
        who,
        'setServiceActive',
        'service',
        data.serviceId,
      ); // 3, 4
      return withServiceLock(tx, target.id, async () => {
        // 5
        const current = await lockVersionRow(tx, 'service', target.id, 'version', expected); // 6
        const [row] = await tx.sql<{ name: string; active: boolean }[]>`
          SELECT name, active FROM service WHERE id = ${target.id}`;
        if (row!.active === data.active) return { ok: true as const, newVersion: current }; // 7
        // Test hook only (T021: setBarberServices ↔ setServiceActive in a fixed order).
        await testHooks.run('betweenCheckAndWrite', tx.call);
        await tx.sql`UPDATE service SET active = ${data.active} WHERE id = ${target.id}`; // 9
        const newVersion = await bumpVersion(tx, 'service', target.id, 'version', expected);
        await insertServiceAudit(tx, who, {
          serviceId: target.id,
          serviceName: row!.name,
          action: data.active ? 'reactivate' : 'deactivate',
          changes: activeChange(row!.active, data.active),
        });
        return { ok: true as const, newVersion };
      });
    });
  },
);

/**
 * FR-007 (3), FR-003 (2), D8: deletes a service; its assignments to barbers go with it (CASCADE
 * of barber_service). Owner only; service.version. Logs a 'delete' entry with the last stored
 * values; the older entries stay (service_audit has no foreign key).
 * - a row of another table referencing the service with RESTRICT (appointment from F3) makes the
 *   DELETE fail with 23503, mapped by runWriteTx with `operation: 'delete'` to "chỉ có thể ngừng
 *   hoạt động" (by table name, never by message text; C4).
 * Limit (R6-G4): the option applies to the whole transaction, so the DELETE must stay the only
 * statement here that can raise 23503 (the audit INSERT cannot: service_audit has no foreign key).
 */
export const deleteService = defineWriteOp(
  {
    name: 'deleteService',
    action: 'deleteService',
    versionUnit: 'service.version',
    kind: 'delete',
  },
  async (
    actor: Actor | null,
    input: DeleteServiceInput,
    ctx: WriteContext = {},
  ): Promise<DeleteResult> => {
    const who = requireActor(actor); // 1
    const expected = parseExpectedVersion(expectedVersionOf(input)); // 2
    const data = parseInput(deleteServiceSchema, input);
    return runWriteTx(
      ctx,
      'deleteService',
      async (tx) => {
        const target = await resolveAndAuthorize(
          tx,
          who,
          'deleteService',
          'service',
          data.serviceId,
        ); // 3, 4
        return withServiceLock(tx, target.id, async () => {
          // 5
          const current = await lockVersionRow(tx, 'service', target.id, 'version', expected); // 6
          const [row] = await tx.sql<ServiceRow[]>`
            SELECT id, name, description, duration_min, price_vnd, active, version
            FROM service WHERE id = ${target.id}`;
          const stored = toView(row!);
          // Test hook only (T021: setBarberServices ↔ deleteService in a fixed order).
          await testHooks.run('betweenCheckAndWrite', tx.call);
          // 9: the version condition is defence in depth (the row is locked since step 6).
          const deleted = await tx.sql`
            DELETE FROM service WHERE id = ${target.id} AND version = ${current}`;
          if (deleted.count !== 1) throw new AppError('VERSION_CONFLICT');
          await insertServiceAudit(tx, who, {
            serviceId: target.id,
            serviceName: stored.name,
            action: 'delete',
            changes: deletedServiceChanges(stored),
          });
          return { ok: true as const };
        });
      },
      { operation: 'delete' },
    );
  },
);

/** One entry of the service log as the log screen (T037) sees it. */
/** One change of a log entry as read back from service_audit. */
export type ServiceAuditEntryChange = {
  field: string;
  before: ServiceAuditValue;
  after: ServiceAuditValue;
};

export type ServiceAuditEntryView = {
  id: string;
  serviceId: string;
  /** Name of the service at the time of the entry. */
  serviceName: string;
  action: ServiceAuditAction;
  /**
   * Stable keys (column names); src/lib/service-audit.ts gives the labels. Read side: `field` is a
   * plain string, since stored history may hold a key the code no longer writes (the write side
   * keeps ServiceAuditField).
   */
  changes: ServiceAuditEntryChange[];
  actorUserId: string;
  actorName: string;
  occurredAt: Date;
};

type ServiceAuditRow = {
  id: string;
  service_id: string;
  service_name: string;
  action: ServiceAuditAction;
  changes: ServiceAuditEntryChange[];
  actor_user_id: string;
  actor_name: string;
  occurred_at: Date | string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * FR-003 (2)(3): the log of one service, newest first. Owner only (a manager → 403, no actor →
 * 401). The log outlives the service, so a deleted service with entries is still found; an id
 * that is neither a service nor in the log (or not a UUID) → 404, checked before the permission
 * like every target (QĐ-G2-2). Read only: the catalog has no function that changes the log
 * (FR-003 (4)).
 */
export async function listServiceAudit(
  actor: Actor | null,
  input: ListServiceAuditInput,
  ctx: ReadContext = {},
): Promise<ServiceAuditEntryView[]> {
  const who = requireActor(actor);
  const { serviceId } = parseInput(listServiceAuditSchema, input);
  if (!UUID_RE.test(serviceId)) throw new AppError('NOT_FOUND');
  const id = serviceId.toLowerCase();
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const [known] = await db.sql<{ found: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM service WHERE id = ${id})
          OR EXISTS (SELECT 1 FROM service_audit WHERE service_id = ${id}) AS found`;
    if (!known!.found) throw new AppError('NOT_FOUND');
    authorize(who, 'listServiceAudit', null);
    const rows = await db.sql<ServiceAuditRow[]>`
      SELECT id::text AS id, service_id, service_name, action, changes, actor_user_id,
        actor_name, occurred_at
      FROM service_audit WHERE service_id = ${id}
      ORDER BY id DESC`;
    return rows.map((row) => ({
      id: row.id,
      serviceId: row.service_id,
      serviceName: row.service_name,
      action: row.action,
      changes: row.changes,
      actorUserId: row.actor_user_id,
      actorName: row.actor_name,
      occurredAt: new Date(row.occurred_at),
    }));
  });
}

/**
 * R7-G3 (owner decision): at most LIST_SERVICES_LIMIT rows are read by listServices (constant in
 * schemas/service.ts, re-exported here). Beyond it the list is
 * cut, without an error: the rows kept are the first ones by (name_key, id), then sorted as usual.
 * R8-G3: when the list is really cut (the query reads one row more than the limit and gets it),
 * `catalog.list_services_truncated` is logged as a warning with the limit only (no name or other
 * value, C1). Exactly LIST_SERVICES_LIMIT services are not cut, so they log nothing.
 */
export { LIST_SERVICES_LIMIT };

/**
 * G-11: the chain-wide list of services, active or not, for the owner and every manager (to
 * assign services to barbers). Sorted by name in Vietnamese order (GA-10); never cached (NFR-004).
 * A manager without a location is refused (authorize). At most LIST_SERVICES_LIMIT rows (R7-G3).
 */
export async function listServices(
  actor: Actor | null,
  ctx: ReadContext = {},
): Promise<ServiceView[]> {
  const who = requireActor(actor);
  authorize(who, 'listServices', null);
  const db = ctx.db ?? getDbClient();
  return runRead(async () => {
    const rows = await db.sql<ServiceRow[]>`
      SELECT id, name, description, duration_min, price_vnd, active, version FROM service
      ORDER BY name_key, id
      LIMIT ${LIST_SERVICES_LIMIT + 1}`;
    if (rows.length > LIST_SERVICES_LIMIT) {
      log.warn('catalog.list_services_truncated', { limit: LIST_SERVICES_LIMIT });
    }
    return rows
      .slice(0, LIST_SERVICES_LIMIT)
      .map(toView)
      .sort((a, b) => compareVi(a.name, b.name));
  });
}
