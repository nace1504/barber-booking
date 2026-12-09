// R6-4, R7-1: `sql.unsafe` is checked by ESLint on the syntax tree (eslint.config.mjs,
// no-restricted-syntax): refused in the whole repo but tests/ and the named root config files
// (R8-G1, R9-1), except in src/server/db/tx.ts with one of the lock statement constants as first
// argument, and in scripts/migrate.mjs with the text of a migration file. This file checks that the rule
// reports what it must (samples linted through the ESLint API, comments never count), and the
// two things the rule cannot see: each lock constant is declared exactly once in tx.ts (no
// shadowing local), with the statement rp02 compares against.
// R8-1: `sql.file` (raw SQL read from a file) is refused by the same rule, with no exception.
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
const FILE_MESSAGE_START = 'A property or key named "file" is forbidden outside tests/';

const eslint = new ESLint({ cwd: root });

/** Messages of the `unsafe` or `file` rule for `code` linted as `file` (parse errors fail). */
async function rawSqlReports(
  file: string,
  code: string,
  start: string[] = [UNSAFE_MESSAGE_START, FILE_MESSAGE_START],
): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
  const fatal = result!.messages.filter((m) => m.fatal);
  if (fatal.length > 0) throw new Error(`${file}: ${fatal[0]!.message}`);
  // A file no config block matches is skipped with a warning: that would make a 0 meaningless.
  expect(result!.messages.filter((m) => m.ruleId === null).map((m) => m.message)).toEqual([]);
  return result!.messages.filter(
    (m) => m.ruleId === 'no-restricted-syntax' && start.some((p) => m.message.startsWith(p)),
  ).length;
}

const unsafeReports = (file: string, code: string) =>
  rawSqlReports(file, code, [UNSAFE_MESSAGE_START]);
const fileReports = (file: string, code: string) => rawSqlReports(file, code, [FILE_MESSAGE_START]);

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

  it('R8-G1 every extension, in src/, scripts/ and anywhere else in the repo, is covered', async () => {
    for (const ext of ['ts', 'tsx', 'mts', 'cts', 'js', 'mjs', 'cjs', 'jsx']) {
      for (const file of [
        `${OTHER_FILE}.${ext}`,
        `src/app/(public)/__unsafe_probe__.${ext}`,
        `scripts/__unsafe_probe__.${ext}`,
        `__unsafe_probe__.${ext}`,
        `migrations/__unsafe_probe__.${ext}`,
        `src/__unsafe_probe__.config.${ext}`,
        // R9-1: only the named root config files are out of scope, not every `*.config.*`.
        `__unsafe_probe__.config.${ext}`,
      ]) {
        expect(await rawSqlReports(file, 'sql.unsafe(a); sql.file(b);'), file).toBe(2);
      }
    }
  });

  it('R8-G1 TM-08 dangerouslySetInnerHTML is reported in .jsx too', async () => {
    const [result] = await eslint.lintText(
      'export const A = () => <div dangerouslySetInnerHTML={{ __html: x }} />;',
      { filePath: path.join(root, 'src/app/(public)/__probe__.jsx') },
    );
    expect(result!.messages.map((m) => m.message)).toContain(
      'dangerouslySetInnerHTML is forbidden (TM-08). Render text through React instead.',
    );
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

  it('R8-G2 scripts/migrate.mjs: only unsafe(readFileSync(X.upPath | X.downPath, "utf8")); other files get no exception', async () => {
    const migrationRun = "await tx.unsafe(readFileSync(next.upPath, 'utf8'));";
    for (const code of [migrationRun, "await tx.unsafe(readFileSync(m.downPath, 'utf8'));"]) {
      expect(await unsafeReports('scripts/migrate.mjs', code), code).toBe(0);
    }
    for (const code of [
      'await tx.unsafe(text);',
      'await tx.unsafe(`DROP ${x}`);',
      "await tx.unsafe(readFileSync(path, 'utf8'));",
      "await tx.unsafe(readFileSync(process.argv[2], 'utf8'));",
      "await tx.unsafe(readFileSync(next.sqlPath, 'utf8'));",
      "await tx.unsafe(readFileSync(next['upPath'], 'utf8'));",
      'await tx.unsafe(readFileSync(next.upPath));',
      "await tx.unsafe(readFileSync(next.upPath, 'latin1'));",
      "await tx.unsafe(readFileSync(next.upPath, 'utf8'), [x]);",
      "await tx.unsafe(fs.readFileSync(next.upPath, 'utf8'));",
      "await tx.unsafe(readFileSync({ upPath: p }.upPath, 'utf8'));",
      "await tx.unsafe(readFileSync(pick().upPath, 'utf8'));",
    ]) {
      expect(await unsafeReports('scripts/migrate.mjs', code), code).toBe(1);
    }
    expect(await unsafeReports('scripts/__unsafe_probe__.mjs', migrationRun)).toBe(1);
    expect(await unsafeReports(`${OTHER_FILE}.ts`, migrationRun)).toBe(1);
  });

  it('R8-G2 import or re-export of unsafe (any module) and of file (postgres) → reported', async () => {
    for (const code of [
      "import { unsafe } from 'postgres';",
      "import { unsafe as run } from './db';",
      "export { unsafe } from 'postgres';",
    ]) {
      expect(await unsafeReports(`${OTHER_FILE}.ts`, code), code).toBe(1);
    }
    for (const code of [
      "import { file } from 'postgres';",
      "import { file as run } from 'postgres';",
      "import { 'file' as run } from 'postgres';",
      "import { file } from 'postgres/cjs';",
      "export { file } from 'postgres';",
      "export { 'file' as run } from 'postgres';",
    ]) {
      expect(await fileReports(`${OTHER_FILE}.ts`, code), code).toBe(1);
    }
    for (const code of [
      "import { file } from './upload';",
      "import { file } from 'postgres-like';",
      "import postgres, { type Sql } from 'postgres';",
    ]) {
      expect(await rawSqlReports(`${OTHER_FILE}.ts`, code), code).toBe(0);
    }
  });

  it('R9-G4 src/ cannot import from tests/ (import, import type, re-export); other paths can', async () => {
    const importReports = async (code: string) => {
      const [result] = await eslint.lintText(code, {
        filePath: path.join(root, `${OTHER_FILE}.ts`),
      });
      return result!.messages.filter((m) => m.ruleId === 'no-restricted-imports').length;
    };
    for (const code of [
      "import { TEST_OWNER } from '../../../tests/integration/write-ops/cases';",
      "import type { Case } from '../../tests/x';",
      "export { x } from '../../tests/x';",
    ]) {
      expect(await importReports(code), code).toBe(1);
    }
    for (const code of [
      "import { log } from '../log';",
      "import { a } from './latest/contests';",
      "import { b } from '@scope/tests-utils';",
    ]) {
      expect(await importReports(code), code).toBe(0);
    }
  });

  it('R8-G1 tests/ and the root config files are out of scope', async () => {
    for (const file of ['tests/__unsafe_probe__.ts', 'tests/unit/__unsafe_probe__.jsx']) {
      expect(await rawSqlReports(file, 'await s.unsafe(a); await s.file(b);'), file).toBe(0);
    }
    for (const file of ['vitest.config.ts', 'next.config.ts', 'eslint.config.mjs']) {
      expect(await rawSqlReports(file, 'await s.unsafe(a); await s.file(b);'), file).toBe(0);
    }
  });
});

