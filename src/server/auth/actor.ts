// Who is calling (plan F1 "Giao diện với F2", G-1). F2 replaces the development stub below with
// a session lookup; until then getActor() is a stub enabled only in development/test (GT-6, TM-06,
// NFR-008; owner review of T010: exact allowlist, never "!== production") and never in a
// `next build` output (R2-1: `next start` keeps an existing NODE_ENV, see build-mode.ts).
import { z } from 'zod';
import { devFlagsAllowed } from '../runtime-config';

export type Role = 'owner' | 'manager';

/** `locationId` is required for a manager (the one location they run) and null for the owner. */
export type Actor = {
  userId: string;
  displayName: string;
  role: Role;
  locationId: string | null;
};

/** Cookie read by the stub (set by /admin/dev-login, T035). */
export const DEV_ACTOR_COOKIE = 'dev_actor';

type Env = Readonly<Record<string, string | undefined>>;
type CookieReader = (name: string) => string | undefined | Promise<string | undefined>;

export type ActorSource = {
  /** Environment; default `process.env`. */
  env?: Env;
  /** Reads a request cookie; default: Next.js `cookies()` of the current request. */
  readCookie?: CookieReader;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const displayName = z.string().trim().min(1).max(100);
const userId = z.string().trim().min(1).max(100).optional();

const devActorSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('owner'), displayName, userId }),
  z.object({
    role: z.literal('manager'),
    displayName,
    locationId: z.string().regex(UUID_RE),
    userId,
  }),
]);

/**
 * True only when the code is not a `next build` output, NODE_ENV is exactly "development" or
 * "test", AND AUTH_DEV_STUB is exactly "1". In a production build this is always false.
 */
export function devStubEnabled(env: Env = process.env): boolean {
  // Order: build mode and the NODE_ENV allowlist first, then the flag. The cookie is read only
  // after all pass.
  if (!devFlagsAllowed(env)) return false;
  return env.AUTH_DEV_STUB === '1';
}

/**
 * Parses the `dev_actor` cookie: JSON, optionally URI-encoded,
 * `{ role, displayName, locationId? (manager), userId? }`. Malformed → null (not signed in).
 */
export function parseDevActor(raw: string | undefined): Actor | null {
  if (raw === undefined || raw === '') return null;
  let data: unknown;
  try {
    data = JSON.parse(raw.startsWith('{') ? raw : decodeURIComponent(raw));
  } catch {
    return null;
  }
  const parsed = devActorSchema.safeParse(data);
  if (!parsed.success) return null;
  const value = parsed.data;
  const locationId = value.role === 'manager' ? value.locationId.toLowerCase() : null;
  return {
    userId: value.userId ?? `dev:${value.role}:${locationId ?? 'all'}`,
    displayName: value.displayName,
    role: value.role,
    locationId,
  };
}

async function readRequestCookie(name: string): Promise<string | undefined> {
  // Loaded lazily: only reached in development/test with AUTH_DEV_STUB=1, inside a request.
  const { cookies } = await import('next/headers');
  return (await cookies()).get(name)?.value;
}

/**
 * The current actor, or null when not signed in. Development stub: null in a `next build` output
 * and unless NODE_ENV is exactly "development" or "test" and AUTH_DEV_STUB is exactly "1"; then
 * the `dev_actor` cookie decides. Startup check (TH-1): src/instrumentation.ts register() runs
 * assertSafeRuntimeConfig (nodejs runtime) and exits the process when AUTH_DEV_STUB is
 * declared in a production build (any NODE_ENV) or outside development/test. With `next start`
 * the port opens just before register() runs, but no request is answered before the process
 * exits (tests/smoke/th1-prod-start.mjs). This check here is the second layer.
 */
export async function getActor(source: ActorSource = {}): Promise<Actor | null> {
  if (!devStubEnabled(source.env ?? process.env)) return null;
  const read = source.readCookie ?? readRequestCookie;
  return parseDevActor(await read(DEV_ACTOR_COOKIE));
}
