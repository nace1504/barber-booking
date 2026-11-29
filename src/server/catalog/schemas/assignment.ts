// Input schema of setBarberServices (FR-005; RP-3). Strict object: an unknown key is rejected
// (NFR-002). `serviceIds` is the whole new set of the barber (plan "Kiểm phiên bản",
// barber.services_version); it is required (R7-3: a missing key would silently clear the set) and
// may be empty (clears every assignment). Every id has the raw id limit (R6-2); the number of ids
// is bounded by LIST_SERVICES_LIMIT (R7-G3: the assignment form lists at most that many
// services). Duplicates are accepted and removed by the function (T021); an id that is not a UUID
// or does not exist is a 404 later (C2), like every other id.
import { z } from 'zod';
import { RAW_MAX_LENGTH } from '../../../lib/normalize';
import { LIST_SERVICES_LIMIT } from '../services';
import { expectedVersionSchema } from '../version';
import { BARBER_MESSAGES } from './barber';

export const ASSIGNMENT_MESSAGES = {
  // R7-3: the key is required; an empty list is the way to clear every assignment.
  servicesRequired: 'Thiếu danh sách dịch vụ (gửi danh sách rỗng nếu thợ không làm dịch vụ nào)',
  servicesInvalid: 'Danh sách dịch vụ không hợp lệ',
  servicesTooMany: `Chỉ gán được tối đa ${LIST_SERVICES_LIMIT} dịch vụ cho một thợ`,
  // FR-005 (3), FR-006: only a newly added service is checked (C3: says what to do).
  serviceInactive: (names: readonly string[]) =>
    `Dịch vụ đang ngừng hoạt động: ${names.map((n) => `"${n}"`).join(', ')}. ` +
    'Hãy kích hoạt lại dịch vụ trước khi gán cho thợ',
} as const;

const barberId = z
  .string({
    error: (issue) =>
      issue.input === undefined ? BARBER_MESSAGES.idRequired : BARBER_MESSAGES.idInvalid,
  })
  .max(RAW_MAX_LENGTH.id, { error: BARBER_MESSAGES.idInvalid });

const serviceIds = z
  .array(
    z
      .string({ error: ASSIGNMENT_MESSAGES.servicesInvalid })
      .max(RAW_MAX_LENGTH.id, { error: ASSIGNMENT_MESSAGES.servicesInvalid }),
    {
      error: (issue) =>
        issue.input === undefined
          ? ASSIGNMENT_MESSAGES.servicesRequired
          : ASSIGNMENT_MESSAGES.servicesInvalid,
    },
  )
  .max(LIST_SERVICES_LIMIT, { error: ASSIGNMENT_MESSAGES.servicesTooMany });

/** FR-005: the whole set of services of a barber, checked against barber.services_version. */
export const setBarberServicesSchema = z.strictObject({
  barberId,
  serviceIds,
  expectedVersion: expectedVersionSchema,
});

export type SetBarberServicesInput = z.input<typeof setBarberServicesSchema>;
