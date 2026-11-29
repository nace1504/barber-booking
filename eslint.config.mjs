import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

// Node globals for plain .mjs scripts (no extra "globals" package).
const nodeGlobals = {
  process: 'readonly',
  console: 'readonly',
  Buffer: 'readonly',
  URL: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
};

const ALL_SOURCES = '**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}';

// R8-G1: the raw SQL rules (R7-1, R8-1) and R8-2 apply to every source file of the repository
// except tests/ (they build databases and roles with raw SQL) and the configuration files at the
// repository root. R9-1: those are named one by one (the JS/TS config files of the root today:
// eslint.config.mjs, whose selectors spell the refused names, next.config.ts, vitest.config.ts),
// so a new root file such as `db.config.ts` stays in scope. Add a new tool config here on purpose.
const ROOT_CONFIG_FILES = ['eslint.config.mjs', 'next.config.ts', 'vitest.config.ts'];
const RAW_SQL_SCOPE_IGNORES = ['tests/**', ...ROOT_CONFIG_FILES];

// TM-08: raw HTML injection is forbidden everywhere, via JSX or props objects.
const noDangerousHtml = [
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'dangerouslySetInnerHTML is forbidden (TM-08). Render text through React instead.',
  },
  {
    selector: "Property[key.name='dangerouslySetInnerHTML']",
    message: 'dangerouslySetInnerHTML is forbidden (TM-08). Render text through React instead.',
  },
];

// R7-1: `unsafe` (raw SQL text of postgres.js) is checked on the syntax tree, in the scope of
// R8-G1 above (every extension). Comments are not part of the tree, so they never count.
// Exceptions: src/server/db/tx.ts may call it with one of the lock statement constants as first
// argument (R6-4, rp02 compares against them); scripts/migrate.mjs may call it only as
// `….unsafe(readFileSync(X.upPath, 'utf8'))` or with `X.downPath` (R8-G2): the path is a field of
// a migration entry from listMigrations (migrations are SQL files, run verbatim by design).
// Known limits: a computed key built at run time (`sql['uns' + 'afe']`, `sql[key]`) cannot be
// seen statically and is left to code review; inline `eslint-disable` comments are ignored
// (R8-2). Shadowing a lock constant in tx.ts is pinned by tests/unit/db/unsafe-sql.test.ts.
// The same limits apply to `file` (R8-1, below).
const TX_FILE = 'src/server/db/tx.ts';
const MIGRATE_FILE = 'scripts/migrate.mjs';
const LOCK_SQL_CONSTANTS = /^(LOCATION_LOCK_SQL|SERVICE_LOCK_SQL|SERVICES_SHARED_LOCK_SQL)$/;
const UNSAFE_MESSAGE =
  'sql.unsafe is allowed only in src/server/db/tx.ts with a lock statement constant, or in ' +
  'scripts/migrate.mjs with a migration file (R6-4, R7-1). Use tagged templates instead.';

/** `x.unsafe` (also `x?.unsafe`), except where `allowedCall` says the call is allowed. */
function unsafeMember(allowedCall) {
  const member = "MemberExpression[computed=false][property.name='unsafe']";
  return {
    selector: allowedCall ? `${member}:not(${allowedCall} > MemberExpression.callee)` : member,
    message: UNSAFE_MESSAGE,
  };
}

/** Every other way to name the property: `x['unsafe']`, `x[\`unsafe\`]`, `Reflect.get(x,
 * 'unsafe')`, `const { unsafe } = x`. Any string "unsafe" is refused, wherever it appears. */
const unsafeOtherForms = [
  "Literal[value='unsafe']",
  "TemplateLiteral[expressions.length=0][quasis.0.value.cooked='unsafe']",
  "ObjectPattern > Property[computed=false][key.name='unsafe']",
  // R8-G2: `import { unsafe } from '…'` and `export { unsafe } from '…'`, whatever the module.
  "ImportSpecifier[imported.name='unsafe']",
  "ExportNamedDeclaration[source] > ExportSpecifier[local.name='unsafe']",
].map((selector) => ({ selector, message: UNSAFE_MESSAGE }));

// R8-1: `file` of postgres.js runs the SQL text of a file, so it is refused like `unsafe`, with no
// exception. The rule cannot tell a postgres client from another object, so `x.file` and
// `const { file } = x` are refused for every object in scope (no such use today).
// Unlike "unsafe", the plain string "file" stays allowed (`<input type="file">`,
// `form.get('file')`): only a computed key, a destructuring key or a Reflect argument equal to
// "file" is refused.
// Known limit (R9-G1): since the plain string "file" is allowed, `file` can still be reached
// through a variable or an alias (`const k = 'file'; sql[k]()`, `const R = Reflect;
// R.get(sql, 'file')`); `unsafe` is not affected (every string "unsafe" is refused). Closing this
// for good needs type-aware lint (knowing that the object is a postgres client); left to review.
// R9-2: there is no way around it in scope (noInlineConfig), so the message says to rename.
const FILE_MESSAGE =
  'A property or key named "file" is forbidden outside tests/: it would reach sql.file of ' +
  'postgres.js (raw SQL read from a file, R8-1). Rename it (for example "upload" or ' +
  '"attachment"); for SQL use tagged templates.';
