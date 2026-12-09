// Application error codes, HTTP status and Vietnamese messages (plan F1 "Bảng mã lỗi", NFR-001).

export type ErrorCode =
  | 'VERSION_REQUIRED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'RULE_VIOLATION'
  | 'VALIDATION_ERROR'
  | 'BUSY'
  | 'INTERNAL_ERROR';

type ErrorSpec = { status: number; message: string };

/**
 * HTTP status and default message of each code. RULE_VIOLATION and VALIDATION_ERROR usually carry
 * a specific message (the default is the fallback). INTERNAL_ERROR is not in the plan table: it is
 * what unexpected failures become, so that no raw database error reaches the client.
 */
export const ERROR_TABLE: Readonly<Record<ErrorCode, ErrorSpec>> = {
  VERSION_REQUIRED: {
    status: 400,
    message: 'Thiếu thông tin phiên bản dữ liệu, vui lòng tải lại trang',
  },
  UNAUTHENTICATED: { status: 401, message: 'Vui lòng đăng nhập' },
  FORBIDDEN: { status: 403, message: 'Bạn không có quyền thực hiện thao tác này' },
  NOT_FOUND: { status: 404, message: 'Dữ liệu không còn tồn tại, vui lòng tải lại' },
  VERSION_CONFLICT: {
    status: 409,
    message: 'Dữ liệu đã bị người khác thay đổi, vui lòng tải lại',
  },
  RULE_VIOLATION: { status: 409, message: 'Thao tác vi phạm quy tắc nghiệp vụ' },
  VALIDATION_ERROR: { status: 422, message: 'Dữ liệu không hợp lệ' },
  BUSY: { status: 503, message: 'Hệ thống đang bận, vui lòng thử lại' },
  INTERNAL_ERROR: { status: 500, message: 'Đã có lỗi xảy ra, vui lòng thử lại sau' },
};

export type ErrorResult = { ok: false; code: ErrorCode; status: number; message: string };

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;

  /** `message` overrides the default message of the code (must be Vietnamese, user-facing). */
  constructor(code: ErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? ERROR_TABLE[code].message, options);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_TABLE[code].status;
  }

  /** Shape returned by Server Actions (plan: `{ ok: false, code, status, message }`). */
  toResult(): ErrorResult {
    return { ok: false, code: this.code, status: this.status, message: this.message };
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
