/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { CASES, TUTORIAL_CASE_ID } from './cases';
import {
  addDays,
  dailyCases,
  dayIndex,
  dayKey,
  LAUNCH_DAY,
  linkedDay,
  resolveShift,
  SEASON_DAYS,
  seasonNumber,
  shiftIds,
  shiftNumber,
} from './daily';
import dealtDays from './fixtures/dealt-days.json';
import { judge, points } from './scoring';
import { shareText, type Review } from './stats';
import type { Difficulty, GameCase } from './types';

function makePool(
  bugs: number,
  cleans: number,
  difficulties?: Difficulty[],
  options?: { prefix?: string; since?: number },
): GameCase[] {
  const out: GameCase[] = [];
  const prefix = options?.prefix ?? '';
  const since = options?.since;
  const diffFor = (i: number): Difficulty =>
    difficulties ? difficulties[i % difficulties.length] : (((i % 3) + 1) as Difficulty);

  for (let i = 0; i < bugs; i++) {
    out.push({
      id: `${prefix}bug-${String(i).padStart(3, '0')}`,
      kind: 'bug',
      ...(since !== undefined ? { since } : {}),
      repo: 'org/repo',
      license: 'MIT',
      title: `Bug ${i}`,
      pr: null,
      original: { sha: 'a', url: 'https://example.com', date: '2024-01-01', subject: 's' },
      files: [],
      hiddenFiles: 0,
      prompt: 'p',
      hint: 'h',
      category: 'edge-case',
      difficulty: diffFor(i),
      answer: [{ path: 'a.py', side: 'new', line: 1 }],
      near: [],
      diagnosis: { question: 'q', options: ['a', 'b', 'c'], correct: 0 },
      outcome: { type: 'held', checked: '2026-01-01', headSha: 'b' },
      happened: 'h',
      why: 'w',
      lesson: 'l',
      links: [],
    });
  }

  for (let i = 0; i < cleans; i++) {
    out.push({
      id: `${prefix}clean-${String(i).padStart(3, '0')}`,
      kind: 'clean',
      ...(since !== undefined ? { since } : {}),
      repo: 'org/repo',
      license: 'MIT',
      title: `Clean ${i}`,
      pr: null,
      original: { sha: 'a', url: 'https://example.com', date: '2024-01-01', subject: 's' },
      files: [],
      hiddenFiles: 0,
      prompt: 'p',
      hint: 'h',
      category: null,
      difficulty: diffFor(bugs + i),
      answer: [],
      near: [],
      diagnosis: null,
      outcome: { type: 'held', checked: '2026-01-01', headSha: 'b' },
      happened: 'h',
      why: 'w',
      lesson: 'l',
      links: [],
    });
  }

  return out;
}

describe('dayKey, shiftNumber, and DST-safe calendar math', () => {
  it('formats local calendar dates with zero padding', () => {
    expect(dayKey(new Date(2026, 0, 5, 14, 30))).toBe('2026-01-05');
    expect(dayKey(new Date(2026, 11, 16, 0, 1))).toBe('2026-12-16');
  });

  it('numbers launch day 2026-12-16 as shift 1 and season 1', () => {
    expect(shiftNumber('2026-12-16')).toBe(1);
    expect(shiftNumber('2026-12-17')).toBe(2);
    expect(shiftNumber('2026-12-15')).toBe(0);
    expect(seasonNumber(LAUNCH_DAY)).toBe(1);
    expect(seasonNumber(addDays(LAUNCH_DAY, SEASON_DAYS - 1))).toBe(1);
    expect(seasonNumber(addDays(LAUNCH_DAY, SEASON_DAYS))).toBe(2);
    expect(seasonNumber(addDays(LAUNCH_DAY, -1))).toBe(0);
  });

  it('steps days cleanly across DST transitions, year boundaries, and leap days', () => {
    // US spring-forward and fall-back transitions
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(dayIndex('2026-03-09') - dayIndex('2026-03-08')).toBe(1);
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02');
    expect(dayIndex('2026-11-02') - dayIndex('2026-11-01')).toBe(1);
    // Year and leap-year boundaries
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
  });
});

