// Server-internal entry of the catalog for F3/F4 (T030, review N1): the reads that take no actor
// and check no permission (plan "Giao diện": "nội bộ (F3/F4)"). Kept out of the admin barrel
// index.ts so that a Server Action importing the catalog does not see them next to the admin
// functions, and cannot pass ids from the client into them by mistake. Server Actions and routes
// must not import this file (B-49: lint/test guard at T035). The names are still listed in
// READ_OPS (index.ts) and checked by VC-14 (vc14-registry.test.ts).
export { computeAvailability, possibleStarts } from './availability';
export { eligibleBarbers } from './eligibility';
export { loadScheduleData, MAX_SCHEDULE_RANGE_DAYS } from './schedule-data';
export type { DayRange, Interval, ScheduleData } from './availability';
