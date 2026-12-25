/// <reference types="bun" />
import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import * as fc from 'fast-check';
import { commendations, newlyEarned, withEarned, type EarnedDates } from './commendations';
import { history, hostileReviews, makeCase, runs, type History } from './fixtures/arbitraries';
import type { Review } from './stats';

// Property tests run many cases each. On a busy machine one can pass Bun's default of 5 seconds without
// anything being wrong.
setDefaultTimeout(30_000);

const IDS = commendations([], []).map((c) => c.id);
const LIBRARY = [makeCase('bug-0', 'bug', { difficulty: 3 }), makeCase('bug-1', 'bug', { repo: 'org/b' }), makeCase('clean-0', 'clean')];

const listOf = ({ pool, packs }: History, reviews: Review[], earned?: EarnedDates) =>
  commendations(reviews, pool, { packs, retired: [], earned });
const datesOf = (list: ReturnType<typeof commendations>) =>
  Object.fromEntries(list.flatMap((c) => (c.earnedAt === null ? [] : [[c.id, c.earnedAt]]))) as EarnedDates;

describe('the commendations of any player', () => {
  it('are all listed once, in the same order, each earned at the time of a review or not at all', async () => {
    const check = (list: ReturnType<typeof commendations>, reviews: Review[]) => {
      expect(list.map((c) => c.id)).toEqual(IDS);
      const times = new Set(reviews.map((r) => r.at));
      for (const c of list) if (c.earnedAt !== null) expect(times).toContain(c.earnedAt);
    };
    expect(new Set(IDS).size).toBe(IDS.length);
    await fc.assert(fc.property(history(), (h) => check(listOf(h, h.reviews), h.reviews)), runs(100));
    await fc.assert(fc.property(hostileReviews, (reviews) => check(commendations(reviews, LIBRARY, { retired: [] }), reviews)), runs(150));
  });

  it('are never taken back or given another date by more reviews', async () => {
    const grows = (steps: EarnedDates[]) => {
      for (let i = 1; i < steps.length; i++) expect(steps[i]).toMatchObject(steps[i - 1]);
    };
    await fc.assert(fc.property(history(), (h) => grows(h.reviews.map((_, i) => datesOf(listOf(h, h.reviews.slice(0, i + 1)))))), runs(80));
    await fc.assert(
      fc.property(hostileReviews, (reviews) =>
        grows(reviews.map((_, i) => datesOf(commendations(reviews.slice(0, i + 1), LIBRARY, { retired: [] })))),
      ),
      runs(100),
    );
  });

  it('that are saved outlive every review, case and pack they came from', async () => {
    await fc.assert(
      fc.property(history(), fc.nat(), (h, bits) => {
        const earned = withEarned({}, h.reviews, h.packs, h.pool);
        const left = { ...h, pool: h.pool.filter((_, i) => (bits >> i % 30) & 1), packs: h.packs.filter((_, i) => (bits >> i % 30) & 1) };
        expect(datesOf(listOf(left, [], earned))).toEqual(earned);
        expect(withEarned(earned, [], [], [])).toEqual(earned);
        expect(withEarned(earned, h.reviews, left.packs, left.pool)).toMatchObject(earned);
      }),
      runs(80),
    );
  });

  it('are announced once each when reviews come in one at a time', async () => {
    await fc.assert(
      fc.property(history(), (h) => {
        let earned: EarnedDates = {};
        let before = listOf(h, [], earned);
        const announced: string[] = [];
        for (let i = 1; i <= h.reviews.length; i++) {
          earned = withEarned(earned, h.reviews.slice(0, i), h.packs, h.pool);
          const after = listOf(h, h.reviews.slice(0, i), earned);
          announced.push(...newlyEarned(before, after).map((c) => c.id));
          before = after;
        }
        expect(announced.slice().sort()).toEqual(Object.keys(earned).sort());
      }),
      runs(80),
    );
  });

  it('do come up in the histories these tests use', async () => {
    // Guards the generator: the rules above say nothing about a commendation that is never earned.
    const earned = new Set((await fc.sample(history(), runs(150))).flatMap((h) => Object.keys(datesOf(listOf(h, h.reviews)))));
    expect([...earned].sort()).toEqual(IDS.slice().sort());
  });
});
