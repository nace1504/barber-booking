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
  // FR-004 (2): "không chọn cơ sở" (missing or empty field of the form).
  locationRequired: 'Chưa chọn cơ sở cho thợ',
  locationInvalid: 'Mã cơ sở không hợp lệ',
  // FR-004 (2): "chọn cơ sở đang ngừng".
  locationInactive: 'Cơ sở đang ngừng hoạt động, không thể thêm thợ',
} as const;

// Missing → "Thiếu mã thợ"; present but not a string or too long → "Mã thợ không hợp lệ".
const barberId = z
  .string({
    error: (issue) =>
      issue.input === undefined ? BARBER_MESSAGES.idRequired : BARBER_MESSAGES.idInvalid,
  })
  .max(RAW_MAX_LENGTH.id, { error: BARBER_MESSAGES.idInvalid });

// Missing or blank → "Chưa chọn cơ sở cho thợ"; not a string (an array of ids included) or too
// long → "Mã cơ sở không hợp lệ". A well-formed id that does not exist is a 404 later (step 3).
const locationId = z
  .string({
    error: (issue) =>
      issue.input === undefined
        ? BARBER_MESSAGES.locationRequired
        : BARBER_MESSAGES.locationInvalid,
  })
  .max(RAW_MAX_LENGTH.id, { error: BARBER_MESSAGES.locationInvalid })
  .refine((value) => value.trim() !== '', { error: BARBER_MESSAGES.locationRequired });

/** GA-2: ≤ 50 characters after normalization, ≤ 200 UTF-16 units before (R6-2). */
const displayName = nameSchema(NAME_MAX_LENGTH.barber);

export const createBarberSchema = z.strictObject({ locationId, displayName });

/** The location is not part of the input: a barber never changes location (A5). */
export const renameBarberSchema = z.strictObject({
  barberId,
  displayName,
  expectedVersion: expectedVersionSchema,
});

export const listBarbersSchema = z.strictObject({ locationId });

export const getBarberSchema = z.strictObject({ barberId });

export type CreateBarberInput = z.input<typeof createBarberSchema>;
export type RenameBarberInput = z.input<typeof renameBarberSchema>;
export type ListBarbersInput = z.input<typeof listBarbersSchema>;
export type GetBarberInput = z.input<typeof getBarberSchema>;
