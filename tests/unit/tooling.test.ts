import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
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
