// Smoke test TH-1 (T014, TM-06, RP-11, NFR-008; R2-1): a real production build started with
// `next start` must refuse to run when a dev/test-only flag is declared, whatever NODE_ENV is at
// run time: the process exits with a non-zero code, logs startup.unsafe_runtime_config naming the
// flag, and never answers an HTTP request. `next start` keeps an existing NODE_ENV (it only
// defaults it to production), so the cases include NODE_ENV=development × AUTH_DEV_STUB=1 and
// NODE_ENV=test × TEST_HOOKS=1; they are refused because the build replaces process.env.NODE_ENV
// with "production" (src/server/build-mode.ts).
//
// Why "never answers" and not "the port never opens": `next start` (Next.js 16) opens the port
// first and runs instrumentation register() right after (about 150 ms later on a dev machine);
// requests that arrive in between wait for register() and get their connection reset when the
// process exits. The probe below sends GET / every 20 ms and fails on any HTTP response.
// Controls: the same probe against a plain HTTP server does see a response, and `next start` of
// the same build without any flag answers (not vacuous).
//
// DATABASE_URL (R4-G3): register() also runs readDbConfig(), so a production build without
// DATABASE_URL exits at startup; one case checks exactly that. Every other case passes
// FAKE_DATABASE_URL: valid syntax, port 1 on 127.0.0.1, never connected to (no route of the build
// touches the database yet, and startup only reads the variable); not a secret.
//
// Isolation from local env files: Next loads `.env*` from its working directory. Only the
// `next start` runs are isolated: each serves a throw-away copy of the build (`.next` without its
// cache, package.json, next.config.ts, and a link to node_modules) in a temp directory that has no
// `.env*` file, so their outcome depends only on the environment set below. `next build` is NOT
// isolated (R5-G3): it runs with the repository as `cwd`, so Next still loads the repository's
// `.env*` files during the build (the R4-3 allowlist only filters this script's process
// environment). Its output is captured and printed (tail only) only when the build fails. This
// script never reads, changes or renames those files itself.
//
// Interruption (R3-G7): on SIGINT/SIGTERM (Ctrl+C) the script stops the running `next start` and
// removes the temp directory before exiting. `next start` (Next.js 16.4) serves in its own process
// and spawns no long-lived child (the only child_process use in start-server.js is a short
// `lsof`/`netstat` lookup after EADDRINUSE); stopChild() still ends the whole tree on Windows with
// the built-in `taskkill /T /F` in case a later Next version adds one. Limits: a signal that
// arrives during `next build` (spawnSync) or while the build is being copied is handled only when
// that synchronous step returns (Ctrl+C reaches `next build` directly through the console). Exit
// code (R4-2): Ctrl+C during `next build` makes the build fail, and the script exits with code 1
// ("next build failed") before the queued signal handler runs; no temp directory exists yet, so
// nothing is left behind and no error is swallowed. Only once the temp directory exists does an
// interruption exit with 130 (SIGINT) or 143 (SIGTERM). A hard
// kill of this script (SIGKILL, closing the terminal, Task Manager) runs no handler and may leave a
// `th1-smoke-*` directory with a node_modules junction in the temp folder: remove the junction
// first (`rmdir` of the node_modules link on Windows, `unlink` elsewhere; never a recursive delete
// through it), then the directory.
//
// Run with `npm run test:smoke` (CI step from T003; not part of check.sh, GT-5).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const EXIT_TIMEOUT_MS = 60_000;
const PROBE_INTERVAL_MS = 20;

const OUTPUT_TAIL_LINES = 20;

/**
 * Variables copied from this script's environment to `next build` / `next start` (R4-3). It is an
 * allowlist, not "everything minus a few": nothing else of the machine or CI environment (tokens,
 * DATABASE_*_URL, NODE_OPTIONS, CI variables, ...) reaches the children, so it can neither change
 * the outcome nor end up in their output and the CI log. Groups:
 * - finding executables and the shell: PATH (spelled `Path` on Windows), PATHEXT, ComSpec;
 * - Windows system folders that Node, the SWC binary and child processes expect: SystemRoot,
 *   SystemDrive, windir;
 * - home and temp folders (os.homedir(), os.tmpdir(), caches): HOME, TMPDIR (Linux/macOS), TEMP,
 *   TMP, USERPROFILE, APPDATA, LOCALAPPDATA (Windows).
 * Linux CI (ubuntu-latest) needs only PATH, HOME and, when set, TMPDIR: Node falls back to /tmp
 * and reads no other variable to start. Names are matched case-insensitively on Windows, where
 * environment names are case-insensitive. On top of these the children get only
 * NEXT_TELEMETRY_DISABLED=1 and the variables each case sets itself (see childEnv()).
 */
const ENV_ALLOWLIST = [
  'PATH',
  'PATHEXT',
  'ComSpec',
  'SystemRoot',
  'SystemDrive',
  'windir',
  'HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
];

