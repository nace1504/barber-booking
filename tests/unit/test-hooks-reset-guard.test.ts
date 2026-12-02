// T011b, tasks.md "Quy ước test đồng thời" rule 8: test hooks are process-wide, so every test
// file that uses testHooks (directly, or through a helper such as race.ts that registers hooks)
// must call testHooks.reset() in afterEach.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SELF = 'tests/unit/test-hooks-reset-guard.test.ts';

type SourceFile = { path: string; content: string };

function listTs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listTs(full);
    return /\.(ts|mts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

function readTestTree(): SourceFile[] {
  return listTs(path.join(root, 'tests')).map((full) => ({
    path: path.relative(root, full).split(path.sep).join('/'),
    content: readFileSync(full, 'utf8'),
  }));
}

const USES_TEST_HOOKS = /\btestHooks\b/;
// afterEach(() => testHooks.reset()) or afterEach(() => { ...; testHooks.reset(); ... }).
const RESETS_IN_AFTER_EACH =
  /afterEach\(\s*(?:async\s*)?\(\s*\)\s*=>\s*(?:testHooks\.reset\(\)|\{[^}]*\btestHooks\.reset\(\))/;

const isTestFile = (p: string) => /\.test\.(ts|mts|tsx)$/.test(p);
const moduleName = (p: string) => path.posix.basename(p).replace(/\.(ts|mts|tsx)$/, '');

/** Test files that use test hooks without resetting them in afterEach. */
function filesMissingReset(files: readonly SourceFile[], self = SELF): string[] {
  // Helpers (non-test files) that register hooks: importing them counts as using testHooks.
  const hookHelpers = files
    .filter((f) => !isTestFile(f.path) && USES_TEST_HOOKS.test(f.content))
    .map((f) => moduleName(f.path));
  const importsHelper = (content: string) =>
    hookHelpers.some((name) =>
      new RegExp(`from\\s+['"][^'"]*/${name}(?:\\.[cm]?[jt]s)?['"]`).test(content),
    );
  return files
    .filter((f) => isTestFile(f.path) && f.path !== self)
    .filter((f) => USES_TEST_HOOKS.test(f.content) || importsHelper(f.content))
    .filter((f) => !RESETS_IN_AFTER_EACH.test(f.content))
    .map((f) => f.path);
}

/** Test files the guard considers as users of test hooks (to show it is not vacuous). */
function hookUsers(files: readonly SourceFile[]): string[] {
  return files
    .filter((f) => isTestFile(f.path) && f.path !== SELF && USES_TEST_HOOKS.test(f.content))
    .map((f) => f.path);
}

describe('test hooks reset guard', () => {
  it('every test file using testHooks resets them in afterEach', () => {
    const files = readTestTree();
    // The scan really finds the known users (T010 unit test, T011b race self-test).
    expect(hookUsers(files)).toEqual(
      expect.arrayContaining([
        'tests/unit/test-hooks.test.ts',
        'tests/integration/helpers/race.test.ts',
      ]),
    );
    expect(filesMissingReset(files), 'files missing afterEach(() => testHooks.reset())').toEqual(
      [],
    );
  });

  it('control: sample files without the reset are reported, compliant ones are not', () => {
    const helper = {
      path: 'tests/integration/helpers/race.ts',
      content: "import { testHooks } from '../../../src/server/test-hooks';\ntestHooks.register();",
    };
    const samples: SourceFile[] = [
      helper,
      {
        path: 'tests/integration/missing.test.ts',
        content: "import { testHooks } from 'x';\nit('a', () => testHooks.register());",
      },
      {
        path: 'tests/integration/before-each-only.test.ts',
        content: 'beforeEach(() => testHooks.reset());\nit("a", () => {});',
      },
      {
        path: 'tests/integration/other-after-each.test.ts',
        content: 'afterEach(() => { cleanup(); });\ntestHooks.register();',
      },
      {
        path: 'tests/integration/via-helper.test.ts',
        content: "import { createRace } from './helpers/race';\nit('a', () => createRace());",
      },
      {
        path: 'tests/integration/ok-expression.test.ts',
        content: "import { testHooks } from 'x';\nafterEach(() => testHooks.reset());",
      },
      {
        path: 'tests/integration/ok-block.test.ts',
        content:
          "import { testHooks } from 'x';\nafterEach(async () => {\n  await done();\n  testHooks.reset();\n});",
      },
      {
        path: 'tests/integration/unrelated.test.ts',
        content: "it('a', () => expect(1).toBe(1));",
      },
    ];
    expect(filesMissingReset(samples).sort()).toEqual([
      'tests/integration/before-each-only.test.ts',
      'tests/integration/missing.test.ts',
      'tests/integration/other-after-each.test.ts',
      'tests/integration/via-helper.test.ts',
    ]);
  });
});
