// Registry of write operations (VC-14, QĐ-G2-1, TM-30). Every write function of the service layer
// is declared through defineWriteOp so that the test tables (tests/integration/write-ops/) can
// check each one for version handling, permissions and locking (T013, T013b, T033).
import { ACTION_RULES, type Action } from '../auth/authorize';
import { isProductionBuild } from '../build-mode';

/** Version unit a write function checks and bumps (plan "Kiểm phiên bản"); null for creations. */
export type VersionUnit =
  | 'location.version'
  | 'location.schedule_version'
  | 'service.version'
  | 'barber.version'
  | 'barber.services_version'
  | 'barber.schedule_version';

export const VERSION_UNITS: readonly VersionUnit[] = [
  'location.version',
  'location.schedule_version',
  'service.version',
  'barber.version',
  'barber.services_version',
  'barber.schedule_version',
];

/**
 * - create: new entity, no version (createLocation, createService, createBarber).
 * - update: edit fields (updateLocation, updateService, renameBarber, update*Closure/TimeOff).
 * - setActive: deactivate / reactivate.
 * - replace: replace a whole set (setBarberServices, saveTemplateDay, saveException,
 *   setOpeningHours).
 * - add / delete: add or remove a row (closures, time off, exceptions) or delete an entity.
 */
export type WriteOpKind = 'create' | 'update' | 'setActive' | 'replace' | 'add' | 'delete';

export const WRITE_OP_KINDS: readonly WriteOpKind[] = [
  'create',
  'update',
  'setActive',
  'replace',
  'add',
  'delete',
];

export type WriteOpMeta = {
  /** Exported function name, e.g. "saveTemplateDay"; also the `op` of test hooks. */
  name: string;
  /** Permission action checked by authorize() (matrix D1). */
  action: Action;
  versionUnit: VersionUnit | null;
  kind: WriteOpKind;
};

/** Any async function (`never[]` parameters accept every parameter list). */
type AnyFn = (...args: never[]) => Promise<unknown>;

/** A write function carrying its metadata. */
export type WriteOp<F extends AnyFn = AnyFn> = F & { readonly writeOp: Readonly<WriteOpMeta> };

export class WriteOpDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WriteOpDefinitionError';
  }
}

function validate(meta: WriteOpMeta): void {
  const where = `defineWriteOp(${JSON.stringify(meta.name)})`;
  if (!/^[a-z][A-Za-z0-9]*$/.test(meta.name)) {
    throw new WriteOpDefinitionError(`${where}: name must be a camelCase function name`);
  }
  if (!Object.hasOwn(ACTION_RULES, meta.action)) {
    throw new WriteOpDefinitionError(`${where}: unknown action ${JSON.stringify(meta.action)}`);
  }
  if (!WRITE_OP_KINDS.includes(meta.kind)) {
    throw new WriteOpDefinitionError(`${where}: unknown kind ${JSON.stringify(meta.kind)}`);
  }
  if (meta.versionUnit !== null && !VERSION_UNITS.includes(meta.versionUnit)) {
    throw new WriteOpDefinitionError(`${where}: unknown version unit`);
  }
  // QĐ-G2-1: only creations have no version unit.
  if ((meta.kind === 'create') !== (meta.versionUnit === null)) {
    throw new WriteOpDefinitionError(
      `${where}: versionUnit must be null exactly when kind is "create"`,
    );
  }
}

export type WriteOpRegistryOptions = {
  /**
   * Accept a second definition of a name with identical metadata (`next dev` HMR re-evaluates a
   * module and so calls define() again for the same op). Default false: any duplicate throws.
   */
  allowIdenticalRedefinition?: boolean;
};

export type WriteOpRegistry = {
  define<F extends AnyFn>(meta: WriteOpMeta, fn: F): WriteOp<F>;
  /** Metadata of every defined op, in definition order. */
  list(): readonly Readonly<WriteOpMeta>[];
  get(name: string): Readonly<WriteOpMeta> | undefined;
};