/** The allowlisted part of this script's environment plus `extra` (R4-3). */
function childEnv(extra = {}) {
  const windows = process.platform === 'win32';
  const wanted = new Set(ENV_ALLOWLIST.map((name) => (windows ? name.toLowerCase() : name)));
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && wanted.has(windows ? key.toLowerCase() : key)) env[key] = value;
  }
  return { ...env, NEXT_TELEMETRY_DISABLED: '1', ...extra };
}

function refusalLine(output) {
  return output
    .split('\n')
    .find((line) => line.includes('"event":"startup.unsafe_runtime_config"'));
}

/** Startup refusal events kept by outputTail() even when they are not in the tail (R5-G4). */
const STARTUP_EVENTS = ['startup.unsafe_runtime_config', 'startup.invalid_db_config'];

/**
 * What a failed check prints of a child's output (R4-3): the last OUTPUT_TAIL_LINES lines plus the
 * first startup.unsafe_runtime_config and startup.invalid_db_config lines if there are any
 * (R5-G4), never the whole output.
 */
function outputTail(output) {
  const lines = output.split('\n');
  const tail = lines.slice(-OUTPUT_TAIL_LINES);
  const kept = STARTUP_EVENTS.map((event) =>
    lines.find((line) => line.includes(`"event":"${event}"`)),
  ).filter((line) => line !== undefined && !tail.includes(line));
  if (kept.length > 0) tail.unshift(...kept, '...');
  return tail.map((line) => `  | ${line}`).join('\n');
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

/**
 * Copies the build into a new temp directory without any `.env*` file; returns its path.
 * node_modules is a link (junction on Windows) to the repository's, never a copy.
 * If any step after the directory is created fails, the directory is removed and the error is
 * rethrown (R3-2).
 */
function isolatedAppDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th1-smoke-'));
  try {
    const buildDir = path.join(root, '.next');
    fs.cpSync(buildDir, path.join(dir, '.next'), {
      recursive: true,
      filter: (source) => path.relative(buildDir, source).split(path.sep)[0] !== 'cache',
    });
    for (const file of ['package.json', 'next.config.ts']) {
      fs.copyFileSync(path.join(root, file), path.join(dir, file));
    }
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
    const envFiles = fs.readdirSync(dir).filter((name) => name.startsWith('.env'));
    if (envFiles.length > 0) throw new Error(`isolated app dir has env files: ${envFiles}`);
    return dir;
  } catch (error) {
    try {
      removeAppDir(dir);
    } catch (cleanupError) {
      console.error(`could not remove ${dir}: ${cleanupError.message}`);
    }
    throw error;
  }
}

/**
 * Removes the temp directory; the node_modules link is unlinked first, never followed (R3-2).
 * A missing node_modules (setup failed before the link) is fine; a node_modules that exists but
 * is not a link stops the removal with an error, so nothing behind it can ever be deleted.
 */
function removeAppDir(dir) {
  const link = path.join(dir, 'node_modules');
  let stat;
  try {
    stat = fs.lstatSync(link);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (stat !== undefined) {
    if (!stat.isSymbolicLink()) {
      throw new Error(`refusing to remove ${dir}: node_modules exists and is not a link`);
    }
    fs.unlinkSync(link);
  }
  // maxRetries: Windows may report EBUSY/EPERM for a moment after the child process exits.
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** The `next start` process and temp directory in use, for the signal handler (R3-G7). */
const active = { child: undefined, appDir: undefined };

function isRunning(child) {
  return child.exitCode === null && child.signalCode === null;
}

/** Stops `child` and, on Windows, any process it started (`taskkill /T`, built into Windows). */
function stopChild(child) {
  if (!isRunning(child)) return;
  if (process.platform === 'win32') {
    // Accepted race (R4-G4): if the child exits right after isRunning() and Windows reuses its
    // PID before taskkill runs, taskkill would hit an unrelated process. PIDs are not reused that
    // fast in practice on a dev machine or CI runner, so this is not guarded against.
    const result = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
    });
    if (result.status === 0) return;
  }
  child.kill();
}

// `process.on` with a `stopping` flag, not `once` (R4-1): with `once`, a second Ctrl+C during the
// cleanup would hit Node's default handler and exit before the temp directory and its
// node_modules junction are removed. A repeated signal is only logged and ignored.
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (stopping) {
      console.error(`# ${signal}: cleanup already in progress, ignoring`);
      return;
    }
    stopping = true;
    console.error(`# ${signal}: stopping next start and removing the temp app dir`);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (active.appDir !== undefined) {
        try {
          removeAppDir(active.appDir);
        } catch (error) {
          console.error(`could not remove ${active.appDir}: ${error.message}`);
        }
      }
      process.exit(signal === 'SIGINT' ? 130 : 143);
    };
    const child = active.child;
    if (child === undefined || !isRunning(child)) return finish();
    child.once('exit', finish);
    stopChild(child);
    setTimeout(finish, 5000).unref();
  });
}

