/// <reference types="bun" />
import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import * as fc from 'fast-check';
import { addDays } from './daily';
import { history, hostileReviews, makeCase, runs, type History } from './fixtures/arbitraries';
import { countedReviews, firstAttempts, rankFor, RANKS, shiftDays, stats, uptimeStrip, type Review, type Stats } from './stats';
import type { GameCase } from './types';

// Property tests run many cases each. On a busy machine one can pass Bun's default of 5 seconds without
// anything being wrong.
setDefaultTimeout(30_000);

const statsOf = ({ pool, reviews, packs, today }: History, some: readonly Review[] = reviews) =>
  stats([...some], today, pool, { packs, retired: [] });

const LIBRARY = [makeCase('bug-0', 'bug'), makeCase('bug-1', 'bug', { category: 'performance' }), makeCase('clean-0', 'clean')];
const today = '2026-12-31';

/** What must hold for the numbers of any player at all. */
function checkNumbers(s: Stats) {
  const counts = [s.reviewed, s.caught, s.gotThrough, s.falseAlarms, s.totalPoints, s.streak, s.bestStreak];
  for (const c of s.byCategory) counts.push(c.seen, c.caught);
  for (const n of counts) {
    expect(Number.isSafeInteger(n)).toBe(true);
    expect(n).toBeGreaterThanOrEqual(0);
  }
  for (const rate of [s.uptime, s.catchRate]) {
    if (rate === null) continue;
    expect(rate).toBeGreaterThanOrEqual(0);
    expect(rate).toBeLessThanOrEqual(1);
  }
  expect(s.uptime === null).toBe(s.reviewed === 0);
  expect(s.streak).toBeLessThanOrEqual(s.bestStreak);
  expect(s.caught + s.gotThrough + s.falseAlarms).toBeLessThanOrEqual(s.reviewed);
  for (const c of s.byCategory) expect(c.caught).toBeLessThanOrEqual(c.seen);
  expect(s.byCategory.reduce((n, c) => n + c.seen, 0)).toBeLessThanOrEqual(s.reviewed);
}

describe('the numbers of a player', () => {
  it('are whole and not negative, rates are between 0 and 1, and the streak is never above the best one', async () => {
    await fc.assert(fc.property(history(), (h) => checkNumbers(statsOf(h))), runs(150));
    await fc.assert(
      fc.property(hostileReviews, fc.boolean(), (reviews, withPacks) => {
        const packs = withPacks ? [{ day: '2026-12-30', ids: ['bug-0', 'clean-0'] }, { day: '2026-12-31', ids: ['gone'] }] : [];
        checkNumbers(stats(reviews, today, LIBRARY, { packs, retired: [] }));
      }),
      runs(200),
    );
  });

  it('never go down when a review is added', async () => {
    const totals = (s: Stats) => [s.reviewed, s.caught, s.gotThrough, s.falseAlarms, s.totalPoints, s.streak, s.bestStreak];
    const grows = (steps: Stats[]) => {
      for (let i = 1; i < steps.length; i++) {
        const before = totals(steps[i - 1]);
        totals(steps[i]).forEach((n, k) => expect(n).toBeGreaterThanOrEqual(before[k]));
      }
    };
    await fc.assert(fc.property(history({ maxSteps: 8 }), (h) => grows(h.reviews.map((_, i) => statsOf(h, h.reviews.slice(0, i + 1))))), runs(60));
    await fc.assert(
      fc.property(hostileReviews, (reviews) =>
        grows(reviews.map((_, i) => stats(reviews.slice(0, i + 1), today, LIBRARY, { retired: [] }))),
      ),
      runs(60),
    );
  });

  // The order a case's own reviews are stored in does matter, on purpose: the first one stored is the first
  // attempt, whatever its timestamp says, so that setting the clock back earns nothing.
  it('do not depend on how the reviews of different cases are mixed in storage', async () => {
    const mixed = history().chain((h) => fc.tuple(fc.constant(h), fc.shuffledSubarray(h.reviews, { minLength: h.reviews.length })));
    await fc.assert(
      fc.property(mixed, ([h, shuffled]) => {
        // The places come from the shuffle, the order within each case from the history.
        const queues = new Map<string, Review[]>();
        for (const r of h.reviews) queues.set(r.caseId, [...(queues.get(r.caseId) ?? []), r]);
        const reordered = shuffled.map((r) => queues.get(r.caseId)!.shift()!);
        expect(statsOf(h, reordered)).toEqual(statsOf(h));
      }),
      runs(150),
    );
  });

  it('come from the first attempts and the shifts alone: any other retry changes nothing', async () => {
    await fc.assert(
      fc.property(history(), fc.constantFrom('practice' as const, 'oncall' as const), fc.nat(), (h, mode, which) => {
        fc.pre(h.reviews.length > 0);
        const { caseId } = h.reviews[which % h.reviews.length];
        const retry: Review = { ...h.reviews[0], caseId, mode, run: 'later', day: '2030-01-01', verdict: 'got-through', points: 250 };
        expect(statsOf(h, [...h.reviews, retry])).toEqual(statsOf(h));
      }),
      runs(100),
    );
  });

  it('survive an update that removes any of the cases', async () => {
    await fc.assert(
      fc.property(history(), fc.nat(), (h, bits) => {
        const left: GameCase[] = h.pool.filter((_, i) => (bits >> i % 30) & 1);
        const after = statsOf({ ...h, pool: left });
        checkNumbers(after);
        const { byCategory: _, ...before } = statsOf(h);
        expect(after).toMatchObject(before);
      }),
      runs(100),
    );
  });
});