describe('a malformed day', () => {
  const malformed = ['', 'today', '2026-12', '2026-1-5', '16-12-2026', '2026-12-16T00:00', '2026-12-16\n', ' 2026-12-16', '+2026-12-16', '12026-12-16'];

  it.each(malformed)('%j is refused with an error that names it', (day) => {
    const message = `Not a YYYY-MM-DD day: ${JSON.stringify(day)}`;
    for (const use of [dayIndex, shiftNumber, seasonNumber, (d: string) => dailyCases(d), (d: string) => dailyCases(d, [])]) {
      expect(() => use(day)).toThrow(new RangeError(message));
    }
  });

  it('is not the same as a date that is not on the calendar, which rolls over', () => {
    expect(dayIndex('2026-02-31')).toBe(dayIndex('2026-03-03'));
    expect(dayIndex('2027-13-01')).toBe(dayIndex('2028-01-01'));
    expect(dailyCases('2026-99-99', makePool(10, 5))).toHaveLength(5);
  });
});

describe('linkedDay', () => {
  const today = '2028-03-01';

  it.each([LAUNCH_DAY, '2027-01-01', '2028-02-29', '2028-02-28', today])('opens %s, a day the game has had', (day) => {
    expect(linkedDay(day, today)).toBe(day);
  });

  it.each([
    ['nothing', undefined],
    ['a word', 'yesterday'],
    ['two dates', ['2027-01-01', '2027-01-02']],
    ['a month and a day that do not exist', '2026-99-99'],
    ['a leap day in another year', '2027-02-29'],
    ['a day zero', '2027-01-00'],
    ['the day before launch', addDays(LAUNCH_DAY, -1)],
    ['long before launch', '1999-01-01'],
    ['tomorrow', addDays(today, 1)],
  ])('means today for %s', (_what, asked) => {
    expect(linkedDay(asked, today)).toBe(today);
  });

  it('opens a day after today only if its shift was played, as when the date has gone back', () => {
    const played = new Set([addDays(today, 1)]);
    expect(linkedDay(addDays(today, 1), today, played)).toBe(addDays(today, 1));
    expect(linkedDay(addDays(today, 2), today, played)).toBe(today);
  });

  it('opens a day before launch only if its shift was played, as when launch day was set later', () => {
    const before = addDays(LAUNCH_DAY, -1);
    expect(linkedDay(before, today, new Set([before]))).toBe(before);
    expect(linkedDay(addDays(LAUNCH_DAY, -2), today, new Set([before]))).toBe(today);
  });

  it.each(['2026-99-99', '2028-02-30', '2027-01-00'])('means today for %s, even if a save has it', (asked) => {
    expect(linkedDay(asked, today, new Set([asked]))).toBe(today);
  });
});

