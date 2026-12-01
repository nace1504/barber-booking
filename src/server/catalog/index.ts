// Public surface of the catalog service layer (plan F1 "Giao diện"). Server Actions import from
// here only. Functions are defined in their area module (locations.ts, ...) and re-exported below
// by the functional task that adds them (T015-T032). Every exported function is either a write op
// declared through defineWriteOp or named in READ_OPS; the other exports are the READ_OPS and
// CREATE_OPS lists and types (checked by tests/integration/write-ops/vc14-registry.test.ts).

export { setBarberServices } from './assignments';
export { computeAvailability, possibleStarts } from './availability';
export {
  createBarber,
  deleteBarber,
  getBarber,
  listBarbers,
  renameBarber,
  setBarberActive,
} from './barbers';
export {
  addBarberTimeOff,
  addLocationClosure,
  deleteBarberTimeOff,
  deleteLocationClosure,
  updateBarberTimeOff,
  updateLocationClosure,
} from './closures';
export { eligibleBarbers } from './eligibility';
export {
  createLocation,
  deleteLocation,
  getLocation,
  listLocations,
  setLocationActive,
  updateLocation,
} from './locations';
export { setOpeningHours } from './opening-hours';
export { loadScheduleData } from './schedule-data';
export {
  createService,
  deleteService,
  listServiceAudit,
  listServices,
  setServiceActive,
  updateService,
} from './services';
export { deleteException, saveException, saveTemplateDay } from './shifts';
export type { DayRange, Interval, ScheduleData } from './availability';
export type { BarberView } from './barbers';
export type { LocationView } from './locations';
export type { ServiceAuditEntryView, ServiceView } from './services';
export type { CreateResult, DeleteResult, ReadContext, WriteResult } from './types';
export type { SetBarberServicesInput } from './schemas/assignment';
export type {
  AddBarberTimeOffInput,
  AddLocationClosureInput,
  DeleteBarberTimeOffInput,
  DeleteLocationClosureInput,
  UpdateBarberTimeOffInput,
  UpdateLocationClosureInput,
} from './schemas/closure';
export type {
  CreateBarberInput,
  DeleteBarberInput,
  GetBarberInput,
  ListBarbersInput,
  RenameBarberInput,
  SetBarberActiveInput,
} from './schemas/barber';
export type {
  CreateLocationInput,
  DeleteLocationInput,
  GetLocationInput,
  SetLocationActiveInput,
  UpdateLocationInput,
} from './schemas/location';
export type {
  DeleteExceptionInput,
  SaveExceptionInput,
  SaveTemplateDayInput,
  SetOpeningHoursInput,
} from './schemas/schedule';
export type {
  CreateServiceInput,
  DeleteServiceInput,
  ListServiceAuditInput,
  SetServiceActiveInput,
  UpdateServiceInput,
} from './schemas/service';

/**
 * Allowlist of exported read functions (no defineWriteOp). The last four (T029, T030) are internal
 * to the server for F3/F4: no actor, no permission check (plan "Giao diện"); their rows in
 * read-cases.ts have scope 'internal'.
 */
export const READ_OPS: readonly string[] = [
  'listLocations',
  'getLocation',
  'listServices',
  'listServiceAudit',
  'listBarbers',
  'getBarber',
  'loadScheduleData',
  'eligibleBarbers',
  'computeAvailability',
  'possibleStarts',
];

/** The only write ops without a version unit (QĐ-G2-1: creations). */
export const CREATE_OPS = ['createLocation', 'createService', 'createBarber'] as const;
