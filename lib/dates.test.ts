/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { yearsUntil } from '@/components/game/dates';

describe('yearsUntil', () => {
  it('counts to the day the case was checked, not to today', () => {
    expect(yearsUntil('2023-05-18T13:11:47Z', '2026-12-16')).toBe('3.6 years');
    expect(yearsUntil('2023-05-18T13:11:47Z', '2024-05-18')).toBe('1 year');
  });

  it('drops the decimal from whole years and does not count up to a first one', () => {
    expect(yearsUntil('2021-12-23T14:41:30Z', '2026-12-16')).toBe('5 years');
    expect(yearsUntil('2026-06-01T00:00:00Z', '2026-12-16')).toBe('less than a year');
  });

  it.each(['00:00:00', '13:11:47', '23:59:59'])('does not round up to a first year, for a merge at %s', (time) => {
    const after = (days: number) => yearsUntil(`2022-05-18T${time}Z`, new Date(Date.UTC(2022, 4, 18 + days)).toISOString().slice(0, 10));
    expect(after(346)).toBe('less than a year');
    expect(after(364)).toBe('less than a year');
    expect(after(365)).toBe('1 year');
    expect(after(366)).toBe('1 year');
  });
});
