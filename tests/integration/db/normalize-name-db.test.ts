// T008: every name accepted by normalizeName passes the name CHECK of the database
// (`~ '^\S(.*\S)?$'` on location.name, service.name, barber.display_name).
import { describe, expect, it } from 'vitest';
import { normalizeName } from '../../../src/lib/normalize';
import { useFreshDb } from '../helpers/db';

const db = useFreshDb();

class Rollback extends Error {}

/**
 * Code points that matter for the rule (White_Space, Cc, Cf, lone surrogates Cs, private use Co),
 * plus a spread sample of the rest of Unicode. String.fromCodePoint of U+D800-U+DFFF yields a
 * lone surrogate, which normalizeName must reject.
 */
function candidateCodePoints(): number[] {
  const special = /[\p{White_Space}\p{Cc}\p{Cf}\p{Cs}\p{Co}]/u;
  const points: number[] = [];
  for (let cp = 0; cp <= 0x10ffff; cp += 1) {
    if (special.test(String.fromCodePoint(cp)) || cp % 251 === 0) points.push(cp);
  }
  return points;
}

const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/u;

describe('normalizeName vs database CHECK', () => {
  it('T008 every value accepted by normalizeName satisfies the name CHECK of location, service and barber', async () => {
    const accepted: string[] = [];
    let rejected = 0;
    candidateCodePoints().forEach((cp, i) => {
      const ch = String.fromCodePoint(cp);
      for (const raw of [`${ch}Tên ${i}${ch}`, `Tên${ch}${i}`, `${ch}${i}`, `${i}${ch}`]) {
        const result = normalizeName(raw);
        if (result.ok) accepted.push(result.value);
        else rejected += 1;
      }
    });
    // The sample really exercises both branches.
    expect(accepted.length).toBeGreaterThan(1000);
    expect(rejected).toBeGreaterThan(500);
    // No accepted value carries a Cc, Cf, lone surrogate or private-use character.
    expect(accepted.filter((v) => FORBIDDEN.test(v))).toEqual([]);
    const unique = [...new Set(accepted)];

    const sql = db().client('runtime', { sessionLockTimeout: true }).sql;
    await expect(
      sql.begin(async (tx) => {
        const [loc] = await tx`
          INSERT INTO location (name, address, phone)
          SELECT v, '1 Lê Lợi', '0281234567' FROM unnest(${unique}::text[]) AS v
          RETURNING id`;
        await tx`
          INSERT INTO service (name, duration_min, price_vnd)
          SELECT v, 30, 100000 FROM unnest(${unique}::text[]) AS v`;
        await tx`
          INSERT INTO barber (location_id, display_name)
          SELECT ${String(loc!.id)}, v FROM unnest(${unique}::text[]) AS v`;
        const [counts] = await tx`
          SELECT (SELECT count(*) FROM location)::int AS l, (SELECT count(*) FROM service)::int AS s,
                 (SELECT count(*) FROM barber)::int AS b`;
        expect(counts).toEqual({ l: unique.length, s: unique.length, b: unique.length });
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
  });
});
