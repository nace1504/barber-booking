// R7-G3 (owner decision: 500): listServices reads at most LIST_SERVICES_LIMIT rows. Own file so
// that its 501 services do not push the services of other tests out of the list.
import { beforeAll, describe, expect, it } from 'vitest';
import { compareVi } from '../../../src/lib/normalize';
import { listServices } from '../../../src/server/catalog/index';
import { LIST_SERVICES_LIMIT } from '../../../src/server/catalog/services';
import type { DbClient } from '../../../src/server/db/client';
import { useFreshDb } from '../helpers/db';
import { TEST_OWNER } from '../write-ops/cases';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;

beforeAll(() => {
  other = db().client('migrator');
  runtime = db().client('runtime');
});

describe('R7-G3 listServices limit', () => {
  it('R7-G3 501 services → 500 returned without an error, the first 500 by name, Vietnamese order', async () => {
    expect(LIST_SERVICES_LIMIT).toBe(500);
    await other.sql`
      INSERT INTO service (name, duration_min, price_vnd)
      SELECT 'Dịch vụ ' || lpad(g::text, 4, '0'), 30, 100000 FROM generate_series(1, 501) AS g`;
    const listed = await listServices(TEST_OWNER, { db: runtime });
    expect(listed).toHaveLength(500);
    const names = listed.map((s) => s.name);
    expect(new Set(names).size).toBe(500);
    expect(names).not.toContain('Dịch vụ 0501');
    expect(names).toEqual([...names].sort(compareVi));
    expect(names[0]).toBe('Dịch vụ 0001');
    expect(names.at(-1)).toBe('Dịch vụ 0500');
  });
});
