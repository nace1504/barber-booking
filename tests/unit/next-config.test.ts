// T035a: security headers of next.config.ts (R2-G3, TM-08). The configuration is a function of
// the Next phase; only the development server relaxes the CSP for hot reload.
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_EXPORT,
  PHASE_PRODUCTION_BUILD,
  PHASE_PRODUCTION_SERVER,
  PHASE_TEST,
} from 'next/constants';
import { describe, expect, it, vi } from 'vitest';
import nextConfig from '../../next.config';

const BASE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

async function headersOf(phase: string) {
  const config = nextConfig(phase);
  expect(config.headers, phase).toBeTypeOf('function');
  const rules = await config.headers!();
  expect(
    rules.map((r) => r.source),
    phase,
  ).toEqual(['/:path*']);
  return Object.fromEntries(rules[0]!.headers.map((h) => [h.key, h.value]));
}

describe('next.config.ts headers', () => {
  it('R2-G3 headers() sets anti-framing, nosniff, referrer policy and CSP for every path', async () => {
    for (const phase of [
      PHASE_PRODUCTION_BUILD,
      PHASE_PRODUCTION_SERVER,
      PHASE_EXPORT,
      PHASE_TEST,
    ]) {
      const headers = await headersOf(phase);
      expect(headers, phase).toEqual({
        'Content-Security-Policy': BASE_CSP,
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      });
      expect(headers['Content-Security-Policy'], phase).not.toContain('unsafe-eval');
      expect(headers['Content-Security-Policy'], phase).not.toContain('ws:');
    }
  });

  it('R2-G3 dev phase adds only unsafe-eval and ws:', async () => {
    const dev = await headersOf(PHASE_DEVELOPMENT_SERVER);
    const prod = await headersOf(PHASE_PRODUCTION_SERVER);
    expect(dev['Content-Security-Policy']).toBe(
      BASE_CSP.replace(
        "script-src 'self' 'unsafe-inline'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      ).replace("connect-src 'self'", "connect-src 'self' ws:"),
    );
    // Every other header is the same as in production.
    expect({ ...dev, 'Content-Security-Policy': '' }).toEqual({
      ...prod,
      'Content-Security-Policy': '',
    });
  });

  it('R2-G3 the CSP depends on the phase only, not on NODE_ENV (R2-1)', async () => {
    try {
      for (const nodeEnv of ['development', 'production', 'test']) {
        vi.stubEnv('NODE_ENV', nodeEnv);
        const prod = await headersOf(PHASE_PRODUCTION_SERVER);
        expect(prod['Content-Security-Policy'], nodeEnv).toBe(BASE_CSP);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
