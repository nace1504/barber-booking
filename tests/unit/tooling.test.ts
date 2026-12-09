import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';
import * as nextPhases from 'next/constants';
import nextConfig from '../../next.config';
import vitestConfig from '../../vitest.config';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

type InlineProject = {
  test?: { name?: string; include?: string[]; passWithNoTests?: boolean; env?: object };
};

function inlineProjects(): InlineProject[] {
  const projects = (vitestConfig.test?.projects ?? []) as unknown[];
  return projects.filter((p): p is InlineProject => typeof p === 'object' && p !== null);
}

function runCheckSh(args: string[], env: NodeJS.ProcessEnv = process.env) {
  return spawnSync('bash', ['scripts/check.sh', ...args], { cwd: root, env, encoding: 'utf8' });
}

/**
 * Environment for a nested Vitest process: VITEST* variables of the current run are not
 * inherited, and DATABASE_ADMIN_URL points to a closed port so that anything needing the
 * database (the integration globalSetup) fails loudly instead of silently using it.
 */
function nestedVitestEnv(): NodeJS.ProcessEnv {
  // Cast: Next.js types declare NODE_ENV as required in ProcessEnv (T014).
  const env = {} as NodeJS.ProcessEnv;
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('VITEST')) env[key] = value;
  }
  env.DATABASE_ADMIN_URL = 'postgres://nobody:none@127.0.0.1:1/postgres';
  return env;
}

const VITEST_BIN = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');

// Resolves the projects exactly as `vitest run` (no --project filter, i.e. `npm test`) would,
// without running any test or globalSetup.
const RESOLVE_PROJECTS_SCRIPT = `
import { createVitest } from 'vitest/node';
const vitest = await createVitest('test', { watch: false, run: true });
const projects = vitest.projects.map((p) => ({
  name: p.name,
  groupOrder: p.config.sequence.groupOrder,
  maxWorkers: p.config.maxWorkers,
}));
await vitest.close();
console.log(JSON.stringify(projects));
`;

