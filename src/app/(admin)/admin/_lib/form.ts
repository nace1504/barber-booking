// FormData → service input for admin Server Actions (T035a). The result is a plain object built
// from the submitted fields only, so the zod `.strict()` schemas of the service layer see every
// unknown key (e.g. an extra `locationId` → 422) and B-16 (input read before validation) does not
// arise: no getter, no Proxy.
import { AppError } from '@/server/errors';

/** Keys that Next.js adds to a form posted to a Server Action (`$ACTION_ID_…`, `$ACTION_REF_…`). */
const NEXT_ACTION_KEY = /^\$ACTION_/;

/** A positive integer written in decimal without leading zero or sign. */
const VERSION_DIGITS = /^[1-9][0-9]*$/;

/**
 * Converts submitted fields into an input object:
 * - keeps every key except the internal `$ACTION_…` keys of Next.js;
 * - a key sent twice → 422 VALIDATION_ERROR (the default message);
 * - `expectedVersion` made of digits (`/^[1-9][0-9]*$/`) becomes a number; any other value is kept
 *   as is, so that parseExpectedVersion answers 400 VERSION_REQUIRED.
 * Values stay strings (or File); the service schemas parse them.
 */
export function formToInput(form: FormData): Record<string, unknown> {
  const entries = new Map<string, unknown>();
  for (const [key, value] of form.entries()) {
    if (NEXT_ACTION_KEY.test(key)) continue;
    if (entries.has(key)) throw new AppError('VALIDATION_ERROR');
    entries.set(
      key,
      key === 'expectedVersion' && typeof value === 'string' && VERSION_DIGITS.test(value)
        ? Number(value)
        : value,
    );
  }
  // Object.fromEntries defines own properties, so a "__proto__" field stays a plain key (refused
  // by the strict schemas) and never changes the prototype.
  return Object.fromEntries(entries);
}
