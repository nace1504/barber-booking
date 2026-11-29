// R6-4 (owner decision 2026-11-29): the lock helpers of src/server/db/tx.ts run their statements
// through `sql.unsafe` with exported constants so that rp02-lock-required compares against the
// very strings that run. Pinned here: in src/, `unsafe` is called only in tx.ts and only with one
// of those constants as first argument (no concatenation, no template, no other file).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as tx from '../../../src/server/db/tx';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TX_FILE = 'src/server/db/tx.ts';
const ALLOWED_CONSTANTS = ['LOCATION_LOCK_SQL', 'SERVICE_LOCK_SQL', 'SERVICES_SHARED_LOCK_SQL'];

type SourceFile = { path: string; content: string };

function listSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSources(full);
    return /\.(ts|tsx|mts|mjs|js)$/.test(entry.name) ? [full] : [];
  });
}

function readSrc(): SourceFile[] {
  return listSources(path.join(root, 'src')).map((full) => ({
    path: path.relative(root, full).split(path.sep).join('/'),
    content: readFileSync(full, 'utf8'),
  }));
}

// `.unsafe(` or `.unsafe<...>(`, capturing the first argument when it is a bare identifier
// followed by a comma.
const UNSAFE_CALL = /\.unsafe\s*(?:<[^>]*>)?\s*\(\s*(?:([A-Za-z_$][\w$]*)\s*,)?/g;
const UNSAFE_WORD = /\bunsafe\b/g;

/** Every use of `unsafe` that is not `<allowed constant>` passed to `.unsafe(` in tx.ts. */
function violations(files: readonly SourceFile[]): string[] {
  const found: string[] = [];
  for (const file of files) {
    // Comments may mention sql.unsafe; only code counts.
    const code = file.content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const calls = [...code.matchAll(UNSAFE_CALL)];
    // A bare `unsafe` that is not a call (for example `const run = sql.unsafe`) is an
    // uncontrolled reference.
    const codeWords = code.match(UNSAFE_WORD)?.length ?? 0;
    if (calls.length > 0 && file.path !== TX_FILE) {
      found.push(`${file.path}: unsafe call outside ${TX_FILE}`);
    }
    for (const call of calls) {
      const arg = call[1];
      if (arg === undefined || !ALLOWED_CONSTANTS.includes(arg)) {
        found.push(`${file.path}: unsafe call with ${arg ?? 'a non-constant argument'}`);
      }
    }
    if (codeWords > calls.length) found.push(`${file.path}: unsafe referenced without a call`);
  }
  return found;
}

describe('R6-4 sql.unsafe only with the exported lock constants', () => {
  it('src/ calls unsafe only in tx.ts, only with LOCATION_LOCK_SQL / SERVICE_LOCK_SQL / SERVICES_SHARED_LOCK_SQL', () => {
    const files = readSrc();
    expect(violations(files)).toEqual([]);
    const txCalls = [...files.find((f) => f.path === TX_FILE)!.content.matchAll(UNSAFE_CALL)];
    expect(txCalls.map((c) => c[1]).sort()).toEqual([...ALLOWED_CONSTANTS].sort());
  });

  it('the constants are fixed single-parameter statements', () => {
    expect(tx.LOCATION_LOCK_SQL).toBe('SELECT id FROM location WHERE id = $1 FOR UPDATE');
    expect(tx.SERVICE_LOCK_SQL).toBe('SELECT id FROM service WHERE id = $1 FOR UPDATE');
    expect(tx.SERVICES_SHARED_LOCK_SQL).toBe(
      'SELECT id, active FROM service WHERE id = $1 FOR SHARE',
    );
  });

  it('control: other files, other arguments and bare references are reported', () => {
    expect(
      violations([
        {
          path: 'src/server/catalog/x.ts',
          content: 'await tx.sql.unsafe(LOCATION_LOCK_SQL, [id]);',
        },
        { path: TX_FILE, content: 'await tx.sql.unsafe(`SELECT ${x}`);' },
        { path: TX_FILE, content: "await tx.sql.unsafe('SELECT 1', []);" },
        { path: TX_FILE, content: 'await tx.sql.unsafe<Row[]>(OTHER_SQL, [id]);' },
        { path: TX_FILE, content: 'const run = tx.sql.unsafe;' },
      ]),
    ).toEqual([
      'src/server/catalog/x.ts: unsafe call outside src/server/db/tx.ts',
      'src/server/db/tx.ts: unsafe call with a non-constant argument',
      'src/server/db/tx.ts: unsafe call with a non-constant argument',
      'src/server/db/tx.ts: unsafe call with OTHER_SQL',
      'src/server/db/tx.ts: unsafe referenced without a call',
    ]);
    expect(
      violations([
        {
          path: TX_FILE,
          content: '// see sql.unsafe (constant)\nx.unsafe(SERVICE_LOCK_SQL, [i]);',
        },
      ]),
    ).toEqual([]);
  });
});