describe('the reviews that count', () => {
  it('are each counted once, in the order they were stored, first attempts always among them', async () => {
    await fc.assert(
      fc.property(hostileReviews, (reviews) => {
        const counted = countedReviews([...reviews, ...reviews]);
        expect(counted).toEqual(reviews.filter((r) => counted.includes(r)));
        const firsts = firstAttempts(reviews);
        expect(new Set(firsts.map((r) => r.caseId))).toEqual(new Set(reviews.map((r) => r.caseId)));
        for (const r of firsts) expect(counted).toContain(r);
      }),
      runs(150),
    );
  });
});

describe('the days of a player', () => {
  it('are finished exactly when every page of their pack was reviewed, and the best streak is the longest run of them', async () => {
    await fc.assert(
      fc.property(history(), (h) => {
        const days = shiftDays(h.reviews, h.packs, h.pool.length);
        const finished = h.packs.map((p) => {
          const done = h.reviews.filter((r) => r.mode === 'shift' && r.day === p.day).map((r) => r.caseId);
          const all = p.ids.every((id) => done.includes(id));
          expect(days.get(p.day)?.finished ?? false).toBe(all);
          return { day: p.day, all };
        });
        let run = 0;
        let best = 0;
        finished.forEach(({ day, all }, i) => {
          const next = i > 0 && addDays(finished[i - 1].day, 1) === day;
          run = all ? (next ? run : 0) + 1 : 0;
          best = Math.max(best, run);
        });
        expect(statsOf(h).bestStreak).toBe(best);
      }),
      runs(150),
    );
  });

  it('fill a strip of any length, one day each, that agrees with the reviews and the streak', async () => {
    await fc.assert(
      fc.property(history(), fc.integer({ min: 0, max: 40 }), (h, length) => {
        const strip = uptimeStrip(h.reviews, h.today, length, h.pool, h.packs);
        expect(strip.map((d) => d.day)).toEqual(Array.from({ length }, (_, i) => addDays(h.today, i - length + 1)));
        for (const d of strip) {
          expect(d.good).toBeLessThanOrEqual(d.total);
          expect(d.state === 'none').toBe(d.total === 0);
          if (d.state === 'ok') expect(d.good).toBe(d.total);
          if (d.state === 'degraded' || d.state === 'down') expect(d.good).toBeLessThan(d.total);
        }
        const open = (state: string | undefined) => state === 'none' || state === 'partial';
        const past = strip.slice().reverse();
        if (open(past[0]?.state)) past.shift();
        const broken = past.findIndex((d) => open(d.state));
        expect(Math.min(statsOf(h).streak, past.length)).toBe(broken < 0 ? past.length : broken);
      }),
      runs(150),
    );
  });
});

describe('the rank for any number of points', () => {
  it('only ever rises with points, and its progress runs from 0 to 1', async () => {
    const score = fc.oneof(fc.integer({ min: -100, max: 25_000 }), fc.constantFrom(...RANKS.flatMap((r) => [r.min - 1, r.min, r.min + 1])));
    await fc.assert(
      fc.property(score, fc.nat({ max: 5000 }), (points, more) => {
        const now = rankFor(points);
        const later = rankFor(points + more);
        expect(later.rank.min).toBeGreaterThanOrEqual(now.rank.min);
        expect(now.progress).toBeGreaterThanOrEqual(0);
        expect(now.progress).toBeLessThanOrEqual(1);
        expect(now.rank.min).toBeLessThanOrEqual(Math.max(0, points));
        if (now.next) expect(now.next.min).toBeGreaterThan(points);
        if (later.rank === now.rank) expect(later.progress).toBeGreaterThanOrEqual(now.progress);
      }),
      runs(200),
    );
  });
});
