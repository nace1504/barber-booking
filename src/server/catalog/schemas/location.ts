// Input schemas of the location functions (FR-001, FR-006, FR-007; GA-1, GA-2; RP-3).
// Strict objects: an unknown key (for example `active` sent to createLocation) is rejected
// (NFR-002). Names go through nameSchema (T008, the one normalization of names); phones through
// src/lib/phone.ts (GA-1). Values come out normalized, exactly as they are stored and compared.
import { z } from 'zod';
import {
  charLength,
  FREE_TEXT_MAX_LENGTH,
  NAME_MAX_LENGTH,
  nameSchema,
  normalizeFreeText,
  RAW_MAX_LENGTH,
} from '../../../lib/normalize';
import { isValidVnPhone, normalizePhone } from '../../../lib/phone';
import { expectedVersionSchema } from '../version';

/** GA-2: maximum length of a location address, in characters. */
export const ADDRESS_MAX_LENGTH = FREE_TEXT_MAX_LENGTH.address;

export const LOCATION_MESSAGES = {
  idRequired: 'Thiếu mã cơ sở',
  idInvalid: 'Mã cơ sở không hợp lệ',
  addressRequired: 'Địa chỉ không được để trống',
  addressTooLong: `Địa chỉ dài tối đa ${ADDRESS_MAX_LENGTH} ký tự`,
  addressInvalidCharacter: 'Địa chỉ chứa ký tự không hợp lệ (xuống dòng, tab hoặc ký tự ẩn)',
  phoneRequired: 'Số điện thoại không được để trống',
  phoneInvalid: 'Số điện thoại không hợp lệ',
  activeRequired: 'Trạng thái hoạt động không hợp lệ',
} as const;

// R6-2: raw limits (UTF-16 units, before any transform), see RAW_MAX_LENGTH.
// Missing → "Thiếu mã cơ sở"; present but not a string → "Mã cơ sở không hợp lệ" (R6-G8).
// Shared by every schema that takes a location id (schedule.ts).
export const locationIdSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined ? LOCATION_MESSAGES.idRequired : LOCATION_MESSAGES.idInvalid,
  })
  .max(RAW_MAX_LENGTH.id, { error: LOCATION_MESSAGES.idInvalid });

/**
 * Free text (R6-1, normalizeFreeText without line breaks): NFC, leading/trailing White_Space
 * stripped, no Cc/Cf/Cs/Zl/Zp anywhere; required, ≤ 200 characters.
 */
const address = z
  .string({ error: LOCATION_MESSAGES.addressRequired })
  .max(RAW_MAX_LENGTH.address, { error: LOCATION_MESSAGES.addressTooLong })
  .transform((raw, ctx) => {
    const result = normalizeFreeText(raw);
    if (!result.ok) {
      ctx.addIssue({ code: 'custom', message: LOCATION_MESSAGES.addressInvalidCharacter });
      return z.NEVER;
    }
    if (result.value === null) {
      ctx.addIssue({ code: 'custom', message: LOCATION_MESSAGES.addressRequired });
      return z.NEVER;
    }
    if (charLength(result.value) > ADDRESS_MAX_LENGTH) {
      ctx.addIssue({ code: 'custom', message: LOCATION_MESSAGES.addressTooLong });
      return z.NEVER;
    }
    return result.value;
  });

/** GA-1: spaces, dots, hyphens removed, +84/84 → 0; stored in that normalized form. */
const phone = z
  .string({ error: LOCATION_MESSAGES.phoneRequired })
  .max(RAW_MAX_LENGTH.phone, { error: LOCATION_MESSAGES.phoneInvalid })
  .transform((raw, ctx) => {
    if (raw.trim() === '') {
      ctx.addIssue({ code: 'custom', message: LOCATION_MESSAGES.phoneRequired });
      return z.NEVER;
    }
    const value = normalizePhone(raw.trim());
    if (!isValidVnPhone(value)) {
      ctx.addIssue({ code: 'custom', message: LOCATION_MESSAGES.phoneInvalid });
      return z.NEVER;
    }
    return value;
  });

const name = nameSchema(NAME_MAX_LENGTH.location);

export const createLocationSchema = z.strictObject({ name, address, phone });

export const updateLocationSchema = z.strictObject({
  locationId: locationIdSchema,
  name,
  address,
  phone,
  expectedVersion: expectedVersionSchema,
});

export const setLocationActiveSchema = z.strictObject({
  locationId: locationIdSchema,
  active: z.boolean({ error: LOCATION_MESSAGES.activeRequired }),
  expectedVersion: expectedVersionSchema,
});

export const deleteLocationSchema = z.strictObject({
  locationId: locationIdSchema,
  expectedVersion: expectedVersionSchema,
});

export const getLocationSchema = z.strictObject({ locationId: locationIdSchema });

export type CreateLocationInput = z.input<typeof createLocationSchema>;
export type UpdateLocationInput = z.input<typeof updateLocationSchema>;
export type SetLocationActiveInput = z.input<typeof setLocationActiveSchema>;
export type DeleteLocationInput = z.input<typeof deleteLocationSchema>;
export type GetLocationInput = z.input<typeof getLocationSchema>;
