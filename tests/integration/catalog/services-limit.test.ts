// R7-G3 (owner decision: 500): listServices reads at most LIST_SERVICES_LIMIT rows. Own file so
// that its 501 services do not push the services of other tests out of the list.
// R8-G3: a cut list (more than LIST_SERVICES_LIMIT services) logs one warning with the limit only;
// exactly LIST_SERVICES_LIMIT services are not cut and log nothing.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareVi } from '../../../src/lib/normalize';
import { listServices } from '../../../src/server/catalog/index';
import { LIST_SERVICES_LIMIT } from '../../../src/server/catalog/services';
import type { DbClient } from '../../../src/server/db/client';
import { useFreshDb } from '../helpers/db';
import { TEST_OWNER } from '../write-ops/cases';

const db = useFreshDb();
let other: DbClient;
let runtime: DbClient;
let logLines: string[];

const TRUNCATED_EVENT = 'catalog.list_services_truncated';

beforeAll(() => {
  other = db().client('migrator', { sessionLockTimeout: true });
  runtime = db().client('runtime');
});

beforeEach(async () => {
  await other.sql`DELETE FROM service`;
  logLines = [];
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk: string | Uint8Array) => {
      logLines.push(...String(chunk).split('\n').filter(Boolean));
      return true;
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Inserts `count` services named "Dịch vụ 0001", "Dịch vụ 0002", ... */
async function insertServices(count: number): Promise<void> {
  await other.sql`
    INSERT INTO service (name, duration_min, price_vnd)
    SELECT 'Dịch vụ ' || lpad(g::text, 4, '0'), 30, 100000 FROM generate_series(1, ${count}) AS g`;
}

/** Log lines (JSON) of the truncation event. */
function truncatedEvents(): Record<string, unknown>[] {
  return logLines
    .filter((line) => line.includes(TRUNCATED_EVENT))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('R7-G3 listServices limit', () => {
  it('R7-G3 501 services → 500 returned without an error, the first 500 by name, Vietnamese order', async () => {
    expect(LIST_SERVICES_LIMIT).toBe(500);
    await insertServices(501);
    const listed = await listServices(TEST_OWNER, { db: runtime });
    expect(listed).toHaveLength(500);
    const names = listed.map((s) => s.name);
    expect(new Set(names).size).toBe(500);
    expect(names).not.toContain('Dịch vụ 0501');
    expect(names).toEqual([...names].sort(compareVi));
    expect(names[0]).toBe('Dịch vụ 0001');
    expect(names.at(-1)).toBe('Dịch vụ 0500');
  });

  it('R8-G3 501 services → exactly one warning with the limit 500, no service name', async () => {
    await insertServices(501);
    await listServices(TEST_OWNER, { db: runtime });
    const events = truncatedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      limit: 500,
      time: expect.any(String),
      level: 'warn',
      event: TRUNCATED_EVENT,
    });
    // C1: no name (nor any other value of a service) in any log line of the call.
    expect(logLines.filter((line) => line.includes('Dịch vụ'))).toEqual([]);
  });

  it('R8-G3 500 services → 500 returned, no warning', async () => {
    await insertServices(500);
    const listed = await listServices(TEST_OWNER, { db: runtime });
    expect(listed).toHaveLength(500);
    expect(listed.map((s) => s.name)).toContain('Dịch vụ 0500');
    expect(truncatedEvents()).toEqual([]);
  });
});