describe('dailyCases', () => {
  it('handles small pools (0, 1, 3, 5) without throwing', () => {
    expect(dailyCases('2026-12-16', [])).toEqual([]);
    expect(dailyCases('2026-12-16', makePool(1, 0))).toHaveLength(1);
    expect(dailyCases('2026-12-16', makePool(2, 1))).toHaveLength(3);
    expect(dailyCases('2026-12-16', makePool(3, 2))).toHaveLength(5);
  });

  it('is deterministic and independent of input array order', () => {
    const pool = makePool(40, 20);
    const reversed = pool.slice().reverse();

    const a = dailyCases('2026-12-25', pool).map((c) => c.id);
    const b = dailyCases('2026-12-25', reversed).map((c) => c.id);
    expect(a).toEqual(b);
    expect(a).toHaveLength(5);
  });

  it('does not repeat any case until the pool is exhausted (divisible pool)', () => {
    const pool = makePool(42, 18); // 60 cases = 12 full days
    const seen = new Set<string>();

    for (let d = 0; d < 12; d++) {
      const pack = dailyCases(addDays('2026-12-16', d), pool);
      expect(pack).toHaveLength(5);
      for (const c of pack) {
        expect(seen.has(c.id)).toBe(false);
        seen.add(c.id);
      }
    }
    expect(seen.size).toBe(60);
  });

  it('handles non-multiple-of-5 pools with distinct packs and full pool exhaustion', () => {
    for (const [bugs, cleans] of [
      [5, 2], // 7
      [8, 4], // 12
      [10, 3], // 13
      [1, 5], // 6 (clean-heavy)
      [6, 0], // 6 (bugs-only)
    ] as const) {
      const pool = makePool(bugs, cleans);
      const total = bugs + cleans;
      const fullDaysBeforeWrap = Math.floor(total / 5);
      const seen = new Set<string>();

      // Check 40 consecutive days never duplicate within a single day
      for (let d = 0; d < 40; d++) {
        const pack = dailyCases(addDays('2026-12-16', d), pool);
        expect(pack).toHaveLength(5);
        expect(new Set(pack.map((c) => c.id)).size).toBe(5);

        if (d < fullDaysBeforeWrap) {
          for (const c of pack) {
            expect(seen.has(c.id)).toBe(false);
            seen.add(c.id);
          }
        } else if (d === fullDaysBeforeWrap) {
          for (const c of pack) seen.add(c.id);
        }
      }

      // After ceil(total / 5) days, every single case in the pool has been seen
      expect(seen.size).toBe(total);
    }
  });

  it('does not bring a case back a day or two after the pool wraps around', () => {
    for (const [bugs, cleans] of [
      [51, 17], // the real pool once the clean cases ship
      [42, 18], // divisible by five: one cycle per super-cycle
      [51, 0], // the real pool today
    ] as const) {
      const pool = makePool(bugs, cleans);
      const last = new Map<string, number>();
      let minGap = Infinity;
      for (let d = 0; d < 400; d++) {
        for (const c of dailyCases(addDays('2026-12-16', d), pool)) {
          const prev = last.get(c.id);
          if (prev !== undefined) minGap = Math.min(minGap, d - prev);
          last.set(c.id, d);
        }
      }
      expect([bugs, cleans, minGap >= 3]).toEqual([bugs, cleans, true]);
    }
  });

  it('follows the spec clean-count mix (mostly 1 or 2, occasionally 0 or 3)', () => {
    const pool = makePool(42, 18); // 30% clean
    const counts = new Map<number, number>();

    for (let d = 0; d < 60; d++) {
      const pack = dailyCases(addDays('2026-12-16', d), pool);
      const cleanCount = pack.filter((c) => c.kind === 'clean').length;
      expect(cleanCount).toBeGreaterThanOrEqual(0);
      expect(cleanCount).toBeLessThanOrEqual(3);
      counts.set(cleanCount, (counts.get(cleanCount) ?? 0) + 1);
    }

    const oneOrTwo = (counts.get(1) ?? 0) + (counts.get(2) ?? 0);
    expect(oneOrTwo).toBeGreaterThanOrEqual(40);
  });

  it('sorts easier first without revealing which cases are clean', () => {
    const mixed = makePool(40, 20);
    for (let d = 0; d < 20; d++) {
      const pack = dailyCases(addDays('2026-12-16', d), mixed);
      for (let i = 1; i < pack.length; i++) {
        expect(pack[i - 1].difficulty).toBeLessThanOrEqual(pack[i].difficulty);
      }
    }

    // With uniform difficulty, clean cases should appear across all 5 slots over time
    const uniform = makePool(35, 25, [1]);
    const cleanSlots = new Set<number>();
    for (let d = 0; d < 30; d++) {
      const pack = dailyCases(addDays('2026-12-16', d), uniform);
      pack.forEach((c, idx) => {
        if (c.kind === 'clean') cleanSlots.add(idx);
      });
    }
    expect(cleanSlots.size).toBe(5);
  });

  it('works for dates before launch day', () => {
    const pool = makePool(10, 5);
    const pack = dailyCases('2026-12-10', pool);
    expect(pack).toHaveLength(5);
    expect(new Set(pack.map((c) => c.id)).size).toBe(5);
  });

  it('includes an Easy (difficulty 1) case in every pack over 365 days with the real pool', () => {
    const last = new Map<string, number>();
    let minGap = Infinity;

    for (let d = 0; d < 365; d++) {
      const pack = dailyCases(addDays(LAUNCH_DAY, d), CASES);
      expect(pack).toHaveLength(5);
      expect(new Set(pack.map((c) => c.id)).size).toBe(5);
      expect(pack.some((c) => c.difficulty === 1)).toBe(true);
      expect(pack[0].difficulty).toBe(1);

      for (const c of pack) {
        const prev = last.get(c.id);
        if (prev !== undefined) minGap = Math.min(minGap, d - prev);
        last.set(c.id, d);
      }
    }

    expect(minGap).toBeGreaterThanOrEqual(3);
  });

  it('deals full packs of clean cases when the pool has no bugs', () => {
    const pool = makePool(0, 12);
    for (let d = 0; d < SEASON_DAYS; d++) {
      const pack = dailyCases(addDays(LAUNCH_DAY, d), pool);
      expect(pack).toHaveLength(5);
      expect(new Set(pack.map((c) => c.id)).size).toBe(5);
      expect(pack.every((c) => c.kind === 'clean')).toBe(true);
    }
    expect(dailyCases(LAUNCH_DAY, makePool(0, 1)).map((c) => c.id)).toEqual(['clean-000']);
  });

  it('handles pools with no Easy cases cleanly without throwing', () => {
    const hardOnly = makePool(20, 10, [2, 3]);
    for (let d = 0; d < 12; d++) {
      const pack = dailyCases(addDays(LAUNCH_DAY, d), hardOnly);
      expect(pack).toHaveLength(5);
      expect(new Set(pack.map((c) => c.id)).size).toBe(5);
    }
  });
});

