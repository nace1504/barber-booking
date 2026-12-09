// T008: HH:mm <-> minutes (GA-3, D4).
import { describe, expect, it } from 'vitest';
import { LAST_MARK_MIN, parseHHmm, toHHmm } from '../../../src/lib/time';

describe('time', () => {
  it('GA-3/D4 parseHHmm rejects 08:15, 24:00, 23:45; accepts 00:00, 23:30', () => {
    for (const raw of ['08:15', '24:00', '23:45', '8:00', '08:00 ', '', '12:3', 'ab:cd']) {
      expect(parseHHmm(raw), raw).toBeNull();
    }
    expect(parseHHmm('00:00')).toBe(0);
    expect(parseHHmm('23:30')).toBe(LAST_MARK_MIN);
    expect(parseHHmm('13:30')).toBe(810);
  });

  it('toHHmm is the inverse of parseHHmm and rejects out-of-range minutes', () => {
    for (let min = 0; min <= LAST_MARK_MIN; min += 30) {
      expect(parseHHmm(toHHmm(min))).toBe(min);
    }
    expect(toHHmm(545)).toBe('09:05');
    for (const bad of [-1, 1440, 1.5, Number.NaN]) {
      expect(() => toHHmm(bad), String(bad)).toThrow(RangeError);
    }
  });
});
