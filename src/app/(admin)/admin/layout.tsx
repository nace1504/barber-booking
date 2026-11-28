// Admin area layout placeholder (T014; screens from T035). NFR-004: admin pages are always
// rendered per request, never cached, so catalog edits show on the next read.
import type { ReactNode } from 'react';

export const dynamic = 'force-dynamic';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className="admin">{children}</div>;
}
