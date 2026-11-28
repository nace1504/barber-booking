// Smoke test TH-1 (T014, TM-06, RP-11, NFR-008): a real production build started with
// `next start` (always NODE_ENV=production) must refuse to run when a dev/test-only flag is
// declared: the process exits with a non-zero code, logs startup.unsafe_runtime_config naming the
// flag, and never answers an HTTP request.
//
// Why "never answers" and not "the port never opens": `next start` (Next.js 16) opens the port
// first and runs instrumentation register() right after (about 150 ms later on a dev machine);
// requests that arrive in between wait for register() and get their connection reset when the
// process exits. The probe below sends GET / every 20 ms and fails on any HTTP response.
// Control: the same probe against a plain HTTP server does see a response (not vacuous).
//
// Run with `npm run test:smoke` (CI step from T003; not part of check.sh, GT-5).
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const EXIT_TIMEOUT_MS = 60_000;
const PROBE_INTERVAL_MS = 20;

/** Parent environment without anything that would decide the outcome for us. */
function baseEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (['NODE_ENV', 'AUTH_DEV_STUB', 'TEST_HOOKS', 'NEXT_RUNTIME', 'PORT'].includes(key)) continue;
    if (key.startsWith('VITEST')) continue;
    env[key] = value;
  }
  env.NEXT_TELEMETRY_DISABLED = '1';
  return env;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** One GET /: 'response' (any HTTP status), 'refused' (port closed) or 'reset' / 'timeout'. */
function probe(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 2000 }, (res) => {
      res.resume();
      resolve('response');
    });
    req.once('timeout', () => {
      req.destroy();
      resolve('timeout');
    });
    req.once('error', (error) => resolve(error.code === 'ECONNREFUSED' ? 'refused' : 'reset'));
  });
}

/** Probes `port` until `isDone()` or the deadline; returns the probe results seen. */
async function probeUntil(port, isDone, deadline) {
  const seen = new Set();
  while (!isDone() && Date.now() < deadline) {
    const result = await probe(port);
    seen.add(result);
    if (result === 'response') break;
    await new Promise((resolve) => setTimeout(resolve, PROBE_INTERVAL_MS));
  }
  return seen;
}

/** Starts `next start` with `extraEnv` and probes it until it exits (or the timeout). */
async function startProduction(extraEnv) {
  const port = await freePort();
  const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: root,
    env: { ...baseEnv(), NODE_ENV: 'production', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  let exit;
  const exited = new Promise((resolve) =>
    child.once('exit', (code, signal) => resolve((exit = { code, signal }))),
  );
  const seen = await probeUntil(port, () => exit !== undefined, Date.now() + EXIT_TIMEOUT_MS);
  if (exit === undefined) child.kill();
  await exited;
  return { exit, seen, output };
}

const failures = [];
function check(name, ok, detail) {
  console.log(`${ok ? 'ok' : 'not ok'} - ${name}`);
  if (!ok) {
    failures.push(name);
    console.log(detail);
  }
}

// Control: the probe does detect a server that answers.
{
  const server = http.createServer((_req, res) => res.end('ok'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const seen = await probeUntil(server.address().port, () => false, Date.now() + 5000);
  server.close();
  check(
    'control: the probe sees an HTTP response from a server that answers',
    seen.has('response'),
    [...seen],
  );
}

console.log('# next build');
const build = spawnSync(process.execPath, [nextBin, 'build'], {
  cwd: root,
  env: baseEnv(),
  stdio: 'inherit',
});
if (build.status !== 0) {
  console.error(`next build failed with code ${build.status}`);
  process.exit(1);
}

const refused = [
  ['TEST_HOOKS declared but empty', 'TEST_HOOKS', { TEST_HOOKS: '' }],
  ['TEST_HOOKS=1', 'TEST_HOOKS', { TEST_HOOKS: '1' }],
  ['AUTH_DEV_STUB=1', 'AUTH_DEV_STUB', { AUTH_DEV_STUB: '1' }],
];
for (const [label, flag, extraEnv] of refused) {
  const run = await startProduction(extraEnv);
  const refusal = run.output
    .split('\n')
    .find((line) => line.includes('"event":"startup.unsafe_runtime_config"'));
  check(
    `TH-1 production process with ${label} exits with non-zero code and never answers a request`,
    run.exit !== undefined &&
      run.exit.signal === null &&
      run.exit.code !== 0 &&
      !run.seen.has('response') &&
      refusal !== undefined &&
      refusal.includes(flag),
    `  exit=${JSON.stringify(run.exit)} probes=${[...run.seen].join(',')}\n${run.output}`,
  );
  console.log(`  # exit=${JSON.stringify(run.exit)} probes seen: ${[...run.seen].join(', ')}`);
}

if (failures.length > 0) {
  console.error(`${failures.length} smoke check(s) failed`);
  process.exit(1);
}
console.log('all TH-1 smoke checks passed');
