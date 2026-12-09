// Build mode of the running code (R2-1, T014, TH-1, TM-06, NFR-008).
//
// `next start` does NOT force NODE_ENV=production: it keeps a NODE_ENV that is already set and
// only defaults it (node_modules/next/dist/bin/next: `NODE_ENV = NODE_ENV || defaultEnv`), so a
// production build can run with NODE_ENV=development or test. The NODE_ENV allowlist alone
// therefore cannot keep dev/test flags out of a production build.
//
// `next build`, however, replaces the literal expression `process.env.NODE_ENV` in every bundled
// module with the constant "production" (node_modules/next/dist/build/define-env.js), whatever
// NODE_ENV is when the output is later started. isProductionBuild() is thus a constant fixed at
// build time: true in any `next build` output.
//
// Limits:
// - Outside a Next production bundle (Vitest, `next dev`, plain node) nothing is replaced and the
//   function reads NODE_ENV at run time; there the NODE_ENV allowlist alone decides, as before.
// - `experimental.allowDevelopmentBuild` in next.config makes `next build` define "development";
//   never enable it.
// - Keep the expression literal: `process.env['NODE_ENV']`, destructuring, or reading from an
//   `env` parameter is not replaced by the build (tests/unit/build-mode.test.ts pins the text).

/** True in a `next build` output (constant replaced at build time); see the limits above. */
export function isProductionBuild(): boolean {
  return process.env.NODE_ENV === 'production';
}
