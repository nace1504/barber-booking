// R6-4, R7-1: `sql.unsafe` is checked by ESLint on the syntax tree (eslint.config.mjs,
// no-restricted-syntax): refused in src/ and scripts/ except in src/server/db/tx.ts with one of
// the lock statement constants as first argument, and in scripts/migrate.mjs with the text of a
// migration file. This file checks that the rule reports what it must (samples linted through the
// ESLint API, comments never count), and the two things the rule cannot see: each lock constant
// is declared exactly once in tx.ts (no shadowing local), with the statement rp02 compares against.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as tx from '../../../src/server/db/tx';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TX_FILE = 'src/server/db/tx.ts';
const LOCK_CONSTANTS = ['LOCATION_LOCK_SQL', 'SERVICE_LOCK_SQL', 'SERVICES_SHARED_LOCK_SQL'];
const UNSAFE_MESSAGE_START = 'sql.unsafe is allowed only in';

const eslint = new ESLint({ cwd: root });

/** Messages of the `unsafe` rule for `code` linted as `file` (fatal parse errors fail the test). */
async function unsafeReports(file: string, code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
  const fatal = result!.messages.filter((m) => m.fatal);
  if (fatal.length > 0) throw new Error(`${file}: ${fatal[0]!.message}`);
  // A file no config block matches is skipped with a warning: that would make a 0 meaningless.
  expect(result!.messages.filter((m) => m.ruleId === null).map((m) => m.message)).toEqual([]);
  return result!.messages.filter(
    (m) => m.ruleId === 'no-restricted-syntax' && m.message.startsWith(UNSAFE_MESSAGE_START),
  ).length;
}

const OTHER_FILE = 'src/server/catalog/__unsafe_probe__';

describe('R7-1 ESLint refuses sql.unsafe outside the allowed calls', { timeout: 60_000 }, () => {
  it('outside tx.ts: .unsafe, ["unsafe"], [`unsafe`], destructuring, Reflect.get → reported', async () => {
    for (const code of [
      'await sql.unsafe(text);',
      'await tx.sql.unsafe(LOCATION_LOCK_SQL, [id]);',
      'await sql?.unsafe(text);',
      "await sql['unsafe'](text);",
      'await sql[`unsafe`](text);',
      'const { unsafe } = sql;',
      "const { 'unsafe': run } = sql;",
      "const run = Reflect.get(sql, 'unsafe');",
      'const run = sql.unsafe;',
    ]) {
      expect(await unsafeReports(`${OTHER_FILE}.ts`, code), code).toBe(1);
    }
  });

  it('every extension of src/ and scripts/ is covered: .ts .tsx .mts .cts .js .mjs .cjs', async () => {
    for (const ext of ['ts', 'tsx', 'mts', 'cts', 'js', 'mjs', 'cjs']) {
      expect(await unsafeReports(`${OTHER_FILE}.${ext}`, 'sql.unsafe(text);'), ext).toBe(1);
      expect(await unsafeReports(`scripts/__unsafe_probe__.${ext}`, 'sql.unsafe(text);'), ext).toBe(
        1,
      );
    }
  });

  it('comments and other names do not count', async () => {
    expect(
      await unsafeReports(
        `${OTHER_FILE}.ts`,
        [
          '// see sql.unsafe(text) in tx.ts',
          '/* tx.sql.unsafe(OTHER) */',
          "const url = 'postgres://h/db'; // sql.unsafe",
          "const event = 'startup.unsafe_runtime_config';",
          'const unsafe = 1;',
          'export { url, event, unsafe };',
        ].join('\n'),
      ),
    ).toBe(0);
  });

  it('tx.ts: only a call whose first argument is a lock constant is allowed', async () => {
    for (const code of [
      'await tx.sql.unsafe(LOCATION_LOCK_SQL, [id]);',
      'await tx.sql.unsafe(SERVICE_LOCK_SQL, [id]);',
      'await tx.sql.unsafe<{ id: string }[]>(SERVICES_SHARED_LOCK_SQL, [id]);',
    ]) {
      expect(await unsafeReports(TX_FILE, code), code).toBe(0);
    }
    for (const code of [
      'await tx.sql.unsafe(OTHER_SQL, [id]);',
      "await tx.sql.unsafe('SELECT 1', []);",
      'await tx.sql.unsafe(`SELECT ${x}`);',
      'await tx.sql.unsafe(LOCATION_LOCK_SQL + x, [id]);',
      'await tx.sql.unsafe(text, LOCATION_LOCK_SQL);',
      'await tx.sql.unsafe();',
      "await tx.sql['unsafe'](LOCATION_LOCK_SQL, [id]);",
      'const run = tx.sql.unsafe;',
    ]) {
      expect(await unsafeReports(TX_FILE, code), code).toBe(1);
    }
  });

  it('scripts/migrate.mjs: only unsafe(readFileSync(...)) is allowed; other scripts get no exception', async () => {
    const migrationRun = "await tx.unsafe(readFileSync(next.upPath, 'utf8'));";
    expect(await unsafeReports('scripts/migrate.mjs', migrationRun)).toBe(0);
    for (const code of ['await tx.unsafe(text);', 'await tx.unsafe(`DROP ${x}`);']) {
      expect(await unsafeReports('scripts/migrate.mjs', code), code).toBe(1);
    }
    expect(await unsafeReports('scripts/__unsafe_probe__.mjs', migrationRun)).toBe(1);
    expect(await unsafeReports(`${OTHER_FILE}.ts`, migrationRun)).toBe(1);
  });

  it('tests/ are out of scope (they build databases and roles with raw SQL)', async () => {
    expect(await unsafeReports('tests/__unsafe_probe__.ts', 'await s.unsafe(text);')).toBe(0);
  });
});

