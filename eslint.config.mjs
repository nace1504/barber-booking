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
// eslint.config.mjs, whose selectors spell the refused names, next.config.ts, vitest.config.ts;
// playwright.config.ts, listed before the file exists, B-08, T035a), so a new root file such as
// `db.config.ts` stays in scope. Add a new tool config here on purpose.
const ROOT_CONFIG_FILES = [
  'eslint.config.mjs',
  'next.config.ts',
  'playwright.config.ts',
  'vitest.config.ts',
];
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

// R9-G4: the pattern of the src/** block below; the src/app block repeats it (later blocks
// replace the options of no-restricted-imports).
const noImportFromTests = {
  regex: String.raw`(^|[\\/])tests([\\/]|$)`,
  message:
    'src/ must not import from tests/ (R9-G4): tests/ is not checked by the raw SQL ' +
    'rules. Move shared code into src/.',
};

// B-49 (TM-03, R6-G1, B-30; T035a, Q5): Server Actions, pages and routes (src/app) reach the
// catalog only through its admin barrel, which checks the actor. They must not reach the internal
// reads of src/server/catalog/internal.ts (no actor, no permission check), nor build a service
// `ctx` (database client, timeouts, `now`, `callTag`) from src/server/db or src/server/test-hooks.
// Checked on the syntax tree: `import`, `import type`, `export … from`, multi-line imports, `@/`
// alias and relative paths (regex patterns are case-insensitive by default). Known limits (TM-03
// residual): a dynamic `import()`, `require`, and a file outside src/app that re-exports an
// internal name under another name are not seen; left to review.
const CATALOG_INTERNAL_NAMES = [
  'loadScheduleData',
  'eligibleBarbers',
  'computeAvailability',
  'possibleStarts',
  'MAX_SCHEDULE_RANGE_DAYS',
  'DayRange',
  'Interval',
  'ScheduleData',
];
const appImportPatterns = [
  noImportFromTests,
  {
    // Any path below src/server/catalog (internal, availability, eligibility, schedule-data, …).
    regex: String.raw`(^|[\\/])server[\\/]catalog[\\/]`,
    message:
      'src/app imports the catalog only through its barrel "@/server/catalog" (B-49, TM-03): ' +
      'the internal reads take no actor and check no permission.',
  },
  {
    // Every module, so that a file re-exporting these names elsewhere is caught too. Side effect:
    // a namespace import (`import * as x`) is refused in src/app whatever the module.
    regex: '.',
    importNames: CATALOG_INTERNAL_NAMES,
    message:
      'Internal catalog reads (src/server/catalog/internal.ts) must not be used from src/app ' +
      '(B-49, TM-03): they take no actor and check no permission. Namespace imports are ' +
      'refused in src/app for the same reason; import names one by one.',
  },
  {
    regex: String.raw`(^|[\\/])server[\\/](db|test-hooks)([\\/]|$)`,
    message:
      'src/app must not import src/server/db or src/server/test-hooks (B-49, R6-G1, Q5): a ' +
      'Server Action passes only the actor and the validated input, never a service ctx.',
  },
];
// R6-G1: a file of src/app must not re-export (`export … from`, `export *`), so a Server Action
// file cannot expose a service function as is; each action is a wrapper around runAction.
const noReExport = ['ExportAllDeclaration', 'ExportNamedDeclaration[source]'].map((selector) => ({
  selector,
  message:
    'Re-exports are forbidden in src/app (R6-G1, B-49): write a wrapper that calls the ' +
    'service function with (await getActor(), input) through runAction.',
}));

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
      'no-restricted-imports': ['error', { patterns: [noImportFromTests] }],
    },
  },
  // B-49 (TM-03, R6-G1, Q5), see appImportPatterns. Repeats the tests/ pattern of the block above
  // and every no-restricted-syntax selector of the raw SQL block (src/app is in that scope).
  {
    files: ['src/app/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: appImportPatterns }],
      'no-restricted-syntax': [
        'error',
        ...noDangerousHtml,
        unsafeMember(),
        ...unsafeOtherForms,
        ...fileForms,
        ...noReExport,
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