describe(
  'R8-1 ESLint refuses sql.file (raw SQL from a file) everywhere in scope',
  {
    timeout: 60_000,
  },
  () => {
    it('R8-1 .file, ?.file, ["file"], [`file`], destructuring, Reflect.get → reported', async () => {
      for (const code of [
        'await sql.file(path);',
        'await sql?.file(path);',
        "await sql['file'](path);",
        'await sql[`file`](path);',
        'await tx.sql.file(path, [id]);',
        'const run = sql.file;',
        'const { file } = sql;',
        'const { file: run } = sql;',
        "const { 'file': run } = sql;",
        'const { [`file`]: run } = sql;',
        "const run = Reflect.get(sql, 'file');",
      ]) {
        expect(await fileReports(`${OTHER_FILE}.ts`, code), code).toBe(1);
      }
    });

    it('R8-1 no exception in tx.ts or migrate.mjs; tests/ stay out of scope', async () => {
      expect(await fileReports(TX_FILE, 'await tx.sql.file(LOCATION_LOCK_SQL);')).toBe(1);
      expect(await fileReports('scripts/migrate.mjs', 'await tx.file(next.upPath);')).toBe(1);
      expect(await fileReports('tests/__unsafe_probe__.ts', 'await s.file(path);')).toBe(0);
    });

    it('R8-1 the word "file" elsewhere is not reported (names, object keys, strings, comments)', async () => {
      expect(
        await fileReports(
          `${OTHER_FILE}.tsx`,
          [
            '// sql.file(path) is forbidden',
            "const file = 'a.sql';",
            'const o = { file: 1, [`file`]: 2 };',
            'const files = input.files;',
            "const picked = form.get('file');",
            'const kind = `file`;',
            'const run = sql[file];',
            'export const field = <input type="file" name="file" />;',
            'export { file, o, files, picked, kind, run };',
          ].join('\n'),
        ),
      ).toBe(0);
    });
  },
);

describe('R8-2 inline config comments cannot switch the rules off', { timeout: 60_000 }, () => {
  /** no-restricted-syntax reports for `code` linted as `file`; warnings about ignored comments. */
  async function lintIds(file: string, code: string) {
    const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
    expect(result!.messages.filter((m) => m.fatal)).toEqual([]);
    return {
      restricted: result!.messages.filter((m) => m.ruleId === 'no-restricted-syntax').length,
      ignoredComments: result!.messages.filter(
        (m) => m.ruleId === null && m.message.includes('noInlineConfig'),
      ).length,
    };
  }

  it('R8-2 eslint-disable-next-line before x.unsafe(y) or x.file(y) is ignored, the call is reported', async () => {
    for (const file of [
      `${OTHER_FILE}.ts`,
      'scripts/__unsafe_probe__.mjs',
      TX_FILE,
      '__unsafe_probe__.jsx',
    ]) {
      for (const call of ['x.unsafe(y);', 'x.file(y);']) {
        expect(
          await lintIds(file, `// eslint-disable-next-line no-restricted-syntax\n${call}`),
          `${file}: ${call}`,
        ).toEqual({ restricted: 1, ignoredComments: 1 });
      }
    }
  });

  it('R8-2 block and file-level disable comments are ignored too', async () => {
    for (const code of [
      '/* eslint-disable */\nx.unsafe(y);',
      '/* eslint-disable no-restricted-syntax */\nx.unsafe(y);',
      'x.unsafe(y); // eslint-disable-line no-restricted-syntax',
      '/* eslint no-restricted-syntax: "off" */\nx.unsafe(y);',
    ]) {
      expect((await lintIds(`${OTHER_FILE}.ts`, code)).restricted, code).toBe(1);
    }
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
