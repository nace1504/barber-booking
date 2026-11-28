// T008: normalizeName (owner decision 2026-11-29), normalizeOptionalText, compareVi.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  NAME_MAX_LENGTH,
  NAME_REJECTION_MESSAGES,
  charLength,
  compareVi,
  nameSchema,
  normalizeName,
  normalizeOptionalText,
} from '../../../src/lib/normalize';

const NBSP = ' ';
const NEL = '\u0085';
const ZWSP = '​';
const BOM = '﻿';
const EM_SPACE = ' ';
const IDEOGRAPHIC_SPACE = '　';

function accepted(raw: string): string {
  const result = normalizeName(raw);
  if (!result.ok) throw new Error(`expected ${JSON.stringify(raw)} to be accepted`);
  return result.value;
}

describe('normalizeName', () => {
  it('GA-2/RP-3 NFD "Cơ sở" equals NFC after normalizeName', () => {
    const nfd = 'Cơ sở'.normalize('NFD');
    const nfc = 'Cơ sở'.normalize('NFC');
    expect(nfd).not.toBe(nfc);
    expect(accepted(nfd)).toBe(nfc);
    expect(accepted(`  ${nfd}  `)).toBe(accepted(nfc));
  });

  it('GA-2 trims ordinary spaces and tabs at start/end', () => {
    expect(accepted('  Cơ sở Quận 1  ')).toBe('Cơ sở Quận 1');
    expect(accepted('\tMinh\n')).toBe('Minh');
    expect(accepted('\r\nMinh\r\n')).toBe('Minh');
  });

  it('normalizeName trims NBSP (U+00A0) and U+0085 at start/end', () => {
    expect(accepted(`${NBSP}Minh${NBSP}`)).toBe('Minh');
    expect(accepted(`${NEL}Minh${NEL}`)).toBe('Minh');
    expect(accepted(`${NBSP}${NEL} Minh ${NEL}${NBSP}`)).toBe('Minh');
  });

  it('normalizeName trims other Unicode spaces (U+2003, U+3000) at start/end', () => {
    expect(accepted(`${EM_SPACE}Minh${EM_SPACE}`)).toBe('Minh');
    expect(accepted(`${IDEOGRAPHIC_SPACE}Minh${IDEOGRAPHIC_SPACE}`)).toBe('Minh');
  });

  it('normalizeName keeps NBSP and other Unicode spaces in the middle (White_Space, not Cc/Cf)', () => {
    expect(accepted(`Cơ${NBSP}sở`)).toBe(`Cơ${NBSP}sở`);
    expect(accepted(`Cơ${EM_SPACE}sở`)).toBe(`Cơ${EM_SPACE}sở`);
  });

  it('normalizeName rejects U+0085 in the middle (it is both White_Space and Cc)', () => {
    expect(normalizeName(`Cơ${NEL}sở`)).toEqual({ ok: false, reason: 'invalid_character' });
    // Stripped at the ends, but the one in the middle still rejects the name.
    expect(normalizeName(`${NEL}Cơ${NEL}sở${NEL}`)).toEqual({
      ok: false,
      reason: 'invalid_character',
    });
  });

  it('normalizeName rejects ZWSP (U+200B) and BOM (U+FEFF) at start/end and in the middle', () => {
    for (const ch of [ZWSP, BOM]) {
      for (const raw of [`${ch}Minh`, `Minh${ch}`, `Mi${ch}nh`, `${ch}`, ` ${ch} Minh `]) {
        expect(normalizeName(raw), JSON.stringify(raw)).toEqual({
          ok: false,
          reason: 'invalid_character',
        });
      }
    }
  });

  it('normalizeName rejects newline (LF, CRLF) and tab in the middle', () => {
    for (const raw of ['Cơ sở\nQuận 1', 'Cơ sở\r\nQuận 1', 'Cơ sở\tQuận 1', 'A\rB', 'A\u0000B']) {
      expect(normalizeName(raw), JSON.stringify(raw)).toEqual({
        ok: false,
        reason: 'invalid_character',
      });
    }
  });

  it('normalizeName rejects other format characters anywhere (bidi marks, soft hyphen)', () => {
    for (const raw of ['Minh‎', '‮Minh', 'Mi­nh', 'Mi⁠nh']) {
      expect(normalizeName(raw).ok, JSON.stringify(raw)).toBe(false);
    }
  });

  it('T008 normalizeName rejects lone surrogates (Cs) at start, middle and end', () => {
    for (const ch of ['\uD800', '\uDBFF', '\uDC00', '\uDFFF']) {
      for (const raw of [`${ch}Minh`, `Mi${ch}nh`, `Minh${ch}`, ch, ` ${ch} `]) {
        expect(normalizeName(raw), JSON.stringify(raw)).toEqual({
          ok: false,
          reason: 'invalid_character',
        });
      }
    }
    // A high and a low surrogate in the wrong order are two lone surrogates, not a pair.
    expect(normalizeName('Minh\uDE00\uD83D').ok).toBe(false);
  });

  it('T008 normalizeName accepts a valid surrogate pair (emoji U+1F600) without Cc/Cf', () => {
    // A well-formed pair is one code point (So), not Cs: accepted at any position.
    expect(accepted('😀Minh')).toBe('😀Minh');
    expect(accepted('Minh 😀 Barber')).toBe('Minh 😀 Barber');
    expect(accepted('Minh😀')).toBe('Minh😀');
    expect(accepted('😀')).toBe('😀');
    // Still rejected when the emoji sequence carries a Cf (ZWJ U+200D) or sits next to a Cc.
    expect(normalizeName('Minh 👨‍💻').ok).toBe(false);
    expect(normalizeName('Minh\t😀').ok).toBe(false);
  });

  it('T008 normalizeName rejects private-use characters (Co) U+E000, U+F8FF, U+F0000 anywhere', () => {
    for (const ch of ['', '', String.fromCodePoint(0xf0000)]) {
      for (const raw of [`${ch}Minh`, `Mi${ch}nh`, `Minh${ch}`, ch]) {
        expect(normalizeName(raw), JSON.stringify(raw)).toEqual({
          ok: false,
          reason: 'invalid_character',
        });
      }
    }
    expect(normalizeName(`Minh${String.fromCodePoint(0x10fffd)}`).ok).toBe(false);
  });

  it('normalizeName keeps ordinary spaces in the middle and Vietnamese diacritics', () => {
    expect(accepted('Cơ sở  Quận   1')).toBe('Cơ sở  Quận   1');
    const vi = 'Đặng Thị Ngọc Ánh – Gội đầu dưỡng sinh';
    expect(accepted(vi.normalize('NFD'))).toBe(vi.normalize('NFC'));
  });

  it('normalizeName rejects an empty name and a name made only of white space', () => {
    for (const raw of ['', ' ', '   ', '\t\n', `${NBSP}${EM_SPACE}${IDEOGRAPHIC_SPACE}${NEL}`]) {
      expect(normalizeName(raw), JSON.stringify(raw)).toEqual({ ok: false, reason: 'empty' });
    }
  });
});

