// Next.js startup hook (T014, TH-1, TM-06, RP-11, NFR-008). Next calls register() once per server
// instance and runtime, before the server handles any request.
//
// - nodejs runtime (`next start`, `next dev`): checkRuntimeConfigOrExit() runs
//   assertSafeRuntimeConfig(process.env); on failure it logs the reason (flag names only, never a
//   value) and exits the process with code 1, so a production process with AUTH_DEV_STUB or
//   TEST_HOOKS declared never serves a request (smoke test tests/smoke/th1-prod-start.mjs).
// - edge runtime: nothing. F1 has no edge routes or middleware, and the edge sandbox has neither
//   the full process environment nor process.exit. When self-hosted, edge code runs inside the
//   nodejs server process, which the nodejs branch has already checked. The check module is
//   imported only in the nodejs branch so that Next leaves it out of the edge bundle.

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { checkRuntimeConfigOrExit } = await import('./server/startup-check');
  checkRuntimeConfigOrExit();
}
