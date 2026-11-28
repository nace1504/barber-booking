// T009: error table (plan F1 "Bảng mã lỗi") and the non-database branches of mapDbError.
import { describe, expect, it } from 'vitest';
import { mapDbError } from '../../src/server/db/errors';
import { AppError, ERROR_TABLE, type ErrorCode } from '../../src/server/errors';

describe('error table', () => {
  it('error table: each code has the HTTP status and Vietnamese message from plan', () => {
    // One row per line of the plan table; RULE_VIOLATION / VALIDATION_ERROR messages are specific
    // per case, so only their status is fixed by the plan.
    const plan: Record<Exclude<ErrorCode, 'INTERNAL_ERROR'>, [number, string | null]> = {
      VERSION_REQUIRED: [400, 'Thiếu thông tin phiên bản dữ liệu, vui lòng tải lại trang'],
      UNAUTHENTICATED: [401, 'Vui lòng đăng nhập'],
      FORBIDDEN: [403, 'Bạn không có quyền thực hiện thao tác này'],
      NOT_FOUND: [404, 'Dữ liệu không còn tồn tại, vui lòng tải lại'],
      VERSION_CONFLICT: [409, 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại'],
      RULE_VIOLATION: [409, null],
      VALIDATION_ERROR: [422, null],
      BUSY: [503, 'Hệ thống đang bận, vui lòng thử lại'],
    };
    for (const [code, [status, message]] of Object.entries(plan)) {
      const error = new AppError(code as ErrorCode);
      expect(error.status, code).toBe(status);
      if (message !== null) expect(error.message, code).toBe(message);
      expect(error.toResult()).toEqual({ ok: false, code, status, message: error.message });
    }
    // INTERNAL_ERROR is the only code outside the plan table (unexpected failures).
    expect(Object.keys(ERROR_TABLE).sort()).toEqual(
      [...Object.keys(plan), 'INTERNAL_ERROR'].sort(),
    );
    expect(ERROR_TABLE.INTERNAL_ERROR.status).toBe(500);
  });

  it('a specific message overrides the default and the status stays the one of the code', () => {
    const error = new AppError('RULE_VIOLATION', 'Tên cơ sở đã tồn tại');
    expect(error.toResult()).toEqual({
      ok: false,
      code: 'RULE_VIOLATION',
      status: 409,
      message: 'Tên cơ sở đã tồn tại',
    });
  });

  it('ADR-0002 Q3 mapDbError keeps AppError, hides non-database errors behind INTERNAL_ERROR', () => {
    const app = new AppError('FORBIDDEN');
    expect(mapDbError(app)).toBe(app);
    const raw = new Error('connection string postgres://secret');
    const mapped = mapDbError(raw);
    expect(mapped.code).toBe('INTERNAL_ERROR');
    expect(mapped.message).not.toContain('secret');
    expect(mapped.cause).toBe(raw);
  });

  it('ADR-0002 Q3 mapDbError unwraps a Postgres error inside a cause chain (Drizzle wrapper)', () => {
    const pg = Object.assign(new Error('duplicate key'), {
      name: 'PostgresError',
      code: '23505',
      constraint_name: 'service_name_key_unique',
    });
    const wrapped = new Error('Failed query', { cause: pg });
    expect(mapDbError(wrapped).toResult()).toEqual({
      ok: false,
      code: 'RULE_VIOLATION',
      status: 409,
      message: 'Tên dịch vụ đã tồn tại',
    });
  });

  it('ADR-0002 Q2 55P03, 40P01, 40001 that reach mapDbError become BUSY', () => {
    for (const code of ['55P03', '40P01', '40001']) {
      const pg = Object.assign(new Error(code), { name: 'PostgresError', code });
      expect(mapDbError(pg).code, code).toBe('BUSY');
    }
  });

  it('57014 (statement_timeout) that reaches mapDbError becomes BUSY, not INTERNAL_ERROR', () => {
    const pg = Object.assign(new Error('canceling statement due to statement timeout'), {
      name: 'PostgresError',
      code: '57014',
    });
    const mapped = mapDbError(pg);
    expect(mapped.code).toBe('BUSY');
    expect(mapped.cause).toBe(pg);
  });
});
