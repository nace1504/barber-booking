// Service audit log (FR-003, D12; plan "service_audit", luồng 7; TM-10). Entries are written in
// the same transaction as the change they describe, only with the fields that really changed.
// The actor comes from the signed-in `actor` (never from input, TM-10). The table is append-only
// (T007): this module only inserts.
import type { ServiceAuditField } from '../../lib/service-audit';
import type { Actor } from '../auth/actor';
import type { Tx } from '../db/tx';
import type { ServiceFields } from './schemas/service';

export type ServiceAuditAction = 'create' | 'update' | 'deactivate' | 'reactivate' | 'delete';

/**
 * Key stored in `changes[].field` for each field: the column name of the service table, never a
 * label (src/lib/service-audit.ts maps it to the label the log shows, price_vnd → "Giá"). Values
 * are stored raw (price in đồng, duration in minutes); formatting happens when the log is shown.
 */
export const SERVICE_AUDIT_FIELDS: Readonly<Record<keyof ServiceFields, ServiceAuditField>> = {
  name: 'name',
  description: 'description',
  durationMin: 'duration_min',
  priceVnd: 'price_vnd',
};

export type ServiceAuditValue = string | number | boolean | null;
export type ServiceAuditChange = {
  field: ServiceAuditField;
  before: ServiceAuditValue;
  after: ServiceAuditValue;
};

const FIELD_ORDER = ['name', 'description', 'durationMin', 'priceVnd'] as const;

/**
 * The fields of `after` that differ from `before` (null for a creation: every field that has a
 * value), in a fixed order. Compared exactly on the normalized values: "minh" → "Minh" is a change
 * (VC-13 (c)), a description "" equals NULL because both normalize to null (VC-13 (a)).
 */
export function serviceChanges(
  before: ServiceFields | null,
  after: ServiceFields,
): ServiceAuditChange[] {
  const changes: ServiceAuditChange[] = [];
  for (const key of FIELD_ORDER) {
    const old = before === null ? null : before[key];
    if (old !== after[key]) {
      changes.push({ field: SERVICE_AUDIT_FIELDS[key], before: old, after: after[key] });
    }
  }
  return changes;
}

/**
 * Entry of a deletion (FR-003 (2), T018): the last stored value of every field that has one
 * (before = value, after = null), the mirror of a creation, so the log keeps what was deleted.
 * Deactivation and reactivation log the one field that changes: `active`, before and after
 * (activeChange below, FR-003 "trường thay đổi, giá trị trước và sau").
 */
export function deletedServiceChanges(stored: ServiceFields): ServiceAuditChange[] {
  return serviceChanges(null, stored).map((change) => ({
    field: change.field,
    before: change.after,
    after: null,
  }));
}

/** Entry of a deactivation (true → false) or reactivation (false → true), FR-003, T018. */
export function activeChange(before: boolean, after: boolean): ServiceAuditChange[] {
  return [{ field: 'active', before, after }];
}

/** Appends one entry to service_audit inside the write transaction `tx`. */
export async function insertServiceAudit(
  tx: Tx,
  actor: Actor,
  entry: {
    serviceId: string;
    /** Name of the service at the time of the change (after it, for an update). */
    serviceName: string;
    action: ServiceAuditAction;
    changes: readonly ServiceAuditChange[];
  },
): Promise<void> {
  await tx.sql`
    INSERT INTO service_audit
      (service_id, service_name, action, changes, actor_user_id, actor_name)
    VALUES
      (${entry.serviceId}, ${entry.serviceName}, ${entry.action},
       ${JSON.stringify(entry.changes)}::jsonb, ${actor.userId}, ${actor.displayName})`;
}