describe('nameSchema (zod helper for T015, T017, T019)', () => {
  it('GA-2 outputs the normalized name', () => {
    expect(nameSchema(NAME_MAX_LENGTH.location).parse(`  ${'Cơ sở'.normalize('NFD')} `)).toBe(
      'Cơ sở'.normalize('NFC'),
    );
  });

  it('GA-2 rejects with Vietnamese messages: empty, invalid character, non-string', () => {
    const schema = nameSchema(NAME_MAX_LENGTH.barber);
    const message = (input: unknown) => schema.safeParse(input).error?.issues[0]?.message;
    expect(message('   ')).toBe(NAME_REJECTION_MESSAGES.empty);
    expect(message('A\nB')).toBe(NAME_REJECTION_MESSAGES.invalid_character);
    expect(message(undefined)).toBe(NAME_REJECTION_MESSAGES.empty);
    expect(message(42)).toBe(NAME_REJECTION_MESSAGES.empty);
  });

  it('GA-2 max length (100/50) is measured on the normalized value, in code points', () => {
    const schema = nameSchema(NAME_MAX_LENGTH.barber);
    const fifty = 'ợ'.repeat(50);
    // 50 characters after NFC (100 in NFD), padded with spaces: accepted.
    expect(schema.parse(`   ${fifty.normalize('NFD')}   `)).toBe(fifty);
    expect(schema.safeParse('ợ'.repeat(51)).error?.issues[0]?.message).toBe(
      'Tên dài tối đa 50 ký tự',
    );
    // An astral character counts as one, like varchar(n) in Postgres.
    expect(charLength('😀'.repeat(50))).toBe(50);
    expect(schema.safeParse('😀'.repeat(50)).success).toBe(true);
    expect(NAME_MAX_LENGTH).toEqual({ location: 100, service: 100, barber: 50 });
  });

  it('composes into object schemas', () => {
    const schema = z.object({ name: nameSchema(NAME_MAX_LENGTH.service) });
    expect(schema.parse({ name: ' Cắt tóc ' })).toEqual({ name: 'Cắt tóc' });
    expect(schema.safeParse({}).success).toBe(false);
  });
});

describe('normalizeOptionalText and compareVi', () => {
  it("normalizeOptionalText('  ') === null", () => {
    expect(normalizeOptionalText('  ')).toBeNull();
    expect(normalizeOptionalText('')).toBeNull();
    expect(normalizeOptionalText(undefined)).toBeNull();
    expect(normalizeOptionalText(null)).toBeNull();
    expect(normalizeOptionalText(' Nghỉ lễ\nTết ')).toBe('Nghỉ lễ\nTết');
  });

  it('GA-10 compareVi sorts "Đức" after "Dũng"', () => {
    expect(compareVi('Đức', 'Dũng')).toBeGreaterThan(0);
    expect(['Đức', 'Bình', 'Dũng', 'An'].sort(compareVi)).toEqual(['An', 'Bình', 'Dũng', 'Đức']);
  });
});
