// Next.js startup hook (T014, TH-1, TM-06, RP-11, NFR-008). Next calls register() once per server
// instance and runtime, before the server handles any request.
//
// - every runtime except edge (nodejs for `next start` and `next dev`; also when NEXT_RUNTIME is
//   unset, empty or unexpected, so the check fails closed, review R2-5):
//   checkRuntimeConfigOrExit() runs assertSafeRuntimeConfig(process.env); on failure it logs the
//   reason (flag names only, never a value) and exits the process with code 1. `next start`
//   keeps an existing NODE_ENV (it only defaults it to production), so the check also refuses
//   AUTH_DEV_STUB or TEST_HOOKS in any `next build` output whatever NODE_ENV is at run time
//   (R2-1, src/server/build-mode.ts). A
//   production build with either flag declared therefore never serves a request (smoke test
//   tests/smoke/th1-prod-start.mjs). It then runs readDbConfig() without connecting (R4-G3), so a
//   production build without DATABASE_URL also exits with code 1 at startup instead of failing on
//   the first request.
// - edge runtime: nothing. F1 has no edge routes or middleware, and the edge sandbox has neither
//   the full process environment nor process.exit. When self-hosted, edge code runs inside the
//   nodejs server process, which the nodejs branch has already checked. Next replaces
//   process.env.NEXT_RUNTIME with "edge" in the edge bundle, so the block below is dead code
//   there and the check module stays out of the edge bundle. The import sits inside the
//   `!== 'edge'` block as in the Next.js instrumentation docs (R3-G8).

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'edge') {
    const { checkRuntimeConfigOrExit } = await import('./server/startup-check');
    checkRuntimeConfigOrExit();
  }
}
