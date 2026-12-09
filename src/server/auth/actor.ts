// Who is calling (plan F1 "Giao diện với F2", G-1). F2 replaces the development stub below with
// a session lookup; until then getActor() is a stub enabled only in development/test (GT-6, TM-06,
// NFR-008; owner review of T010: exact allowlist, never "!== production") and never in a
// `next build` output (R2-1: `next start` keeps an existing NODE_ENV, see build-mode.ts).
import { createHash } from 'node:crypto';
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
// T035a: `service_audit.actor_user_id` is `uuid NOT NULL`, so a given userId must be a UUID; any
// other value rejects the whole cookie (not signed in) instead of being replaced silently.
const userId = z.string().regex(UUID_RE).optional();

/** userId of the stub owner when the cookie carries none (T035a). */
export const DEV_OWNER_USER_ID = '00000000-0000-4000-8000-00000000d001';

/** Namespace of the stub manager userIds derived from their location (UUID v5, T035a). */
export const DEV_MANAGER_NAMESPACE = '6f1b5c2e-3d4a-4e8f-9b7c-0a1d2e3f4a5b';

/**
 * Name-based UUID version 5 (RFC 9562: SHA-1 of the namespace bytes then the UTF-8 name, version
 * and variant bits set). `namespace` must be a UUID.
 */
export function uuidV5(namespace: string, name: string): string {
  const hash = createHash('sha1')
    .update(Buffer.from(namespace.replace(/-/g, ''), 'hex'))
    .update(name, 'utf8')
    .digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Fixed userId of a stub actor without one: a constant for the owner, derived per location. */
function defaultDevUserId(locationId: string | null): string {
  return locationId === null ? DEV_OWNER_USER_ID : uuidV5(DEV_MANAGER_NAMESPACE, locationId);
}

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
 * `{ role, displayName, locationId? (manager), userId? (UUID) }`. Malformed, or a userId that is
 * not a UUID → null (not signed in). Without userId: DEV_OWNER_USER_ID for the owner, a UUID v5
 * of the location for a manager (the same location always gives the same userId).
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
    userId: value.userId?.toLowerCase() ?? defaultDevUserId(locationId),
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
