// T011b: self-test of query-spy (basis of the two-layer VC-4 check in T013b).
import { describe, expect, it } from 'vitest';
import { useFreshDb } from './db';
import { querySpy } from './query-spy';

const db = useFreshDb();

describe('query-spy', () => {
  it('query-spy self-test: records BEGIN and statements of a sample write; records nothing when no call is made', async () => {
    const spy = querySpy(db());
    // Activity on another client of the same database is not recorded.
    await db().client('runtime', { sessionLockTimeout: true }).sql`SELECT 1`;
    expect(spy.statements).toEqual([]);
    expect(spy.begins()).toBe(0);

    await spy.client.sql.begin(async (tx) => {
      await tx`
        INSERT INTO location (name, address, phone)
        VALUES ('Cơ sở spy', '1 Lê Lợi', '0281234567')`;
      await tx`SELECT id FROM location WHERE name = 'Cơ sở spy' FOR UPDATE`;
    });
    expect(spy.begins()).toBe(1);
    expect(spy.statements.some((s) => /^INSERT INTO location/.test(s))).toBe(true);
    expect(spy.statements.some((s) => /FOR UPDATE$/.test(s))).toBe(true);
    expect(spy.statements.at(-1)).toMatch(/^commit$/i);
    // BEGIN comes before the write.
    const begin = spy.statements.findIndex((s) => /^begin\b/i.test(s));
    const insert = spy.statements.findIndex((s) => /^INSERT INTO location/.test(s));
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(begin).toBeLessThan(insert);

    spy.clear();
    expect(spy.statements).toEqual([]);
  });
});