describe('the dealt days of the shipped library', () => {
  // One hash a year over the dealt ids, made with the code from before season changes could no longer repeat a case.
  // That fix changes 2079-11-08 and 14 later days, so the last year stops the day before.
  // New cases join a later season, so they are left out here and change nothing. If the schedule has to change on
  // purpose, for example with LAUNCH_DAY, copy the received hashes into the file.
  // It deals 19,320 days, which takes a few seconds on a busy machine: more than the default limit of 5.
  it('are the same cases in the same order as ever, from launch day to 2079-11-07', () => {
    const library = CASES.filter((c) => (c.since ?? 1) === 1);
    const years = new Map<string, Bun.CryptoHasher>();
    for (let day = LAUNCH_DAY; day <= '2079-11-07'; day = addDays(day, 1)) {
      const year = day.slice(0, 4);
      if (!years.has(year)) years.set(year, new Bun.CryptoHasher('sha256'));
      years.get(year)!.update(`${day} ${dailyCases(day, library).map((c) => c.id).join(',')}\n`);
    }
    const hashes = Object.fromEntries([...years].map(([year, hash]) => [year, hash.digest('hex').slice(0, 16)]));
    expect(hashes).toEqual(dealtDays);
  }, 30_000);
});

describe('seasonal schedule stability', () => {
  it('keeps every day of the current and past seasons identical when later-since cases are added, and deals them from the next season', () => {
    const v1 = CASES;
    const addedS2 = makePool(7, 3, [1, 2, 3], { prefix: 's2-', since: 2 });
    const v2 = [...v1, ...addedS2];
    const addedS3 = makePool(8, 4, [1, 2, 3], { prefix: 's3-', since: 3 });
    const v3 = [...v2, ...addedS3];

    // Season 1 is identical across v1, v2, and v3, and contains no s2/s3 cases.
    for (let d = 0; d < SEASON_DAYS; d++) {
      const day = addDays(LAUNCH_DAY, d);
      const idsV1 = dailyCases(day, v1).map((c) => c.id);
      const idsV2 = dailyCases(day, v2).map((c) => c.id);
      const idsV3 = dailyCases(day, v3).map((c) => c.id);
      expect(idsV2).toEqual(idsV1);
      expect(idsV3).toEqual(idsV1);
      for (const id of idsV3) {
        expect(id.startsWith('s2-')).toBe(false);
        expect(id.startsWith('s3-')).toBe(false);
      }
    }

    // Season 2 is identical between v2 and v3, includes every s2 case, and excludes s3 cases.
    const seenInS2 = new Set<string>();
    for (let d = SEASON_DAYS; d < SEASON_DAYS * 2; d++) {
      const day = addDays(LAUNCH_DAY, d);
      const idsV2 = dailyCases(day, v2).map((c) => c.id);
      const idsV3 = dailyCases(day, v3).map((c) => c.id);
      expect(idsV3).toEqual(idsV2);
      for (const id of idsV3) {
        seenInS2.add(id);
        expect(id.startsWith('s3-')).toBe(false);
      }
    }
    for (const c of addedS2) {
      expect(seenInS2.has(c.id)).toBe(true);
    }

    // Season 3 includes every s3 case.
    const seenInS3 = new Set<string>();
    for (let d = SEASON_DAYS * 2; d < SEASON_DAYS * 3; d++) {
      for (const c of dailyCases(addDays(LAUNCH_DAY, d), v3)) {
        seenInS3.add(c.id);
      }
    }
    for (const c of addedS3) {
      expect(seenInS3.has(c.id)).toBe(true);
    }
  });

  it('preserves Easy guarantee, no-repeat spacing, and bug/clean mix inside seasons and across season boundaries', () => {
    const growingPool = [
      ...CASES,
      ...makePool(7, 3, [1, 2, 3], { prefix: 's2-', since: 2 }),
      ...makePool(8, 4, [1, 2, 3], { prefix: 's3-', since: 3 }),
    ];

    const last = new Map<string, number>();
    let minGap = Infinity;
    let oneOrTwoCleanDays = 0;
    const totalDays = SEASON_DAYS * 3;

    for (let d = 0; d < totalDays; d++) {
      const pack = dailyCases(addDays(LAUNCH_DAY, d), growingPool);
      expect(pack).toHaveLength(5);
      expect(new Set(pack.map((c) => c.id)).size).toBe(5);
      expect(pack[0].difficulty).toBe(1);

      const cleanCount = pack.filter((c) => c.kind === 'clean').length;
      expect(cleanCount).toBeGreaterThanOrEqual(0);
      expect(cleanCount).toBeLessThanOrEqual(3);
      if (cleanCount === 1 || cleanCount === 2) oneOrTwoCleanDays += 1;

      for (const c of pack) {
        const prev = last.get(c.id);
        if (prev !== undefined) minGap = Math.min(minGap, d - prev);
        last.set(c.id, d);
      }
    }

    expect(minGap).toBeGreaterThanOrEqual(3);
    expect(oneOrTwoCleanDays).toBeGreaterThanOrEqual(Math.floor(totalDays * 0.6));

    // Within Season 2, no case repeats before the expanded pool is exhausted.
    const s2PoolSize = growingPool.filter((c) => (c.since ?? 1) <= 2 && c.id !== TUTORIAL_CASE_ID).length;
    const s2FullDays = Math.floor(s2PoolSize / 5);
    const seen = new Set<string>();
    for (let d = 0; d < s2FullDays; d++) {
      for (const c of dailyCases(addDays(LAUNCH_DAY, SEASON_DAYS + d), growingPool)) {
        expect(seen.has(c.id)).toBe(false);
        seen.add(c.id);
      }
    }
  });

  it('produces the exact same share text for a past day before and after a content update', () => {
    const pastDay = addDays(LAUNCH_DAY, 11); // Shift #12, inside Season 1
    const v1 = CASES;
    const v2 = [...CASES, ...makePool(10, 5, [1, 2, 3], { prefix: 's2-', since: 2 })];

    const playDay = (pool: GameCase[]): Review[] =>
      dailyCases(pastDay, pool).map((c, idx) => {
        // Deterministic player decisions: catch the first bug, approve the rest.
        const decision =
          idx === 0 && c.answer.length > 0
            ? ({ type: 'request-changes', at: c.answer[0] } as const)
            : ({ type: 'approve' } as const);
        const verdict = judge(c, decision);
        return {
          caseId: c.id,
          day: pastDay,
          mode: 'shift',
          at: 1000 + idx,
          seconds: 30,
          decision,
          verdict,
          hintUsed: false,
          diagnosisCorrect: null,
          points: points(c, verdict, { hintUsed: false, diagnosisCorrect: null }),
        };
      });

    const reviewsBefore = playDay(v1);
    const reviewsAfter = playDay(v2);
    expect(reviewsAfter.map((r) => r.caseId)).toEqual(reviewsBefore.map((r) => r.caseId));
    expect(shareText(pastDay, reviewsAfter)).toBe(shareText(pastDay, reviewsBefore));
  });
});

