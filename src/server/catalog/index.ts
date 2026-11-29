// Public surface of the catalog service layer (plan F1 "Giao diện"). Server Actions import from
// here only. Every exported function is either a write op declared through defineWriteOp or listed
// in READ_OPS (checked by tests/integration/write-ops/vc14-registry.test.ts, T013b). Functional
// tasks (T015-T032) add their functions below.

export {
  createLocation,
  deleteLocation,
  getLocation,
  listLocations,
  setLocationActive,
  updateLocation,
} from './locations';
export type { LocationView } from './locations';
export type { CreateResult, DeleteResult, ReadContext, WriteResult } from './types';
export type {
  CreateLocationInput,
  DeleteLocationInput,
  GetLocationInput,
  SetLocationActiveInput,
  UpdateLocationInput,
} from './schemas/location';

/** Allowlist of exported read functions (no defineWriteOp). */
export const READ_OPS: readonly string[] = ['listLocations', 'getLocation'];

/** The only write ops without a version unit (QĐ-G2-1: creations). */
export const CREATE_OPS = ['createLocation', 'createService', 'createBarber'] as const;
