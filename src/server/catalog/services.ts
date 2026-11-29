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
import { log } from '../log';
import { insertServiceAudit, serviceChanges } from './audit';
import { defineWriteOp } from './define-op';
import { runRead } from './read';
import { expectedVersionOf, parseInput } from './schemas/parse';
import {
  createServiceSchema,
  updateServiceSchema,
  type CreateServiceInput,
  type ServiceFields,
  type UpdateServiceInput,
} from './schemas/service';
import type { CreateResult, ReadContext, WriteResult } from './types';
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
 * R7-G3 (owner decision): at most this many rows are read by listServices. Beyond it the list is
 * cut, without an error: the rows kept are the first ones by (name_key, id), then sorted as usual.
 * R8-G3: when the list is really cut (the query reads one row more than the limit and gets it),
 * `catalog.list_services_truncated` is logged as a warning with the limit only (no name or other
 * value, C1). Exactly LIST_SERVICES_LIMIT services are not cut, so they log nothing.
 */
export const LIST_SERVICES_LIMIT = 500;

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