describe('resolveShift', () => {
  it('uses the saved pack when the day matches and every id still exists, even after cases are added', () => {
    const originalPool = makePool(10, 5);
    const originalPack = dailyCases('2026-12-16', originalPool);
    const saved = { day: '2026-12-16', ids: originalPack.map((c) => c.id) };

    // App update adds more cases, which would otherwise change dailyCases output
    const expandedPool = makePool(20, 10);
    const resolved = resolveShift('2026-12-16', saved, expandedPool);
    expect(resolved.map((c) => c.id)).toEqual(saved.ids);
  });

  it('falls back to dailyCases when saved is null, empty or for a different day', () => {
    const pool = makePool(10, 5);
    const expected = dailyCases('2026-12-16', pool).map((c) => c.id);
    const other = ['bug-000', 'bug-001'];
    for (const saved of [null, { day: '2026-12-15', ids: other }, { day: '2026-12-16', ids: [] }]) {
      expect(resolveShift('2026-12-16', saved, pool).map((c) => c.id)).toEqual(expected);
    }
  });

  it('replaces only the slot of a removed case, whichever slot it is', () => {
    const pool = makePool(20, 10);
    const day = '2026-12-16';
    const ids = dailyCases(day, pool).map((c) => c.id);
    for (const gone of ids) {
      const left = pool.filter((c) => c.id !== gone);
      const now = resolveShift(day, { day, ids }, left).map((c) => c.id);
      expect(now.map((id, i) => (id === ids[i] ? 'same' : 'new'))).toEqual(
        ids.map((id) => (id === gone ? 'new' : 'same')),
      );
      expect(new Set(now).size).toBe(5);
      expect(left.map((c) => c.id)).toContain(now[ids.indexOf(gone)]);
    }
  });

  it('fills a short or repeated pack and trims a long one', () => {
    const day = '2026-12-16';
    const pool = makePool(20, 10);
    const some = pool.slice(0, 7).map((c) => c.id);
    const resolve = (ids: string[], all = pool) => resolveShift(day, { day, ids }, all).map((c) => c.id);
    for (const ids of [some.slice(0, 2), [some[0], some[0], some[1]]]) {
      const now = resolve(ids);
      expect(now.slice(0, 2)).toEqual(some.slice(0, 2));
      expect(new Set(now).size).toBe(5);
    }
    expect(resolve(some)).toEqual(some.slice(0, 5));
    // a library smaller than a pack
    expect(resolve(some.slice(0, 5), pool.slice(0, 3))).toEqual(some.slice(0, 3));
  });
});

