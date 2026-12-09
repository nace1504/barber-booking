// Next.js configuration (ADR-0001, T014). Kept minimal; see src/instrumentation.ts for the
// startup check of dev/test-only flags (TH-1).
//
// R2-G3 (T035a, TM-08): security headers on every path. The configuration is a function of the
// Next phase: only the development server (`next dev`) adds 'unsafe-eval' and ws: to the CSP for
// hot reload. It depends on the phase, never on NODE_ENV, because `next start` keeps an existing
// NODE_ENV (R2-1, src/server/build-mode.ts).
// Known residual (TM-08, TĐ-5): script-src keeps 'unsafe-inline'; a nonce is a condition before
// F3 (tasks.md, "Điều kiện trước khi mở đường gọi công khai (F3)").
// R3-G1: never set experimental.allowDevelopmentBuild (it makes `next build` define NODE_ENV as
// "development" and breaks the build-mode block of dev/test flags, T014); tests/unit/tooling.test.ts.
import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

/** Content-Security-Policy for a phase; the dev server adds only 'unsafe-eval' and ws:. */
function contentSecurityPolicy(phase: string): string {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export default function nextConfig(phase: string): NextConfig {
  return {
    reactStrictMode: true,
    poweredByHeader: false,
    async headers() {
      return [
        {
          source: '/:path*',
          headers: [
            { key: 'Content-Security-Policy', value: contentSecurityPolicy(phase) },
            { key: 'X-Frame-Options', value: 'DENY' },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          ],
        },
      ];
    },
  };
}
