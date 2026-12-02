// Records every statement a client sends (postgres.js `debug` option), T011b. Used by VC-4
// (T013b): a call rejected at validation must send 0 statements on its client (no BEGIN, no
// SELECT ... FOR UPDATE, no lookup query).
import type { DbClient } from '../../../src/server/db/client';
import type { FreshDb, RoleName } from './db';

export type QuerySpy = {
  /** Client to pass to the code under test (via `ctx`); pool size 1. */
  client: DbClient;
  /** Statement texts in the order they were sent (`begin`, queries, `commit`, ...). */
  readonly statements: readonly string[];
  /** Statements whose text starts with BEGIN (case-insensitive). */
  begins(): number;
  /** Forgets what was recorded so far (for example statements of the test's own setup). */
  clear(): void;
};

/**
 * Opens a client on `db` that records each statement it sends. Nothing is recorded until the
 * first query: the client connects lazily. Note that postgres.js may send its own type lookup
 * on the first query of a connection; it is recorded like any other statement.
 */
export function querySpy(db: FreshDb, role: RoleName = 'runtime'): QuerySpy {
  const statements: string[] = [];
  const client = db.client(role, {
    max: 1,
    debug: (_connection, query) => {
      statements.push(query.trim());
    },
  });
  return {
    client,
    get statements() {
      return statements;
    },
    begins: () => statements.filter((s) => /^begin\b/i.test(s)).length,
    clear() {
      statements.length = 0;
    },
  };
}