/**
 * Starts `next start` on `appDir` with NODE_ENV=`nodeEnv` and `extraEnv`, probes it until it
 * exits, answers or times out, then stops it if it is still running.
 */
async function startBuild(appDir, nodeEnv, extraEnv) {
  const port = await freePort();
  const args = [nextBin, 'start', appDir, '-p', String(port), '-H', '127.0.0.1'];
  const child = spawn(process.execPath, args, {
    cwd: appDir,
    env: childEnv({ NODE_ENV: nodeEnv, ...extraEnv }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  active.child = child;
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  let exit;
  const exited = new Promise((resolve) =>
    child.once('exit', (code, signal) => resolve((exit = { code, signal }))),
  );
  const seen = await probeUntil(port, () => exit !== undefined, Date.now() + EXIT_TIMEOUT_MS);
  if (exit === undefined) stopChild(child);
  await exited;
  active.child = undefined;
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
  env: childEnv(),
  // Captured, not inherited: on failure only the tail is printed (R4-3).
  stdio: ['ignore', 'pipe', 'pipe'],
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
if (build.status !== 0) {
  console.error(`next build failed with code ${build.status}`);
  console.error(outputTail(`${build.stdout ?? ''}${build.stderr ?? ''}`));
  process.exit(1);
}
console.log('  # next build done');

const FAKE_DATABASE_URL = 'postgres://app_runtime:not-a-secret@127.0.0.1:1/smoke';

const refused = [
  ['production', 'TEST_HOOKS declared but empty', 'TEST_HOOKS', { TEST_HOOKS: '' }],
  ['production', 'TEST_HOOKS=1', 'TEST_HOOKS', { TEST_HOOKS: '1' }],
  ['production', 'AUTH_DEV_STUB=1', 'AUTH_DEV_STUB', { AUTH_DEV_STUB: '1' }],
  // R2-1: NODE_ENV is in the allowlist at run time, but the code is a production build.
  ['development', 'AUTH_DEV_STUB=1', 'AUTH_DEV_STUB', { AUTH_DEV_STUB: '1' }],
  ['test', 'TEST_HOOKS=1', 'TEST_HOOKS', { TEST_HOOKS: '1' }],
];
const otherFlag = { AUTH_DEV_STUB: 'TEST_HOOKS', TEST_HOOKS: 'AUTH_DEV_STUB' };

const appDir = isolatedAppDir();
active.appDir = appDir;
try {
  // Control: the same isolated build without any flag starts and answers a request.
  const control = await startBuild(appDir, 'production', { DATABASE_URL: FAKE_DATABASE_URL });
  check(
    'control: next start of the isolated build without any flag answers a request',
    control.seen.has('response') && refusalLine(control.output) === undefined,
    `  exit=${JSON.stringify(control.exit)} probes=${[...control.seen].join(',')}\n` +
      outputTail(control.output),
  );
  console.log(`  # probes seen: ${[...control.seen].join(', ')}`);

  for (const [nodeEnv, label, flag, extraEnv] of refused) {
    const run = await startBuild(appDir, nodeEnv, { DATABASE_URL: FAKE_DATABASE_URL, ...extraEnv });
    const refusal = refusalLine(run.output);
    check(
      `TH-1 production build with NODE_ENV=${nodeEnv} and ${label} exits with non-zero code ` +
        'and never answers a request',
      run.exit !== undefined &&
        run.exit.signal === null &&
        run.exit.code !== 0 &&
        !run.seen.has('response') &&
        refusal !== undefined &&
        refusal.includes(flag) &&
        !refusal.includes(otherFlag[flag]),
      `  exit=${JSON.stringify(run.exit)} probes=${[...run.seen].join(',')}\n` +
        outputTail(run.output),
    );
    console.log(`  # exit=${JSON.stringify(run.exit)} probes seen: ${[...run.seen].join(', ')}`);
  }

  // R4-G3: no flag, no DATABASE_URL: refused at startup, before any request is answered.
  {
    const run = await startBuild(appDir, 'production', {});
    const dbLine = run.output
      .split('\n')
      .find((line) => line.includes('"event":"startup.invalid_db_config"'));
    check(
      'R4-G3 production build without DATABASE_URL exits with non-zero code and never answers ' +
        'a request',
      run.exit !== undefined &&
        run.exit.signal === null &&
        run.exit.code !== 0 &&
        !run.seen.has('response') &&
        dbLine !== undefined &&
        dbLine.includes('DATABASE_URL is not set'),
      `  exit=${JSON.stringify(run.exit)} probes=${[...run.seen].join(',')}\n` +
        outputTail(run.output),
    );
    console.log(`  # exit=${JSON.stringify(run.exit)} probes seen: ${[...run.seen].join(', ')}`);
  }
} finally {
  removeAppDir(appDir);
  active.appDir = undefined;
}

if (failures.length > 0) {
  console.error(`${failures.length} smoke check(s) failed`);
  process.exit(1);
}
console.log('all TH-1 smoke checks passed');