describe('shiftIds', () => {
  const day = '2026-12-16';
  const pool = makePool(20, 10);
  const ids = dailyCases(day, pool).map((c) => c.id);
  const without = (...gone: number[]) => pool.filter((c) => !gone.map((i) => ids[i]).includes(c.id));

  it('keeps the slot of a removed case that was already reviewed, and replaces one that was not', () => {
    const done = new Set([ids[0], ids[1]]);
    const now = shiftIds(day, { day, ids }, done, without(0, 3));
    expect(now).toHaveLength(5);
    expect(now).toEqual([ids[0], ids[1], ids[2], now[3], ids[4]]);
    expect(now).not.toContain(ids[3]);
    // stable when it is saved and read again
    expect(shiftIds(day, { day, ids: now }, done, without(0, 3))).toEqual(now);
  });

  it('leaves a finished shift alone, even when every case in it is removed', () => {
    const done = new Set(ids);
    expect(shiftIds(day, { day, ids }, done, without(4))).toEqual(ids);
    expect(shiftIds(day, { day, ids }, done, without(0, 1, 2, 3, 4))).toEqual(ids);
    // even when there are fewer cases left than a shift has
    const few = pool.filter((c) => ids.slice(2).includes(c.id));
    expect(shiftIds(day, { day, ids }, done, few)).toEqual(ids);
  });
});
