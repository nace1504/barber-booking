// Steps 3 → 4 of the write protocol (plan F1, QĐ-G2-2): find the target and its location in the
// database, 404 when it does not exist, and only then check permissions (403).
import { AppError } from '../errors';
import type { Actor } from './actor';
import { authorize, requireActor } from './authorize';

/** Kinds of targets the service layer resolves. */
export type TargetKind = 'location' | 'barber' | 'service' | 'locationClosure' | 'barberTimeOff';

type Row = { location_id: string | null };
type SqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<readonly Row[]>;

/** Anything with a postgres.js tagged-template `sql`: a write `Tx` or a `DbClient`. */
export type Queryable = { sql: unknown };

export type ResolvedTarget = {
  kind: TargetKind;
  id: string;
  /** Location of the target; null for chain-wide targets (services). */
  locationId: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function lookup(q: Queryable, kind: TargetKind, id: string): Promise<Row | undefined> {
  const sql = q.sql as SqlTag;
  switch (kind) {
    case 'location':
      return (await sql`SELECT id AS location_id FROM location WHERE id = ${id}`)[0];
    case 'barber':
      return (await sql`SELECT location_id FROM barber WHERE id = ${id}`)[0];
    case 'service':
      return (await sql`SELECT NULL::uuid AS location_id FROM service WHERE id = ${id}`)[0];
    case 'locationClosure':
      return (await sql`SELECT location_id FROM location_closure WHERE id = ${id}`)[0];
    case 'barberTimeOff':
      return (
        await sql`
          SELECT b.location_id FROM barber_time_off t JOIN barber b ON b.id = t.barber_id
          WHERE t.id = ${id}`
      )[0];
  }
}

/**
 * Returns the target and its location, read from the database. Not found, or an id that is not a
 * UUID (it could never exist; also avoids a raw 22P02) → NOT_FOUND. Does not check permissions
 * and does not require an actor, so it is private to this module (review R2-G2): called directly,
 * it would let a signed-out caller tell existing ids from missing ones (404 vs 401). The service
 * layer uses resolveAndAuthorize.
 */
async function resolveTarget(q: Queryable, kind: TargetKind, id: string): Promise<ResolvedTarget> {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new AppError('NOT_FOUND');
  const normalized = id.toLowerCase();
  const row = await lookup(q, kind, normalized);
  if (!row) throw new AppError('NOT_FOUND');
  return { kind, id: normalized, locationId: row.location_id ?? null };
}

/**
 * Step 1, then QĐ-G2-2: a missing actor → UNAUTHENTICATED (401) before any query, so a signed-out
 * caller cannot probe which ids exist (review N1; callers also call requireActor before
 * validating input). Then resolve first (404) and only then authorize (403).
 */
export async function resolveAndAuthorize(
  q: Queryable,
  actor: Actor | null,
  action: string,
  kind: TargetKind,
  id: string,
): Promise<ResolvedTarget> {
  const who = requireActor(actor);
  const target = await resolveTarget(q, kind, id);
  authorize(who, action, target.locationId);
  return target;
}