describe('tooling', () => {
  it('TM-08 ESLint rejects dangerouslySetInnerHTML', { timeout: 60_000 }, async () => {
    const eslint = new ESLint({ cwd: root });
    const filePath = path.join(root, 'src', '__lint_probe__.tsx');

    const [bad] = await eslint.lintText(
      "export function Probe() {\n  return <div dangerouslySetInnerHTML={{ __html: '<b>x</b>' }} />;\n}\n",
      { filePath },
    );
    expect(bad?.messages.map((m) => m.ruleId)).toContain('no-restricted-syntax');
    expect(bad?.errorCount).toBeGreaterThan(0);

    const [badProps] = await eslint.lintText(
      "export const props = { dangerouslySetInnerHTML: { __html: 'x' } };\n",
      { filePath },
    );
    expect(badProps?.errorCount).toBeGreaterThan(0);

    const [good] = await eslint.lintText('export function Probe() {\n  return <div>x</div>;\n}\n', {
      filePath,
    });
    expect(good?.errorCount).toBe(0);
    expect(good?.fatalErrorCount).toBe(0);
  });

  it('R3-G1 next.config.ts never enables experimental.allowDevelopmentBuild', () => {
    // allowDevelopmentBuild makes `next build` define NODE_ENV as "development", which breaks the
    // build-mode block of the dev/test flags (T014, TM-06). Checked for every Next phase.
    const phases = Object.entries(nextPhases)
      .filter(([name, value]) => name.startsWith('PHASE_') && typeof value === 'string')
      .map(([, value]) => value as string);
    expect(phases).toEqual(
      expect.arrayContaining([
        nextPhases.PHASE_PRODUCTION_BUILD,
        nextPhases.PHASE_PRODUCTION_SERVER,
        nextPhases.PHASE_DEVELOPMENT_SERVER,
        nextPhases.PHASE_EXPORT,
        nextPhases.PHASE_TEST,
        nextPhases.PHASE_INFO,
        nextPhases.PHASE_ANALYZE,
      ]),
    );
    for (const phase of phases) {
      const config = nextConfig(phase) as { experimental?: Record<string, unknown> };
      expect(config.experimental?.allowDevelopmentBuild ?? false, phase).toBe(false);
    }
  });

  describe('TM-03 src/app never imports or re-exports catalog internal functions', () => {
    // B-49 (Q5, R6-G1): reverse check of the src/app block of eslint.config.mjs. Each red case is
    // linted alone as src/app/__lint_probe__.ts (a file that does not exist) and must fail with
    // the given rule; each green case must pass. The probe sits at src/app/, so a relative path
    // to src/server starts with "../".
    const IMPORTS = 'no-restricted-imports';
    const SYNTAX = 'no-restricted-syntax';
    const INTERNAL_NAMES = [
      'loadScheduleData',
      'eligibleBarbers',
      'computeAvailability',
      'possibleStarts',
      'MAX_SCHEDULE_RANGE_DAYS',
      'DayRange',
      'Interval',
      'ScheduleData',
    ];
    const red: [label: string, code: string, rule: string][] = [
      // Path of internal.ts: alias, relative, with extension, multi-line, other case.
      ['internal path, alias', "import { x } from '@/server/catalog/internal';", IMPORTS],
      ['internal path, relative', "import { x } from '../server/catalog/internal';", IMPORTS],
      [
        'internal path, deep relative',
        "import { x } from '../../src/server/catalog/internal';",
        IMPORTS,
      ],
      [
        'internal path, .ts extension',
        "import { x } from '@/server/catalog/internal.ts';",
        IMPORTS,
      ],
      ['internal path, side-effect import', "import '@/server/catalog/internal';", IMPORTS],
      ['internal path, default import', "import x from '@/server/catalog/internal';", IMPORTS],
      [
        'internal path, multi-line',
        "import {\n  x,\n  y,\n} from\n  '@/server/catalog/internal';",
        IMPORTS,
      ],
      ['internal path, upper case', "import { x } from '@/Server/Catalog/Internal';", IMPORTS],
      [
        'internal path behind eslint-disable (noInlineConfig, R8-2)',
        "// eslint-disable-next-line no-restricted-imports\nimport { x } from '@/server/catalog/internal';",
        IMPORTS,
      ],
      [
        'internal path, backslash',
        "import { x } from '..\\\\server\\\\catalog\\\\internal';",
        IMPORTS,
      ],
      // Other deep paths of the catalog.
      ['eligibility, alias', "import { x } from '@/server/catalog/eligibility';", IMPORTS],
      ['availability, relative', "import { x } from '../server/catalog/availability';", IMPORTS],
      ['schedule-data, alias', "import { x } from '@/server/catalog/schedule-data';", IMPORTS],
      [
        'barrel by its file name (deep path)',
        "import { x } from '@/server/catalog/index';",
        IMPORTS,
      ],
      [
        'import type from a deep path',
        "import type { X } from '@/server/catalog/availability';",
        IMPORTS,
      ],
      // Internal names, whatever the module (barrel, other file, package), also renamed or typed.
      ...INTERNAL_NAMES.map((name): [string, string, string] => [
        `internal name ${name} from the barrel`,
        `import { ${name} } from '@/server/catalog';`,
        IMPORTS,
      ]),
      [
        'internal name renamed',
        "import { possibleStarts as starts } from '@/lib/anything';",
        IMPORTS,
      ],
      [
        'internal name, import type',
        "import type { ScheduleData } from '@/server/catalog';",
        IMPORTS,
      ],
      ['internal name, inline type', "import { type DayRange } from '../lib/x';", IMPORTS],
      ['namespace import of the barrel', "import * as catalog from '@/server/catalog';", IMPORTS],
      // server/db and server/test-hooks (Q5): no way to build a service ctx.
      ['server/db, alias', "import { db } from '@/server/db/client';", IMPORTS],
      ['server/db, barrel path', "import { x } from '@/server/db';", IMPORTS],
      ['server/db, relative', "import { runWriteTx } from '../server/db/tx';", IMPORTS],
      ['server/db, import type', "import type { WriteContext } from '@/server/db/tx';", IMPORTS],
      ['server/test-hooks, alias', "import { hooks } from '@/server/test-hooks';", IMPORTS],
      [
        'server/test-hooks, relative',
        "import { hooks } from '../server/test-hooks/index';",
        IMPORTS,
      ],
      // Re-exports (R6-G1), even of an allowed barrel name.
      ['re-export of an allowed name', "export { renameBarber } from '@/server/catalog';", SYNTAX],
      ['re-export renamed', "export { renameBarber as rename } from '@/server/catalog';", SYNTAX],
      ['re-export type', "export type { Actor } from '@/server/auth/actor';", SYNTAX],
      ['export *', "export * from '@/server/catalog';", SYNTAX],
      ['export * as', "export * as catalog from '@/server/catalog';", SYNTAX],
      [
        're-export of an internal name',
        "export { loadScheduleData } from '@/server/catalog/internal';",
        SYNTAX,
      ],
      // Rules of the other blocks still apply in src/app (options repeated, not replaced).
      ['tests/ import (R9-G4)', "import { x } from '../../tests/helpers';", IMPORTS],
      [
        'sql.unsafe (R7-1)',
        "export const f = (sql: { unsafe: (q: string) => void }) => sql.unsafe('x');",
        SYNTAX,
      ],
      [
        'x.file (R8-1)',
        "export const f = (sql: { file: (q: string) => void }) => sql.file('x');",
        SYNTAX,
      ],
      [
        'dangerouslySetInnerHTML props (TM-08)',
        "export const p = { dangerouslySetInnerHTML: { __html: 'x' } };",
        SYNTAX,
      ],
    ];
    const green: [label: string, code: string][] = [
      [
        'barrel, alias',
        "import { renameBarber } from '@/server/catalog';\nexport const f = renameBarber;",
      ],
      [
        'barrel, relative',
        "import { renameBarber } from '../server/catalog';\nexport const f = renameBarber;",
      ],
      [
        'barrel, import type',
        "import type { WeekSchedule } from '@/server/catalog';\nexport type W = WeekSchedule;",
      ],
      [
        'actor and errors',
        "import { getActor } from '@/server/auth/actor';\nimport { AppError } from '@/server/errors';\nexport const g = [getActor, AppError];",
      ],
      ['package import', "import { z } from 'zod';\nexport const s = z.string();"],
      ['local export without source', 'const a = 1;\nexport { a };\nexport const b = 2;'],
      [
        'a name that only contains an internal name',
        "import { loadScheduleDataLabel } from '@/lib/x';\nexport const l = loadScheduleDataLabel;",
      ],
    ];
    const filePath = path.join(root, 'src', 'app', '__lint_probe__.ts');
    let eslint: ESLint;
    const lint = async (code: string) => (await eslint.lintText(code, { filePath }))[0]!;

    beforeAll(() => {
      eslint = new ESLint({ cwd: root });
    });

    it.each(red)('red: %s', { timeout: 60_000 }, async (_label, code, rule) => {
      const result = await lint(code);
      expect(result.fatalErrorCount, JSON.stringify(result.messages)).toBe(0);
      expect(result.errorCount).toBeGreaterThan(0);
      expect(result.messages.map((m) => m.ruleId)).toContain(rule);
    });

    it.each(green)('green: %s', { timeout: 60_000 }, async (_label, code) => {
      const result = await lint(code);
      expect(result.messages, JSON.stringify(result.messages)).toEqual([]);
    });

    it('the same red code outside src/app is not refused by the src/app block (scope check)', async () => {
      const outside = path.join(root, 'src', 'server', '__lint_probe__.ts');
      const code =
        "import { loadScheduleData } from './catalog/internal';\nexport const l = [loadScheduleData];\n";
      const [result] = await eslint.lintText(code, { filePath: outside });
      expect(result?.messages).toEqual([]);
      // Control: the same code inside src/app is refused.
      const inside = await lint(code.replace('./catalog/internal', '../server/catalog/internal'));
      expect(inside.messages.map((m) => m.ruleId)).toContain(IMPORTS);
    });
  });

  it('B-08 playwright.config.ts (root config, T035b) is out of the raw SQL scope', async () => {
    // `x.file` is refused in the raw SQL scope (R8-1); the root config files are named one by one.
    const eslint = new ESLint({ cwd: root });
    const code = "const out = { file: 'x' };\nexport default { reporter: out.file };\n";
    const [config] = await eslint.lintText(code, {
      filePath: path.join(root, 'playwright.config.ts'),
    });
    expect(config?.messages).toEqual([]);
    // Control: another root file with the same code stays in scope.
    const [other] = await eslint.lintText(code, { filePath: path.join(root, 'other.config.ts') });
    expect(other?.messages.map((m) => m.ruleId)).toContain('no-restricted-syntax');
  });

  it('NFR-003 test runner runs in UTC', () => {
    expect(process.env.TZ).toBe('UTC');
    expect(new Date(0).getTimezoneOffset()).toBe(0);
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('UTC');
  });

  it('P5 npm test runs both unit and integration projects and passWithNoTests is off', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    // `npm test` must run every project: no --project filter, no --passWithNoTests escape hatch.
    expect(pkg.scripts.test).toBe('vitest run');
    expect(pkg.scripts['test:integration']).toBe('vitest run --project integration');
    expect(pkg.scripts['test:unit']).toBe('vitest run --project unit');

    expect(vitestConfig.test?.passWithNoTests).toBe(false);
    const projects = inlineProjects();
    expect(projects.map((p) => p.test?.name).sort()).toEqual(['integration', 'unit']);
    for (const p of projects) expect(p.test?.passWithNoTests).not.toBe(true);

    const integration = projects.find((p) => p.test?.name === 'integration');
    expect(integration?.test?.include).toEqual(['tests/integration/**/*.test.ts']);
    expect(integration?.test?.env).toMatchObject({ TZ: 'UTC', TEST_HOOKS: '1' });

    // check.sh is what CI and the Stop hook call; it must run lint, typecheck and both projects
    // (as `test:unit` + `test:integration` since T004, see the next test).
    const checkSh = readFileSync(path.join(root, 'scripts', 'check.sh'), 'utf8');
    expect(checkSh).toMatch(/^set -e$/m);
    expect(checkSh).toMatch(/^npm run lint$/m);
    expect(checkSh).toMatch(/^npm run typecheck$/m);
    expect(checkSh).toMatch(/^npm run test:unit$/m);
  });

  it('P5 check.sh runs npm run test:integration', () => {
    // T004: integration runs as its own Vitest invocation, so an empty or filtered-out
    // integration project fails check.sh (passWithNoTests is off) instead of hiding behind
    // the unit tests inside a combined `npm test` run.
    const checkSh = readFileSync(path.join(root, 'scripts', 'check.sh'), 'utf8');
    const commands = checkSh
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^npm\b/.test(line));
    expect(commands).toEqual([
      'npm run lint',
      'npm run typecheck',
      'npm run test:unit',
      'npm run test:integration',
    ]);
    // No escape hatches on any command.
    expect(checkSh).not.toMatch(/--if-present|--passWithNoTests|\|\|\s*true/);

    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['test:integration']).toBe('vitest run --project integration');
  });

  it(
    'P5 npm test runs both projects in one Vitest run: vitest list exits 0 and lists unit and integration tests without the database',
    { timeout: 60_000 },
    () => {
      // `vitest list` with the same configuration as `npm test` (all projects). It only collects
      // test files: no test body runs (so this file does not recurse) and no globalSetup runs
      // (DATABASE_ADMIN_URL points to a closed port and the listing still succeeds).
      const run = spawnSync(process.execPath, [VITEST_BIN, 'list', '--json'], {
        cwd: root,
        env: nestedVitestEnv(),
        encoding: 'utf8',
        timeout: 50_000,
      });
      expect(run.status, run.stderr).toBe(0);
      const tests = JSON.parse(run.stdout) as { name: string; file: string; projectName: string }[];
      const byProject = (name: string) => tests.filter((t) => t.projectName === name);
      expect(byProject('unit').length).toBeGreaterThan(0);
      expect(byProject('integration').length).toBeGreaterThan(0);
      expect(new Set(tests.map((t) => t.projectName))).toEqual(new Set(['unit', 'integration']));
      expect(byProject('unit').some((t) => t.file.endsWith('tests/unit/tooling.test.ts'))).toBe(
        true,
      );
      expect(
        byProject('integration').some((t) => t.file.endsWith('tests/integration/db-setup.test.ts')),
      ).toBe(true);
    },
  );

  it(
    'P5 npm test: projects with different maxWorkers have distinct sequence.groupOrder, unit before integration',
    { timeout: 60_000 },
    () => {
      // Vitest only checks this rule when it schedules a run ("Projects ... have different
      // 'maxWorkers' but same 'sequence.groupOrder'"), which `vitest list` never does. So the rule
      // is checked here on the configuration resolved by Vitest itself, in a child process.
      const run = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', RESOLVE_PROJECTS_SCRIPT],
        {
          cwd: root,
          env: nestedVitestEnv(),
          encoding: 'utf8',
          timeout: 50_000,
        },
      );
      expect(run.status, run.stderr).toBe(0);
      const projects = JSON.parse(run.stdout.trim().split('\n').at(-1) ?? '[]') as {
        name: string;
        groupOrder: number;
        maxWorkers: number;
      }[];
      expect(projects.map((p) => p.name).sort()).toEqual(['integration', 'unit']);
      const unit = projects.find((p) => p.name === 'unit')!;
      const integration = projects.find((p) => p.name === 'integration')!;
      expect(unit.groupOrder).toBeLessThan(integration.groupOrder);
      // Same rule as Vitest's scheduler: one maxWorkers per group order.
      for (const a of projects) {
        for (const b of projects) {
          if (a.groupOrder === b.groupOrder)
            expect(a.maxWorkers, `${a.name}/${b.name}`).toBe(b.maxWorkers);
        }
      }
    },
  );

  it('P5 package.json defines test:smoke', () => {
    // The CI step (T003) runs `npm run test:smoke --if-present`: renaming or removing the script
    // would silently skip the TH-1 smoke test.
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['test:smoke']).toBe('node tests/smoke/th1-prod-start.mjs');
    expect(existsSync(path.join(root, 'tests', 'smoke', 'th1-prod-start.mjs'))).toBe(true);
    const ci = readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ci).toMatch(/^\s*- run: npm run test:smoke --if-present\s*$/m);
  });

  it('QT-3 .github/workflows/ci.yml runs "bash scripts/check.sh --full"', () => {
    // Read only: CI must run the concurrency tests 50 times, not the default 5.
    const ci = readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ci).toMatch(/^\s*- run: bash scripts\/check\.sh --full\s*$/m);
    expect(ci).not.toMatch(/^\s*- run: bash scripts\/check\.sh\s*$/m);
  });

  it('QT-3 check.sh sets CONCURRENCY_RUNS=5 by default and 50 with --full; unknown argument exits non-zero', () => {
    // An inherited value must not leak through: check.sh always decides.
    const env = { ...process.env, CONCURRENCY_RUNS: '1' };

    const byDefault = runCheckSh(['--print-config'], env);
    expect(byDefault.status).toBe(0);
    expect(byDefault.stdout.trim()).toBe('CONCURRENCY_RUNS=5');

    const full = runCheckSh(['--full', '--print-config'], env);
    expect(full.status).toBe(0);
    expect(full.stdout.trim()).toBe('CONCURRENCY_RUNS=50');

    const unknown = runCheckSh(['--fast', '--print-config'], env);
    expect(unknown.status).not.toBe(0);
    expect(unknown.stderr).toContain('unknown argument: --fast');
    expect(unknown.stderr).toContain('Usage: bash scripts/check.sh');
  });
});
