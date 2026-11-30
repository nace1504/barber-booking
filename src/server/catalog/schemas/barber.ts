// Input schemas of the barber functions (FR-004; A5, D11, GA-2; RP-3).
// Strict objects: an unknown key is rejected (NFR-002), so a `locationId` sent to renameBarber or
// a `locationIds` array sent to createBarber never reaches the database (FR-004 (3), A5). The
// display name goes through nameSchema (T008, the one normalization of names); every string has
// a raw limit before normalization (R6-2). No optional field anywhere (R7-3 has nothing to apply).
import { z } from 'zod';
import { NAME_MAX_LENGTH, nameSchema, RAW_MAX_LENGTH } from '../../../lib/normalize';
import { expectedVersionSchema } from '../version';

export const BARBER_MESSAGES = {
  idRequired: 'Thiếu mã thợ',
  idInvalid: 'Mã thợ không hợp lệ',
  // FR-004 (2): "không chọn cơ sở" (missing, null or empty field of the add-barber form).
  locationRequired: 'Chưa chọn cơ sở cho thợ',
  // Same case for the read functions (listBarbers): not about adding a barber.
  locationNotChosen: 'Chưa chọn cơ sở',
  locationInvalid: 'Mã cơ sở không hợp lệ',
  // FR-004 (2): "chọn cơ sở đang ngừng" (C3: says what to do).
  locationInactive: 'Cơ sở đang ngừng hoạt động, hãy kích hoạt lại cơ sở trước khi thêm thợ',
  // FR-006 (T020): same wording as LOCATION_MESSAGES.activeRequired and SERVICE_MESSAGES.
  activeRequired: 'Trạng thái hoạt động không hợp lệ',
} as const;

// Missing → "Thiếu mã thợ"; present but not a string or too long → "Mã thợ không hợp lệ".
// Shared by every schema that takes a barber id (schedule.ts).
export const barberIdSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined ? BARBER_MESSAGES.idRequired : BARBER_MESSAGES.idInvalid,
  })
  .max(RAW_MAX_LENGTH.id, { error: BARBER_MESSAGES.idInvalid });

// Missing, null or blank → `required`; not a string (an array of ids included) or too long →
// "Mã cơ sở không hợp lệ". A well-formed id that does not exist is a 404 later (step 3).
function locationIdSchema(required: string) {
  return z
    .string({
      error: (issue) =>
        issue.input === undefined || issue.input === null
          ? required
          : BARBER_MESSAGES.locationInvalid,
    })
    .max(RAW_MAX_LENGTH.id, { error: BARBER_MESSAGES.locationInvalid })
    .refine((value) => value.trim() !== '', { error: required });
}

/** GA-2: ≤ 50 characters after normalization, ≤ 200 UTF-16 units before (R6-2). */
const displayName = nameSchema(NAME_MAX_LENGTH.barber);

export const createBarberSchema = z.strictObject({
  locationId: locationIdSchema(BARBER_MESSAGES.locationRequired),
  displayName,
});

/** The location is not part of the input: a barber never changes location (A5). */
export const renameBarberSchema = z.strictObject({
  barberId: barberIdSchema,
  displayName,
  expectedVersion: expectedVersionSchema,
});

/** FR-006 (5)(6): the requested state. */
export const setBarberActiveSchema = z.strictObject({
  barberId: barberIdSchema,
  active: z.boolean({ error: BARBER_MESSAGES.activeRequired }),
  expectedVersion: expectedVersionSchema,
});

/** FR-007 (4): barber.version only (plan "Kiểm phiên bản"). */
export const deleteBarberSchema = z.strictObject({
  barberId: barberIdSchema,
  expectedVersion: expectedVersionSchema,
});

export const listBarbersSchema = z.strictObject({
  locationId: locationIdSchema(BARBER_MESSAGES.locationNotChosen),
});

export const getBarberSchema = z.strictObject({ barberId: barberIdSchema });

export type CreateBarberInput = z.input<typeof createBarberSchema>;
export type RenameBarberInput = z.input<typeof renameBarberSchema>;
export type SetBarberActiveInput = z.input<typeof setBarberActiveSchema>;
export type DeleteBarberInput = z.input<typeof deleteBarberSchema>;
export type ListBarbersInput = z.input<typeof listBarbersSchema>;
export type GetBarberInput = z.input<typeof getBarberSchema>;