/** Names declared anywhere in a source file (variables, parameters, bindings, imports, ...). */
function declaredNames(source: string): { name: string; topLevelExportConst: boolean }[] {
  const file = ts.createSourceFile(TX_FILE, source, ts.ScriptTarget.Latest, true);
  const found: { name: string; topLevelExportConst: boolean }[] = [];
  const visit = (node: ts.Node) => {
    const parent = node.parent;
    if (
      ts.isIdentifier(node) &&
      parent !== undefined &&
      (ts.isVariableDeclaration(parent) ||
        ts.isParameter(parent) ||
        ts.isBindingElement(parent) ||
        ts.isFunctionDeclaration(parent) ||
        ts.isFunctionExpression(parent) ||
        ts.isClassDeclaration(parent) ||
        ts.isClassExpression(parent) ||
        ts.isImportSpecifier(parent) ||
        ts.isImportClause(parent) ||
        ts.isNamespaceImport(parent) ||
        ts.isImportEqualsDeclaration(parent) ||
        ts.isEnumDeclaration(parent)) &&
      parent.name === node
    ) {
      const statement = parent.parent?.parent;
      found.push({
        name: node.text,
        topLevelExportConst:
          ts.isVariableDeclaration(parent) &&
          statement !== undefined &&
          ts.isVariableStatement(statement) &&
          statement.parent === file &&
          (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
          (statement.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('R6-4 lock statement constants of tx.ts', () => {
  it('each constant is declared exactly once in tx.ts, as a top-level export const', () => {
    const declared = declaredNames(readFileSync(path.join(root, TX_FILE), 'utf8'));
    for (const name of LOCK_CONSTANTS) {
      expect(
        declared.filter((d) => d.name === name),
        name,
      ).toEqual([{ name, topLevelExportConst: true }]);
    }
  });

  it('control: a shadowing local, parameter or binding is found', () => {
    const declared = declaredNames(
      [
        "export const LOCATION_LOCK_SQL = 'x';",
        "function f(SERVICE_LOCK_SQL: string) { const LOCATION_LOCK_SQL = 'y'; }",
        'const { SERVICES_SHARED_LOCK_SQL } = o;',
      ].join('\n'),
    );
    expect(declared.filter((d) => LOCK_CONSTANTS.includes(d.name))).toEqual([
      { name: 'LOCATION_LOCK_SQL', topLevelExportConst: true },
      { name: 'SERVICE_LOCK_SQL', topLevelExportConst: false },
      { name: 'LOCATION_LOCK_SQL', topLevelExportConst: false },
      { name: 'SERVICES_SHARED_LOCK_SQL', topLevelExportConst: false },
    ]);
  });

  it('the constants are the fixed single-parameter statements rp02 compares against', () => {
    expect(tx.LOCATION_LOCK_SQL).toBe('SELECT id FROM location WHERE id = $1 FOR UPDATE');
    expect(tx.SERVICE_LOCK_SQL).toBe('SELECT id FROM service WHERE id = $1 FOR UPDATE');
    expect(tx.SERVICES_SHARED_LOCK_SQL).toBe(
      'SELECT id, active FROM service WHERE id = $1 FOR SHARE',
    );
  });
});
