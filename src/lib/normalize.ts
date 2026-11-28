// Text normalization shared by validation, storage and duplicate checks (GA-2, GA-10, RP-3).
// Owner decision after the SQL review (2026-11-29, tasks.md T008): every name of a location,
// service or barber goes through normalizeName; no feature writes its own normalization.
import { z } from 'zod';

const EDGE_WHITE_SPACE = /^\p{White_Space}+|\p{White_Space}+$/gu;
// Control (Cc: tab, LF, CR, NEL, ...), format (Cf: ZWSP, BOM, bidi marks, ...), lone surrogate
// (Cs: half of a UTF-16 pair; a valid pair such as an emoji is one code point and not Cs) and
// private-use (Co: U+E000-U+F8FF, planes 15-16) characters. Owner decision 2026-11-29 adds Cs, Co.
const FORBIDDEN_CHARACTER = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/u;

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
 *    surrogate) or `\p{Co}` (private use) character anywhere.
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
 * Optional free text (description, closure reason): NFC, strip leading/trailing White_Space,
 * empty → null. Line breaks inside are kept (unlike names).
 */
export function normalizeOptionalText(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const value = trimWhiteSpace(raw.normalize('NFC'));
  return value === '' ? null : value;
}

const viCollator = new Intl.Collator('vi');

/** Vietnamese ordering for lists sorted by name (GA-10): "Dũng" < "Đức". */
export function compareVi(a: string, b: string): number {
  return viCollator.compare(a, b);
}
