// Text normalization shared by validation, storage and duplicate checks (GA-2, GA-10, RP-3).
// Owner decision after the SQL review (2026-11-29, tasks.md T008): every name of a location,
// service or barber goes through normalizeName; no feature writes its own normalization.
import { z } from 'zod';

const EDGE_WHITE_SPACE = /^\p{White_Space}+|\p{White_Space}+$/gu;
// Control (Cc: tab, LF, CR, NEL, ...), format (Cf: ZWSP, BOM, bidi marks, ...), lone surrogate
// (Cs: half of a UTF-16 pair; a valid pair such as an emoji is one code point and not Cs),
// private-use (Co: U+E000-U+F8FF, planes 15-16) characters, and the line / paragraph separators
// (Zl U+2028, Zp U+2029: line breaks that are White_Space, not Cc). Owner decision 2026-11-29
// adds Cs, Co; review R6-1 adds Zl, Zp.
const FORBIDDEN_CHARACTER = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u;
// Free text (address, description, reasons; R6-1): the owner's list Cc, Cf, Cs, Zl, Zp. Unlike
// names, private use (Co) is not rejected. With allowNewlines, LF is the one Cc allowed.
const FORBIDDEN_FREE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const FORBIDDEN_FREE_TEXT_EXCEPT_LF = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** Maximum name lengths in characters (code points), measured on the normalized value (GA-2). */
export const NAME_MAX_LENGTH = { location: 100, service: 100, barber: 50 } as const;

export type NameRejectionReason = 'empty' | 'invalid_character';

export type NormalizeNameResult =
  { ok: true; value: string } | { ok: false; reason: NameRejectionReason };

/** Vietnamese messages for each rejection reason (shown next to the offending field). */
export const NAME_REJECTION_MESSAGES: Readonly<Record<NameRejectionReason, string>> = {
  empty: 'Tên không được để trống',
  invalid_character: 'Tên chứa ký tự không hợp lệ (xuống dòng, tab hoặc ký tự ẩn)',
};

function trimWhiteSpace(value: string): string {
  return value.replace(EDGE_WHITE_SPACE, '');
}

/**
 * Normalizes a location, service or barber name:
 * 1. Unicode NFC;
 * 2. strips leading/trailing `\p{White_Space}` (space, NBSP, U+0085, U+2003, U+3000, tab, ...);
 * 3. rejects the result if it is empty or contains any `\p{Cc}`, `\p{Cf}`, `\p{Cs}` (lone
 *    surrogate), `\p{Co}` (private use), `\p{Zl}` or `\p{Zp}` (U+2028, U+2029) character
 *    anywhere. Zl/Zp are White_Space, so like U+0085 they are stripped at either end.
 * U+0085 is both White_Space and Cc, so it is stripped at either end but rejected in the middle.
 * A well-formed surrogate pair (emoji such as U+1F600) is a single code point, not Cs, so it is
 * accepted unless the name also contains a Cc/Cf (for example the ZWJ U+200D of emoji sequences).
 * Length is not checked here (see {@link nameSchema}).
 */
export function normalizeName(raw: string): NormalizeNameResult {
  const value = trimWhiteSpace(raw.normalize('NFC'));
  if (value === '') return { ok: false, reason: 'empty' };
  if (FORBIDDEN_CHARACTER.test(value)) return { ok: false, reason: 'invalid_character' };
  return { ok: true, value };
}

/** Length in characters as Postgres `varchar(n)` counts them (code points, not UTF-16 units). */
export function charLength(value: string): number {
  return Array.from(value).length;
}

/**
 * Zod schema for a name field: accepts a string, outputs the normalized name, and fails with a
 * Vietnamese message when normalizeName rejects it or the normalized value exceeds `maxLength`.
 * Feature schemas (T015, T017, T019) must use this instead of their own trim/NFC logic.
 */
export function nameSchema(maxLength: number) {
  return z.string({ error: NAME_REJECTION_MESSAGES.empty }).transform((raw, ctx) => {
    const result = normalizeName(raw);
    if (!result.ok) {
      ctx.addIssue({ code: 'custom', message: NAME_REJECTION_MESSAGES[result.reason] });
      return z.NEVER;
    }
    if (charLength(result.value) > maxLength) {
      ctx.addIssue({ code: 'custom', message: `Tên dài tối đa ${maxLength} ký tự` });
      return z.NEVER;
    }
    return result.value;
  });
}

/**
 * NFC, strip leading/trailing White_Space, empty → null; no character check. Input fields of
 * free text (address, description, reasons) use {@link normalizeFreeText} instead (R6-1).
 */
export function normalizeOptionalText(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const value = trimWhiteSpace(raw.normalize('NFC'));
  return value === '' ? null : value;
}

export type FreeTextOptions = {
  /**
   * Accept line breaks inside (only `description`, T017): CRLF is first turned into LF, then LF
   * is allowed; a lone CR (and every other Cc, Zl, Zp) is still rejected.
   */
  allowNewlines?: boolean;
};

export type NormalizeFreeTextResult =
  { ok: true; value: string | null } | { ok: false; reason: 'invalid_character' };

/**
 * The one normalization of free text (address, service description, closure/time-off reason;
 * review R6-1, owner decision):
 * 1. Unicode NFC;
 * 2. with `allowNewlines` only: CRLF → LF;
 * 3. strips leading/trailing `\p{White_Space}` (as normalizeName: tab, LF, U+2028 at the ends
 *    go away);
 * 4. empty → `{ ok: true, value: null }` (the caller decides whether the field is required);
 * 5. rejects any `\p{Cc}`, `\p{Cf}`, `\p{Cs}`, `\p{Zl}`, `\p{Zp}` left anywhere, so a
 *    forbidden character that is not White_Space (U+0000, U+200B, U+202E, lone surrogate) is
 *    rejected at the start, in the middle and at the end. With `allowNewlines`, LF is allowed.
 * Private use (Co) is accepted, unlike names. Length is not checked here.
 */
export function normalizeFreeText(
  raw: string,
  options: FreeTextOptions = {},
): NormalizeFreeTextResult {
  let value = raw.normalize('NFC');
  if (options.allowNewlines === true) value = value.replace(/\r\n/g, '\n');
  value = trimWhiteSpace(value);
  if (value === '') return { ok: true, value: null };
  const forbidden =
    options.allowNewlines === true ? FORBIDDEN_FREE_TEXT_EXCEPT_LF : FORBIDDEN_FREE_TEXT;
  if (forbidden.test(value)) return { ok: false, reason: 'invalid_character' };
  return { ok: true, value };
}

const viCollator = new Intl.Collator('vi');

/** Vietnamese ordering for lists sorted by name (GA-10): "Dũng" < "Đức". */
export function compareVi(a: string, b: string): number {
  return viCollator.compare(a, b);
}
