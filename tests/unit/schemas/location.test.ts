// R6-2 (owner decision): raw length limits, in UTF-16 units, checked before any normalization or
// transform: 4 × GA-2, at least 64 (RAW_MAX_LENGTH). The GA-2 limit is still checked afterwards
// on the normalized value. A raw string over the limit fails with zod's `too_big` issue (the
// transform never ran) and the Vietnamese message of the field (C3).
import { describe, expect, it } from 'vitest';
import {
  FREE_TEXT_MAX_LENGTH,
  NAME_MAX_LENGTH,
  nameSchema,
  RAW_MAX_LENGTH,
  rawLimitFor,
} from '../../../src/lib/normalize';
import {
  createLocationSchema,
  LOCATION_MESSAGES,
  updateLocationSchema,
} from '../../../src/server/catalog/schemas/location';

const base = { name: 'Cơ sở Quận 1', address: 'Số 1 Đường Lê Lợi', phone: '0281234567' };
const MB = 1024 * 1024;

function firstIssue(result: { success: boolean; error?: { issues: unknown[] } }) {
  return result.error?.issues[0] as { code: string; message: string; path: unknown[] } | undefined;
}

describe('R6-2 raw length limits', () => {
  it('table of raw limits = 4 × GA-2, at least 64', () => {
    expect(RAW_MAX_LENGTH).toEqual({
      locationName: 400,
      serviceName: 400,
      barberName: 200,
      address: 800,
      description: 2000,
      reason: 800,
      phone: 64,
      id: 64,
    });
    expect(NAME_MAX_LENGTH).toEqual({ location: 100, service: 100, barber: 50 });
    expect(FREE_TEXT_MAX_LENGTH).toEqual({ address: 200, description: 500, reason: 200 });
    expect(rawLimitFor(11)).toBe(64);
    expect(rawLimitFor(16)).toBe(64);
    expect(rawLimitFor(17)).toBe(68);
  });

  it('name: 400 raw units pass the raw check (normalized to 100 → accepted); 401 rejected before normalization', () => {
    const schema = nameSchema(NAME_MAX_LENGTH.location);
    const name100 = 'ạ'.repeat(100);
    expect(schema.safeParse(`${' '.repeat(300)}${name100}`)).toEqual({
      success: true,
      data: name100,
    });
    const over = firstIssue(schema.safeParse(`${' '.repeat(301)}${name100}`));
    expect(over).toMatchObject({ code: 'too_big', message: 'Tên dài tối đa 100 ký tự' });
    // At the raw limit but too long once normalized: the GA-2 check (custom issue) still applies.
    const ga2 = firstIssue(schema.safeParse('ạ'.repeat(400)));
    expect(ga2).toMatchObject({ code: 'custom', message: 'Tên dài tối đa 100 ký tự' });
  });

  it('address: 800 raw units pass (normalized to 200 → accepted); 801 rejected before normalization', () => {
    const address200 = 'đ'.repeat(200);
    const ok = createLocationSchema.safeParse({
      ...base,
      address: `${' '.repeat(600)}${address200}`,
    });
    expect(ok.success).toBe(true);
    expect(ok.data?.address).toBe(address200);
    const over = firstIssue(
      createLocationSchema.safeParse({ ...base, address: `${' '.repeat(601)}${address200}` }),
    );
    expect(over).toMatchObject({
      code: 'too_big',
      path: ['address'],
      message: LOCATION_MESSAGES.addressTooLong,
    });
    const ga2 = firstIssue(createLocationSchema.safeParse({ ...base, address: 'đ'.repeat(800) }));
    expect(ga2).toMatchObject({ code: 'custom', message: 'Địa chỉ dài tối đa 200 ký tự' });
  });

  it('phone: 64 raw units still parsed (then invalid), 65 rejected before normalization', () => {
    const at = firstIssue(
      createLocationSchema.safeParse({ ...base, phone: `${' '.repeat(54)}0281234567` }),
    );
    expect(at).toBeUndefined();
    const over = firstIssue(
      createLocationSchema.safeParse({ ...base, phone: `${' '.repeat(55)}0281234567` }),
    );
    expect(over).toMatchObject({ code: 'too_big', message: LOCATION_MESSAGES.phoneInvalid });
  });

  it('id: 64 units pass the schema, 65 → "Mã cơ sở không hợp lệ"', () => {
    const input = { ...base, expectedVersion: 1 };
    expect(updateLocationSchema.safeParse({ ...input, locationId: 'a'.repeat(64) }).success).toBe(
      true,
    );
    const over = firstIssue(
      updateLocationSchema.safeParse({ ...input, locationId: 'a'.repeat(65) }),
    );
    expect(over).toMatchObject({ code: 'too_big', message: 'Mã cơ sở không hợp lệ' });
  });

  it('1 MB name, address, phone or id is rejected by the raw check without being normalized (fast)', () => {
    const huge = 'ạ'.repeat(MB);
    const started = performance.now();
    for (const field of ['name', 'address', 'phone'] as const) {
      const issue = firstIssue(createLocationSchema.safeParse({ ...base, [field]: huge }));
      expect(issue, field).toMatchObject({ code: 'too_big', path: [field] });
    }
    const id = firstIssue(
      updateLocationSchema.safeParse({ ...base, expectedVersion: 1, locationId: huge }),
    );
    expect(id).toMatchObject({ code: 'too_big', path: ['locationId'] });
    // The proof is the `too_big` code (transform never ran); the time bound only keeps it fast.
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('R6-G8 locationId: missing → "Thiếu mã cơ sở"; wrong type → "Mã cơ sở không hợp lệ"', () => {
    const input = { ...base, expectedVersion: 1 };
    expect(firstIssue(updateLocationSchema.safeParse(input))?.message).toBe('Thiếu mã cơ sở');
    for (const locationId of [42, null, true, [], {}]) {
      expect(
        firstIssue(updateLocationSchema.safeParse({ ...input, locationId }))?.message,
        JSON.stringify(locationId),
      ).toBe('Mã cơ sở không hợp lệ');
    }
  });
});
