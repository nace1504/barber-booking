// Root layout (T014). NFR-001: the whole site is in Vietnamese.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Đặt lịch cắt tóc',
  description: 'Đặt lịch cắt tóc tại các cơ sở của chúng tôi.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
