// Public surface of the catalog service layer (plan F1 "Giao diện"). Server Actions import from
// here only. Functions are defined in their area module (locations.ts, ...) and re-exported below
// by the functional task that adds them (T015-T032). Every exported function is either a write op
// declared through defineWriteOp or named in READ_OPS; the other exports are the READ_OPS and
// CREATE_OPS lists and types (checked by tests/integration/write-ops/vc14-registry.test.ts).

export { setBarberServices } from './assignments';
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
export {
  createLocation,
  deleteLocation,
  getLocation,
  listLocations,
  setLocationActive,
  updateLocation,
} from './locations';
export { setOpeningHours } from './opening-hours';
export { publicCatalog } from './public-read';
export {
  createService,
  deleteService,
  listServiceAudit,
  listServices,
  setServiceActive,
  updateService,
} from './services';
export { deleteException, saveException, saveTemplateDay } from './shifts';
export { getWeekSchedule } from './week-schedule';
export type { BarberView } from './barbers';
export type { LocationView } from './locations';
export type { PublicBarber, PublicLocation, PublicService } from './public-read';
export type { ServiceAuditEntryView, ServiceView } from './services';
export type {
  WeekBarber,
  WeekBarberDay,
  WeekLocationDay,
  WeekSchedule,
  WeekShift,
} from './week-schedule';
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
  GetWeekScheduleInput,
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
 * Allowlist of exported read functions (no defineWriteOp). getWeekSchedule (T032) is an admin read
 * like the first six (actor, matrix D1). publicCatalog (T031) is the customer
 * read: no actor, allowlisted DTO (row scope 'public' in read-cases.ts). The last four (T029,
 * T030) are internal to the server for F3/F4: no actor, no permission check (plan "Giao diện").
 * They are exported by internal.ts, not by this barrel; their rows in read-cases.ts have scope
 * 'internal'.
 */
export const READ_OPS: readonly string[] = [
  'listLocations',
  'getLocation',
  'listServices',
  'listServiceAudit',
  'listBarbers',
  'getBarber',
  'getWeekSchedule',
  'publicCatalog',
  'loadScheduleData',
  'eligibleBarbers',
  'computeAvailability',
  'possibleStarts',
];

/** The only write ops without a version unit (QĐ-G2-1: creations). */
export const CREATE_OPS = ['createLocation', 'createService', 'createBarber'] as const;
