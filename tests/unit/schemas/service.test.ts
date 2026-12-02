// T017: input schemas of createService / updateService (FR-002 (3)(4)(6), D3, D14, GA-2, GA-4,
// R6-1, R6-2). Messages are compared word for word (C3).
import { describe, expect, it } from 'vitest';
import {
  createServiceSchema,
  SERVICE_MESSAGES,
  updateServiceSchema,
} from '../../../src/server/catalog/schemas/service';

const base = { name: 'Cắt tóc nam', durationMin: 30, priceVnd: 100_000 };
const ch = (code: number) => String.fromCharCode(code);

function issue(input: unknown) {
  const result = createServiceSchema.safeParse(input);
  return result.error?.issues[0] as { code: string; message: string; path: unknown[] } | undefined;
}

describe('T017 service schema', () => {
  it('FR-002 (3) accepts 30 and 240 (and every multiple of 30 in between)', () => {
    for (const durationMin of [30, 60, 90, 120, 150, 180, 210, 240]) {
      expect(
        createServiceSchema.safeParse({ ...base, durationMin }).success,
        String(durationMin),
      ).toBe(true);
    }
  });

  it('FR-002 (4) rejects 0, 15, 45, 270, -30, 60.5, empty with the duration message', () => {
    expect(SERVICE_MESSAGES.durationInvalid).toBe(
      'Thời lượng phải là bội số 30 phút, từ 30 đến 240 phút',
    );
    for (const durationMin of [0, 15, 45, 270, -30, 60.5, '', null, undefined, '30', Number.NaN]) {
      const input =
        durationMin === undefined
          ? { name: base.name, priceVnd: base.priceVnd }
          : { ...base, durationMin };
      expect(issue(input), JSON.stringify(durationMin)).toMatchObject({
        path: ['durationMin'],
        message: SERVICE_MESSAGES.durationInvalid,
      });
    }
  });

  it('FR-002 (6) rejects price 0, -1, 100000.5, "abc", "từ 200000", empty', () => {
    expect(SERVICE_MESSAGES.priceInvalid).toBe(
      'Giá phải là số nguyên dương (đồng), không có phần lẻ',
    );
    for (const priceVnd of [0, -1, 100000.5, 'abc', 'từ 200000', '', null, undefined, '100000']) {
      const input =
        priceVnd === undefined ? { name: base.name, durationMin: 30 } : { ...base, priceVnd };
      expect(issue(input), JSON.stringify(priceVnd)).toMatchObject({
        path: ['priceVnd'],
        message: SERVICE_MESSAGES.priceInvalid,
      });
    }
    expect(createServiceSchema.safeParse({ ...base, priceVnd: 150_000 }).success).toBe(true);
  });

  it('GA-4 rejects 2147483648, accepts 2147483647', () => {
    expect(createServiceSchema.safeParse({ ...base, priceVnd: 2_147_483_647 }).success).toBe(true);
    expect(issue({ ...base, priceVnd: 2_147_483_648 })).toMatchObject({
      path: ['priceVnd'],
      message: 'Giá tối đa 2.147.483.647 đ',
    });
  });

  it('GA-2 name: 100 characters accepted, 101 rejected; raw limit 400 before normalization (R6-2)', () => {
    expect(createServiceSchema.safeParse({ ...base, name: 'ắ'.repeat(100) }).success).toBe(true);
    expect(issue({ ...base, name: 'ắ'.repeat(101) })).toMatchObject({
      code: 'custom',
      message: 'Tên dài tối đa 100 ký tự',
    });
    expect(
      createServiceSchema.safeParse({ ...base, name: `${' '.repeat(300)}${'ắ'.repeat(100)}` })
        .success,
    ).toBe(true);
    expect(issue({ ...base, name: `${' '.repeat(301)}${'ắ'.repeat(100)}` })).toMatchObject({
      code: 'too_big',
      message: 'Tên dài tối đa 100 ký tự',
    });
  });

  it('GA-2 description: 500 characters accepted, 501 rejected; raw limit 2000 (R6-2), 1 MB rejected unnormalized', () => {
    expect(SERVICE_MESSAGES.descriptionTooLong).toBe('Mô tả dài tối đa 500 ký tự');
    expect(createServiceSchema.parse({ ...base, description: 'ộ'.repeat(500) }).description).toBe(
      'ộ'.repeat(500),
    );
    expect(issue({ ...base, description: 'ộ'.repeat(501) })).toMatchObject({
      code: 'custom',
      message: SERVICE_MESSAGES.descriptionTooLong,
    });
    expect(
      createServiceSchema.safeParse({
        ...base,
        description: `${' '.repeat(1500)}${'ộ'.repeat(500)}`,
      }).success,
    ).toBe(true);
    expect(issue({ ...base, description: `${' '.repeat(1501)}${'ộ'.repeat(500)}` })).toMatchObject({
      code: 'too_big',
      message: SERVICE_MESSAGES.descriptionTooLong,
    });
    expect(issue({ ...base, description: 'ộ'.repeat(1024 * 1024) })).toMatchObject({
      code: 'too_big',
    });
  });

  it('R6-1 description keeps LF, turns CRLF into LF, trims; missing, null, "" and blank → null', () => {
    const parse = (description: unknown) =>
      createServiceSchema.parse({ ...base, description }).description;
    expect(parse('Cắt\nGội\nSấy')).toBe('Cắt\nGội\nSấy');
    expect(parse(' Cắt\r\nGội\r\n\r\nSấy \r\n')).toBe('Cắt\nGội\n\nSấy');
    expect(parse('Gội đầu'.normalize('NFD'))).toBe('Gội đầu');
    for (const empty of ['', '   ', '\r\n', null])
      expect(parse(empty), JSON.stringify(empty)).toBeNull();
    expect(createServiceSchema.parse(base).description).toBeNull();
  });

  it('R6-1 description with U+0000, U+2028, U+2029, tab, lone CR, U+200B, U+202E or a lone surrogate → rejected', () => {
    expect(SERVICE_MESSAGES.descriptionInvalidCharacter).toBe(
      'Mô tả chứa ký tự không hợp lệ (tab hoặc ký tự ẩn)',
    );
    for (const bad of [
      ch(0),
      ch(0x2028),
      ch(0x2029),
      '\t',
      '\r',
      ch(0x200b),
      ch(0x202e),
      ch(0xd83d),
    ]) {
      expect(issue({ ...base, description: `Cắt${bad}gội` }), JSON.stringify(bad)).toMatchObject({
        path: ['description'],
        message: SERVICE_MESSAGES.descriptionInvalidCharacter,
      });
    }
    expect(issue({ ...base, description: 42 })).toMatchObject({ message: 'Mô tả không hợp lệ' });
  });

  it('serviceId: missing → "Thiếu mã dịch vụ"; wrong type or longer than 64 → "Mã dịch vụ không hợp lệ"', () => {
    const input = { ...base, description: null, expectedVersion: 1 };
    const first = (v: unknown) => updateServiceSchema.safeParse(v).error?.issues[0]?.message;
    expect(first(input)).toBe('Thiếu mã dịch vụ');
    expect(first({ ...input, serviceId: 7 })).toBe('Mã dịch vụ không hợp lệ');
    expect(first({ ...input, serviceId: 'a'.repeat(65) })).toBe('Mã dịch vụ không hợp lệ');
    expect(updateServiceSchema.safeParse({ ...input, serviceId: 'a'.repeat(64) }).success).toBe(
      true,
    );
  });

  it('R7-3 (a) updateService: the description key is required; null, "" and blank → null', () => {
    expect(SERVICE_MESSAGES.descriptionRequired).toBe(
      'Thiếu trường mô tả (gửi rỗng nếu không có mô tả)',
    );
    const input = { ...base, serviceId: 'a', expectedVersion: 1 };
    expect(updateServiceSchema.safeParse(input).error?.issues[0]).toMatchObject({
      path: ['description'],
      message: SERVICE_MESSAGES.descriptionRequired,
    });
    expect(
      updateServiceSchema.safeParse({ ...input, description: undefined }).error?.issues[0],
    ).toMatchObject({ path: ['description'], message: SERVICE_MESSAGES.descriptionRequired });
    for (const empty of [null, '', '   ', '\r\n']) {
      expect(
        updateServiceSchema.parse({ ...input, description: empty }).description,
        JSON.stringify(empty),
      ).toBeNull();
    }
    expect(updateServiceSchema.parse({ ...input, description: ' X ' }).description).toBe('X');
    expect(
      updateServiceSchema.safeParse({ ...input, description: 42 }).error?.issues[0]?.message,
    ).toBe(SERVICE_MESSAGES.descriptionInvalid);
    // createService keeps the key optional (FR-002 "không bắt buộc").
    expect(createServiceSchema.parse(base).description).toBeNull();
  });

  it('TM-10 NFR-002 strict: actor fields or "active" in the input are rejected', () => {
    for (const key of ['actorUserId', 'actorName', 'active', 'version']) {
      expect(issue({ ...base, [key]: 'x' })?.code, key).toBe('unrecognized_keys');
    }
  });
});
