// Input schemas of the service functions (FR-002, FR-003; D3, D14, GA-2, GA-4; RP-3).
// Strict objects: an unknown key (for example `active`, or an actor field) is rejected (NFR-002,
// TM-10). Names go through nameSchema (T008); the description through normalizeFreeText with line
// breaks allowed (R6-1); every string has a raw limit before normalization (R6-2). Duration and
// price are JSON numbers: strings ("abc", "từ 200000", "100000"), decimals and empty values are
// rejected here; turning form fields into numbers is the job of the Server Action (T035, T037).
import { z } from 'zod';
import {
  charLength,
  FREE_TEXT_MAX_LENGTH,
  NAME_MAX_LENGTH,
  nameSchema,
  normalizeFreeText,
  RAW_MAX_LENGTH,
} from '../../../lib/normalize';
import { expectedVersionSchema } from '../version';

/** GA-2: maximum length of a service description, in characters. */
export const DESCRIPTION_MAX_LENGTH = FREE_TEXT_MAX_LENGTH.description;
/** D3: allowed durations, in minutes. */
export const DURATION_MIN = 30;
export const DURATION_MAX = 240;
export const DURATION_STEP = 30;
/** GA-4: the price column is a Postgres integer. */
export const PRICE_MAX_VND = 2_147_483_647;

export const SERVICE_MESSAGES = {
  idRequired: 'Thiếu mã dịch vụ',
  idInvalid: 'Mã dịch vụ không hợp lệ',
  descriptionInvalid: 'Mô tả không hợp lệ',
  // R7-3 (a): an edit without the description key would silently erase it.
  descriptionRequired: 'Thiếu trường mô tả (gửi rỗng nếu không có mô tả)',
  descriptionTooLong: `Mô tả dài tối đa ${DESCRIPTION_MAX_LENGTH} ký tự`,
  descriptionInvalidCharacter: 'Mô tả chứa ký tự không hợp lệ (tab hoặc ký tự ẩn)',
  // FR-002 (4): "thời lượng phải là bội số 30 phút, từ 30 đến 240".
  durationInvalid: 'Thời lượng phải là bội số 30 phút, từ 30 đến 240 phút',
  // FR-002 (6), D14: a fixed positive whole number of đồng, no 0, no "từ ...".
  priceInvalid: 'Giá phải là số nguyên dương (đồng), không có phần lẻ',
  // GA-4.
  priceTooHigh: 'Giá tối đa 2.147.483.647 đ',
} as const;

// Missing → "Thiếu mã dịch vụ"; present but not a string or too long → "Mã dịch vụ không hợp lệ".
const serviceId = z
  .string({
    error: (issue) =>
      issue.input === undefined ? SERVICE_MESSAGES.idRequired : SERVICE_MESSAGES.idInvalid,
  })
  .max(RAW_MAX_LENGTH.id, { error: SERVICE_MESSAGES.idInvalid });

const name = nameSchema(NAME_MAX_LENGTH.service);

/**
 * Description text (FR-002 "mô tả ngắn, không bắt buộc"): empty or white space only → null
 * (VC-13 (a): "" equals a stored NULL). Free text with line breaks (R6-1): CRLF → LF, LF kept,
 * lone CR and other control/format/separator characters rejected; ≤ 500 characters after
 * normalization (GA-2), ≤ 2000 UTF-16 units before (R6-2).
 */
const descriptionText = z
  .string({
    error: (issue) =>
      issue.input === undefined
        ? SERVICE_MESSAGES.descriptionRequired
        : SERVICE_MESSAGES.descriptionInvalid,
  })
  .max(RAW_MAX_LENGTH.description, { error: SERVICE_MESSAGES.descriptionTooLong })
  .transform((raw, ctx) => {
    const result = normalizeFreeText(raw, { allowNewlines: true });
    if (!result.ok) {
      ctx.addIssue({ code: 'custom', message: SERVICE_MESSAGES.descriptionInvalidCharacter });
      return z.NEVER;
    }
    if (result.value !== null && charLength(result.value) > DESCRIPTION_MAX_LENGTH) {
      ctx.addIssue({ code: 'custom', message: SERVICE_MESSAGES.descriptionTooLong });
      return z.NEVER;
    }
    return result.value;
  });

/** createService: the key may be missing; missing, null, "" and blank → null. */
const description = descriptionText.nullish().transform((value) => value ?? null);

/**
 * updateService (R7-3 (a)): the key is required (missing → 422 "Thiếu trường mô tả") so that an
 * edit never erases the description by leaving it out; null, "" and blank → null (stored NULL).
 */
const editedDescription = descriptionText.nullable().transform((value) => value ?? null);

/** D3: 30, 60, ..., 240 minutes. */
const durationMin = z
  .number({ error: SERVICE_MESSAGES.durationInvalid })
  .int({ error: SERVICE_MESSAGES.durationInvalid })
  .min(DURATION_MIN, { error: SERVICE_MESSAGES.durationInvalid })
  .max(DURATION_MAX, { error: SERVICE_MESSAGES.durationInvalid })
  .multipleOf(DURATION_STEP, { error: SERVICE_MESSAGES.durationInvalid });

/** D14, GA-4: integer 1..2147483647 đồng. */
const priceVnd = z
  .number({ error: SERVICE_MESSAGES.priceInvalid })
  .int({ error: SERVICE_MESSAGES.priceInvalid })
  .min(1, { error: SERVICE_MESSAGES.priceInvalid })
  .max(PRICE_MAX_VND, { error: SERVICE_MESSAGES.priceTooHigh });

export const createServiceSchema = z.strictObject({ name, description, durationMin, priceVnd });

/** All fields are sent on every edit, the description key included (R7-3 (a)). */
export const updateServiceSchema = z.strictObject({
  serviceId,
  name,
  description: editedDescription,
  durationMin,
  priceVnd,
  expectedVersion: expectedVersionSchema,
});

export type CreateServiceInput = z.input<typeof createServiceSchema>;
export type UpdateServiceInput = z.input<typeof updateServiceSchema>;
/** Normalized fields of a service, exactly as stored and compared (VC-13). */
export type ServiceFields = z.output<typeof createServiceSchema>;
