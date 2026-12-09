// Vietnamese phone numbers (GA-1). Shared with F3 for customer phones.

const SEPARATORS = /[\s.-]/gu;
const VALID_10 = /^0[235789][0-9]{8}$/;
// Landline with a 3-digit area code: 11 digits starting with 02.
const VALID_11 = /^02[0-9]{9}$/;

/**
 * Removes spaces, dots and hyphens and turns a "+84"/"84" country prefix into "0".
 * The result is not guaranteed valid; check it with {@link isValidVnPhone}.
 */
export function normalizePhone(raw: string): string {
  const compact = raw.replace(SEPARATORS, '');
  if (compact.startsWith('+84')) return `0${compact.slice(3)}`;
  // "84" + 9 or 10 digits; a national number always starts with 0, so there is no ambiguity.
  if (/^84[0-9]{9,10}$/.test(compact)) return `0${compact.slice(2)}`;
  return compact;
}

/** Valid when normalized: 10 digits 0[2,3,5,7,8,9]xxxxxxxx, or 11 digits starting with 02. */
export function isValidVnPhone(normalized: string): boolean {
  return VALID_10.test(normalized) || VALID_11.test(normalized);
}

/** Groups a normalized number for display: "0901 234 567", "0221 234 5678". */
export function formatPhone(normalized: string): string {
  if (!isValidVnPhone(normalized)) return normalized;
  return `${normalized.slice(0, 4)} ${normalized.slice(4, 7)} ${normalized.slice(7)}`;
}