const META_FIELDS = ['action', 'versionUnit', 'kind'] as const;

/** Attaches the metadata as a read-only, non-configurable property (review R2-4). */
function attach<F extends AnyFn>(fn: F, meta: Readonly<WriteOpMeta>): WriteOp<F> {
  if (Object.hasOwn(fn, 'writeOp')) {
    throw new WriteOpDefinitionError(
      `defineWriteOp(${JSON.stringify(meta.name)}): the function is already a defined write op`,
    );
  }
  Object.defineProperty(fn, 'writeOp', {
    value: meta,
    writable: false,
    configurable: false,
    enumerable: true,
  });
  return fn as WriteOp<F>;
}

/**
 * A separate registry (unit tests); the application uses the default one via defineWriteOp.
 *
 * A second definition of a name throws, naming the op (and the fields that differ, if any).
 * Only with `allowIdenticalRedefinition` (the application registry in development, for HMR) is a
 * second definition with identical metadata accepted: the new function is returned (so the
 * reloaded code runs) carrying the metadata object already registered, so writeOpMeta() and
 * list() are unchanged. Different metadata always throws.
 */
export function createWriteOpRegistry(options: WriteOpRegistryOptions = {}): WriteOpRegistry {
  const allowIdentical = options.allowIdenticalRedefinition === true;
  const byName = new Map<string, Readonly<WriteOpMeta>>();
  return {
    define(meta, fn) {
      validate(meta);
      const existing = byName.get(meta.name);
      if (existing) {
        const differing = META_FIELDS.filter((field) => existing[field] !== meta[field]);
        if (differing.length > 0) {
          throw new WriteOpDefinitionError(
            `defineWriteOp(${JSON.stringify(meta.name)}): duplicate write op name with different ` +
              `metadata (${differing.join(', ')})`,
          );
        }
        if (!allowIdentical) {
          throw new WriteOpDefinitionError(
            `defineWriteOp(${JSON.stringify(meta.name)}): duplicate write op name`,
          );
        }
        return attach(fn, existing);
      }
      const frozen = Object.freeze({ ...meta });
      byName.set(meta.name, frozen);
      return attach(fn, frozen);
    },
    list: () => [...byName.values()],
    get: (name) => byName.get(name),
  };
}

/**
 * The application registry. Identical redefinition is accepted only outside a production build
 * and when NODE_ENV is exactly "development" (`next dev` HMR); in test, in production and in any
 * `next build` output (whatever NODE_ENV is at run time) a duplicate name throws (R2-4, R3-G4).
 * `process.env.NODE_ENV` is written literally so that `next build` replaces it with
 * "production" (see src/server/build-mode.ts); isProductionBuild() pins the same rule by test.
 */
const registry = createWriteOpRegistry({
  allowIdenticalRedefinition: !isProductionBuild() && process.env.NODE_ENV === 'development',
});

/**
 * Declares a write function of the service layer; rejects invalid metadata and a duplicate name
 * (identical redefinition is accepted only in development, for HMR; see the registry above).
 */
export function defineWriteOp<F extends AnyFn>(meta: WriteOpMeta, fn: F): WriteOp<F> {
  return registry.define(meta, fn);
}

/** Every write op defined so far through defineWriteOp. */
export function listWriteOps(): readonly Readonly<WriteOpMeta>[] {
  return registry.list();
}

/** Metadata of a function declared through defineWriteOp, else undefined. */
export function writeOpMeta(value: unknown): Readonly<WriteOpMeta> | undefined {
  if (typeof value !== 'function') return undefined;
  const meta = (value as { writeOp?: unknown }).writeOp;
  if (typeof meta !== 'object' || meta === null) return undefined;
  const name = (meta as { name?: unknown }).name;
  return typeof name === 'string' && registry.get(name) === meta
    ? (meta as Readonly<WriteOpMeta>)
    : undefined;
}
