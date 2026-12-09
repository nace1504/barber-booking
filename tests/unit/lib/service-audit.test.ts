// FR-003, D12: stable keys of service_audit.changes[].field and their display labels (T017, T037).
import { describe, expect, it } from 'vitest';
import { SERVICE_AUDIT_FIELD_LABELS, serviceAuditFieldLabel } from '../../../src/lib/service-audit';

describe('service audit field labels', () => {
  it('FR-003 keys are the service column names, labels as the log shows them', () => {
    expect(SERVICE_AUDIT_FIELD_LABELS).toEqual({
      name: 'Tên',
      description: 'Mô tả',
      duration_min: 'Thời lượng',
      price_vnd: 'Giá',
      active: 'Trạng thái',
    });
    expect(serviceAuditFieldLabel('price_vnd')).toBe('Giá');
    expect(serviceAuditFieldLabel('duration_min')).toBe('Thời lượng');
    expect(serviceAuditFieldLabel('active')).toBe('Trạng thái');
  });

  it('an unknown key is shown as is, inherited object keys are not labels', () => {
    expect(serviceAuditFieldLabel('is_active')).toBe('is_active');
    expect(serviceAuditFieldLabel('toString')).toBe('toString');
    expect(serviceAuditFieldLabel('__proto__')).toBe('__proto__');
  });
});
