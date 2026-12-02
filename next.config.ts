// Next.js configuration (ADR-0001, T014). Kept minimal; see src/instrumentation.ts for the
// startup check of dev/test-only flags (TH-1).
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;
