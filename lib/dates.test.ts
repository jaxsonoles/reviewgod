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
});
