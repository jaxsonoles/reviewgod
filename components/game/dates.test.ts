/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { CASES } from '@/lib/game/cases';
import { dateOfKey, formatDay, formatDuration, formatIsoDate, plural, yearsUntil } from './dates';

describe('dateOfKey', () => {
  it('parses a YYYY-MM-DD key into local midnight for that exact calendar date', () => {
    const d = dateOfKey('2026-12-16');
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(11);
    expect(d.getDate()).toBe(16);
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(d.getSeconds()).toBe(0);
  });

  it('handles leap days, year boundaries, and single-digit months and days', () => {
    const leap = dateOfKey('2024-02-29');
    expect([leap.getFullYear(), leap.getMonth() + 1, leap.getDate()]).toEqual([2024, 2, 29]);

    const jan1 = dateOfKey('2026-01-01');
    expect([jan1.getFullYear(), jan1.getMonth() + 1, jan1.getDate()]).toEqual([2026, 1, 1]);

    const dec31 = dateOfKey('2025-12-31');
    expect([dec31.getFullYear(), dec31.getMonth() + 1, dec31.getDate()]).toEqual([2025, 12, 31]);
  });
});

describe('formatDay', () => {
  it('formats month and day by default, and adds weekday and year when requested', () => {
    // 2026-12-16 is a Wednesday.
    expect(formatDay('2026-12-16')).toBe('Dec 16');
    expect(formatDay('2026-12-16', { weekday: true })).toBe('Wed, Dec 16');
    expect(formatDay('2026-12-16', { year: true })).toBe('Dec 16, 2026');
    expect(formatDay('2026-12-16', { weekday: true, year: true })).toBe('Wed, Dec 16, 2026');
  });

  it('handles single-digit days and leap days consistently across time zones', () => {
    expect(formatDay('2024-02-29', { weekday: true, year: true })).toBe('Thu, Feb 29, 2024');
    expect(formatDay('2026-01-05', { year: true })).toBe('Jan 5, 2026');
  });
});

describe('formatIsoDate', () => {
  // The test run is in UTC unless TZ is set, and then local time and UTC are the same. So each check is made
  // with the device west of UTC, at UTC and east of it.
  const zone = process.env.TZ;
  const inEachZone = (check: () => void) => {
    try {
      for (const tz of ['America/Los_Angeles', 'UTC', 'Pacific/Kiritimati']) {
        process.env.TZ = tz;
        // Reading the offset makes the runtime take up the new zone.
        new Date().getTimezoneOffset();
        check();
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
      new Date().getTimezoneOffset();
    }
  };

  it('formats ISO timestamps in UTC so boundary times never shift calendar day across time zones', () => {
    inEachZone(() => {
      expect(formatIsoDate('2023-05-18T00:00:00Z')).toBe('May 18, 2023');
      expect(formatIsoDate('2023-05-18T13:11:47Z')).toBe('May 18, 2023');
      expect(formatIsoDate('2023-05-18T23:59:59Z')).toBe('May 18, 2023');
      expect(formatIsoDate('2024-02-29T23:59:59Z')).toBe('Feb 29, 2024');
    });
  });

  it('converts timestamps with explicit non-UTC offsets to their UTC calendar date', () => {
    // 2023-05-18 23:30 UTC-5 is 2023-05-19 04:30 UTC.
    inEachZone(() => expect(formatIsoDate('2023-05-18T23:30:00-05:00')).toBe('May 19, 2023'));
  });
});

describe('yearsUntil', () => {
  it('returns "less than a year" for same-day, negative, and sub-year spans', () => {
    expect(yearsUntil('2026-12-16T12:00:00Z', '2026-12-16')).toBe('less than a year');
    expect(yearsUntil('2027-01-01T00:00:00Z', '2026-12-16')).toBe('less than a year');
    expect(yearsUntil('2026-01-01T00:00:00Z', '2026-12-31')).toBe('less than a year');
  });

  it('rounds multi-year spans to one decimal and keeps exact whole years clean', () => {
    expect(yearsUntil('2024-01-01T00:00:00Z', '2025-07-02')).toBe('1.5 years');
    expect(yearsUntil('2020-01-01T00:00:00Z', '2022-01-01')).toBe('2 years');
  });

  it('produces valid non-empty durations for every held case in content/cases.json', () => {
    const held = CASES.filter((c) => c.outcome.type === 'held');
    expect(held.length).toBeGreaterThan(0);
    for (const c of held) {
      if (c.outcome.type !== 'held') continue;
      const label = yearsUntil(c.original.date, c.outcome.checked);
      expect(label).toMatch(/^(?:less than a year|1 year|\d+(?:\.\d)? years)$/);
    }
  });
});

describe('plural', () => {
  it('uses singular only for 1 and plural for 0, fractions, negatives, and 2+', () => {
    expect(plural(1, 'day')).toBe('1 day');
    expect(plural(0, 'day')).toBe('0 days');
    expect(plural(2, 'day')).toBe('2 days');
    expect(plural(1.5, 'year')).toBe('1.5 years');
    expect(plural(0.5, 'year')).toBe('0.5 years');
    expect(plural(-1, 'day')).toBe('-1 days');
  });

  it('supports irregular plural forms', () => {
    expect(plural(1, 'entry', 'entries')).toBe('1 entry');
    expect(plural(0, 'entry', 'entries')).toBe('0 entries');
    expect(plural(3, 'entry', 'entries')).toBe('3 entries');
  });
});

describe('formatDuration', () => {
  it('formats sub-minute durations in seconds and clamps negative values to 0s', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(-10)).toBe('0s');
    expect(formatDuration(-0.4)).toBe('0s');
    expect(formatDuration(1)).toBe('1s');
    expect(formatDuration(48)).toBe('48s');
    expect(formatDuration(59)).toBe('59s');
    expect(formatDuration(59.4)).toBe('59s');
  });

  it('rounds across minute boundaries and omits trailing 0s on exact minutes', () => {
    expect(formatDuration(59.5)).toBe('1m');
    expect(formatDuration(60)).toBe('1m');
    expect(formatDuration(61)).toBe('1m 1s');
    expect(formatDuration(102)).toBe('1m 42s');
    expect(formatDuration(119.6)).toBe('2m');
    expect(formatDuration(720)).toBe('12m');
    expect(formatDuration(3600)).toBe('60m');
    expect(formatDuration(3661)).toBe('61m 1s');
  });

  it('property: formatted duration always parses back to the rounded non-negative seconds without trailing 0s or 60s', async () => {
    await fc.assert(
      fc.property(fc.double({ min: -100, max: 100_000, noNaN: true }), (seconds) => {
        const text = formatDuration(seconds);
        expect(text).toMatch(/^(?:\d+s|\d+m(?: [1-5]?\ds)?)$/);
        expect(text).not.toContain(' 0s');
        expect(text).not.toContain('60s');

        const expected = Math.max(0, Math.round(seconds));
        const mOnly = /^(\d+)m$/.exec(text);
        const mAndS = /^(\d+)m (\d+)s$/.exec(text);
        const sOnly = /^(\d+)s$/.exec(text);
        const parsed = mOnly
          ? Number(mOnly[1]) * 60
          : mAndS
            ? Number(mAndS[1]) * 60 + Number(mAndS[2])
            : Number(sOnly![1]);
        expect(parsed).toBe(expected);
      }),
      { numRuns: 200, seed: 7305 },
    );
  });
});
