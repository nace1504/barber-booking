// Stable keys of service_audit.changes[].field (FR-003, D12; owner decision after review 7): the
// column names of the service table (migration 0001; `active` for deactivate / reactivate), never a display label, so that renaming a
// label never changes stored history. The log screen (T037) shows them through the labels below.
// Shared by the server (writing) and the admin UI (display): no server-only import here.

/** Display label of each stored key. */
export const SERVICE_AUDIT_FIELD_LABELS = {
  name: 'Tên',
  description: 'Mô tả',
  duration_min: 'Thời lượng',
  price_vnd: 'Giá',
  active: 'Trạng thái',
} as const;

export type ServiceAuditField = keyof typeof SERVICE_AUDIT_FIELD_LABELS;

/** Label of a stored key; an unknown key (never written today) is shown as is. */
export function serviceAuditFieldLabel(field: string): string {
  return Object.hasOwn(SERVICE_AUDIT_FIELD_LABELS, field)
    ? SERVICE_AUDIT_FIELD_LABELS[field as ServiceAuditField]
    : field;
}
