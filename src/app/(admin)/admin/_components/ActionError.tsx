'use client';
// Error of an admin Server Action (T035a; plan F1 "Bảng mã lỗi", QĐ-G2-1, NFR-001): the message
// as text (React escapes it, TM-08), with "Tải lại" for VERSION_CONFLICT and NOT_FOUND (the page
// shows stale data) and "Thử lại" for BUSY.
import type { ErrorResult } from '@/server/errors';

const RELOAD_LABEL = 'Tải lại';
const RETRY_LABEL = 'Thử lại';

type Props = {
  error: ErrorResult;
  /** Called by "Thử lại" (BUSY), e.g. to submit the form again; default: reload the page. */
  onRetry?: () => void;
};

function reloadPage(): void {
  window.location.reload();
}

export function ActionError({ error, onRetry }: Props) {
  const reload = error.code === 'VERSION_CONFLICT' || error.code === 'NOT_FOUND';
  const retry = error.code === 'BUSY';
  return (
    <div role="alert" data-code={error.code}>
      <p>{error.message}</p>
      {reload ? (
        <button type="button" onClick={reloadPage}>
          {RELOAD_LABEL}
        </button>
      ) : null}
      {retry ? (
        <button type="button" onClick={onRetry ?? reloadPage}>
          {RETRY_LABEL}
        </button>
      ) : null}
    </div>
  );
}