/** A string literal or a template literal without expressions, equal to "file". */
const FILE_TEXT = [
  "Literal[value='file']",
  "TemplateLiteral[expressions.length=0][quasis.0.value.cooked='file']",
];
/** "postgres" or a subpath ("postgres/…"); an esquery regex cannot hold a plain slash. */
const POSTGRES_MODULE = '/^postgres($|[^-_.a-z0-9])/';
const fileForms = [
  "MemberExpression[computed=false][property.name='file']",
  ...FILE_TEXT.map((text) => `MemberExpression[computed=true] > ${text}.property`),
  "ObjectPattern > Property[computed=false][key.name='file']",
  ...FILE_TEXT.map((text) => `ObjectPattern > Property > ${text}.key`),
  ...FILE_TEXT.map((text) => `CallExpression[callee.object.name='Reflect'] > ${text}`),
  // R8-G2: `import { file } from 'postgres'` (also `'file' as x`) and its re-export. Only from
  // postgres: `file` is a common export name of other modules.
  `ImportDeclaration[source.value=${POSTGRES_MODULE}] > ImportSpecifier[imported.name='file']`,
  `ImportDeclaration[source.value=${POSTGRES_MODULE}] > ImportSpecifier[imported.value='file']`,
  `ExportNamedDeclaration[source.value=${POSTGRES_MODULE}] > ExportSpecifier[local.name='file']`,
  // R9-G2: `export { 'file' as x } from 'postgres'`, like the string form of the import above.
  `ExportNamedDeclaration[source.value=${POSTGRES_MODULE}] > ExportSpecifier[local.value='file']`,
].map((selector) => ({ selector, message: FILE_MESSAGE }));

const txAllowedCall =
  `CallExpression[arguments.0.type='Identifier']` +
  `[arguments.0.name=${LOCK_SQL_CONSTANTS.toString()}]`;
// R8-G2: exactly `….unsafe(readFileSync(X.upPath, 'utf8'))` or `X.downPath`, nothing else;
// R9-G3: X is a plain identifier (not `{ upPath: text }.upPath` nor `f().upPath`).
// Known limit (R9-G3): the check is on names, not on where values come from. Inside migrate.mjs,
// a local `readFileSync` that shadows the fs import, or an X built from other data, still passes;
// that file is small and reviewed, and must only run SQL files listed by listMigrations.
const migrateAllowedCall =
  "CallExpression[arguments.length=1][arguments.0.type='CallExpression']" +
  "[arguments.0.callee.type='Identifier'][arguments.0.callee.name='readFileSync']" +
  "[arguments.0.arguments.length=2][arguments.0.arguments.0.type='MemberExpression']" +
  '[arguments.0.arguments.0.computed=false]' +
  "[arguments.0.arguments.0.object.type='Identifier']" +
  '[arguments.0.arguments.0.property.name=/^(upPath|downPath)$/]' +
  "[arguments.0.arguments.1.value='utf8']";

export default defineConfig(
  {
    ignores: [
      'node_modules/**',
      '.next/**',
      'coverage/**',
      'dist/**',
      'test-results/**',
      'playwright-report/**',
      '.claude/**',
      '.github/**',
      'docs/**',
      '.night/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: [ALL_SOURCES],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: nodeGlobals,
    },
    rules: {
      'no-restricted-syntax': ['error', ...noDangerousHtml],
    },
  },
  // Later blocks replace the options of no-restricted-syntax, so each repeats noDangerousHtml.
  // R8-2: in this scope `eslint-disable` (and every other inline config comment) has no effect,
  // so a comment cannot switch the raw SQL or TM-08 rules off; ESLint warns about such a comment.
  {
    files: [ALL_SOURCES],
    ignores: RAW_SQL_SCOPE_IGNORES,
    linterOptions: { noInlineConfig: true },
    rules: {
      'no-restricted-syntax': [
        'error',
        ...noDangerousHtml,
        unsafeMember(),
        ...unsafeOtherForms,
        ...fileForms,
      ],
    },
  },
  // R9-G4: tests/ is out of the raw SQL scope, so application code must not import from it
  // (`import`, `import type` and `export … from`; a dynamic `import()` or `require` is not seen).
  {
    files: ['src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: String.raw`(^|[\\/])tests([\\/]|$)`,
              message:
                'src/ must not import from tests/ (R9-G4): tests/ is not checked by the raw SQL ' +
                'rules. Move shared code into src/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [TX_FILE],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...noDangerousHtml,
        unsafeMember(txAllowedCall),
        ...unsafeOtherForms,
        ...fileForms,
      ],
    },
  },
  {
    files: [MIGRATE_FILE],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...noDangerousHtml,
        unsafeMember(migrateAllowedCall),
        ...unsafeOtherForms,
        ...fileForms,
      ],
    },
  },
);
