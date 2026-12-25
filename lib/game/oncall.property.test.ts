/// <reference types="bun" />
import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import * as fc from 'fast-check';
import { TUTORIAL_CASE_ID } from './cases';
import { day, hostileReviews, makeCase, pool, reviewOf, runs } from './fixtures/arbitraries';
import { ERROR_BUDGET, newRun, onCallState, runReviewsFor, unplayedShiftIds } from './oncall';
import { isGood } from './scoring';
import type { Review } from './stats';

// Property tests run many cases each. On a busy machine one can pass Bun's default of 5 seconds without
// anything being wrong.
setDefaultTimeout(30_000);

const anyPool = pool({ min: 0, max: 25 }, { min: 0, max: 12 });
const seed = fc.oneof(fc.nat(), fc.maxSafeInteger(), fc.constantFrom(0, -1, 1.5, Number.MAX_VALUE));

describe('the order of a new run', () => {
  it('has every case but the tutorial exactly once, whatever was reviewed before', async () => {
    await fc.assert(
      fc.property(seed, anyPool, hostileReviews, (n, all, reviews) => {
        const { order } = newRun(n, reviews, [makeCase(TUTORIAL_CASE_ID, 'bug'), ...all]);
        expect(order.slice().sort()).toEqual(all.map((c) => c.id).sort());
      }),
      runs(150),
    );
  });

  it('is the same for the same seed, whatever order the library is in', async () => {
    await fc.assert(
      fc.property(seed, anyPool.chain((all) => fc.tuple(fc.constant(all), fc.shuffledSubarray(all, { minLength: all.length }))), hostileReviews, (n, [all, shuffled], reviews) => {
        const run = newRun(n, reviews, all);
        expect(newRun(n, reviews, all)).toEqual(run);
        expect(newRun(n, reviews, shuffled)).toEqual(run);
      }),
      runs(100),
    );
  });

  it('puts every deferred case after every non-deferred case, keeps every case once, and ignores order of defer', async () => {
    const poolWithDefer = anyPool.chain((all) =>
      fc.tuple(
        fc.constant(all),
        fc.subarray(all.map((c) => c.id)),
        fc.subarray(['gone', TUTORIAL_CASE_ID, '__proto__', 'constructor']),
      ),
    );
    await fc.assert(
      fc.property(seed, poolWithDefer, hostileReviews, (n, [all, chosen, noise], reviews) => {
        const defer = new Set([...chosen, ...noise]);
        const reversed = new Set([...defer].reverse());
        const withTutorial = [makeCase(TUTORIAL_CASE_ID, 'bug'), ...all];
        const run = newRun(n, reviews, withTutorial, defer);

        expect(run).toEqual(newRun(n, reviews, withTutorial, reversed));
        expect(run.order.slice().sort()).toEqual(all.map((c) => c.id).sort());

        const split = all.filter((c) => !defer.has(c.id)).length;
        expect(run.order.slice(0, split).every((id) => !defer.has(id))).toBe(true);
        expect(run.order.slice(split).every((id) => defer.has(id))).toBe(true);

        if (chosen.length === 0) {
          expect(run).toEqual(newRun(n, reviews, withTutorial));
        }
      }),
      runs(150),
    );
  });
});

describe('a run played to the end', () => {
  const pick = fc.constantFrom('right' as const, 'right' as const, 'right' as const, 'near' as const, 'elsewhere' as const, 'approve' as const);
  const picks = fc.array(pick, { minLength: 40, maxLength: 40 });

  it('never repeats a case, and ends exactly at the third miss or when every case is handled', async () => {
    await fc.assert(
      fc.property(seed, anyPool, picks, (n, all, choices) => {
        const run = newRun(n, [], all);
        const reviews: Review[] = [];
        let state = onCallState(run, reviews, all);
        expect(state.budgetLeft).toBe(ERROR_BUDGET);
        while (!state.over) {
          const { nextId, budgetLeft, points } = state;
          expect(reviews.map((r) => r.caseId)).not.toContain(nextId!);
          const c = all.find((x) => x.id === nextId)!;
          const at = reviews.length + 1;
          const review = reviewOf(c, { pick: choices[reviews.length], hintUsed: false, diagnosisCorrect: false, wait: 1 }, at, { day: '2026-12-16', mode: 'oncall', run: run.id });
          reviews.push(review);
          state = onCallState(run, reviews, all);
          expect(state.handled).toBe(reviews.length);
          expect(state.budgetLeft).toBe(budgetLeft - (isGood(review.verdict) ? 0 : 1));
          expect(state.points).toBe(points + review.points);
          expect(state.over).toBe(state.budgetLeft === 0 || state.handled === all.length);
        }
        const misses = reviews.filter((r) => !isGood(r.verdict)).length;
        expect(state.nextId).toBeNull();
        expect(state.misses).toBe(misses);
        expect(state.cleared).toBe(misses < ERROR_BUDGET && all.length > 0);
        // the page that ended it was the one that spent the budget
        if (misses === ERROR_BUDGET) expect(isGood(reviews[reviews.length - 1].verdict)).toBe(false);
      }),
      runs(150),
    );
  });

  it('defers specified cases on an existing run until all non-deferred cases are handled', async () => {
    const poolWithDefer = anyPool.chain((all) => fc.tuple(fc.constant(all), fc.subarray(all.map((c) => c.id))));
    await fc.assert(
      fc.property(seed, poolWithDefer, picks, (n, [all, chosen], choices) => {
        // Older run started without knowing about `defer`
        const run = newRun(n, [], all);
        const defer = new Set(chosen);
        const reviews: Review[] = [];
        let state = onCallState(run, reviews, all, defer);
        const played: string[] = [];

        while (!state.over) {
          const id = state.nextId!;
          expect(played).not.toContain(id);
          const nonDeferredLeft = all.some((c) => !defer.has(c.id) && !played.includes(c.id));
          if (nonDeferredLeft) expect(defer.has(id)).toBe(false);
          played.push(id);
          const c = all.find((x) => x.id === id)!;
          const review = reviewOf(c, { pick: choices[reviews.length], hintUsed: false, diagnosisCorrect: false, wait: 1 }, reviews.length + 1, { day: '2026-12-16', mode: 'oncall', run: run.id });
          reviews.push(review);
          state = onCallState(run, reviews, all, defer);
        }

        const misses = reviews.filter((r) => !isGood(r.verdict)).length;
        expect(state.nextId).toBeNull();
        expect(state.cleared).toBe(misses < ERROR_BUDGET && all.length > 0);
      }),
      runs(150),
    );
  });
});

describe('the state of a run, for any list of reviews', () => {
  const ids = ['bug-0', 'bug-1', 'clean-0', 'gone', 'constructor'];
  const library = [makeCase('bug-0', 'bug'), makeCase('bug-1', 'bug'), makeCase('clean-0', 'clean'), makeCase('bug-2', 'bug')];
  const run = { id: 'run-1', startedAt: 1, order: [...ids, 'bug-2'] };

  /** On-call reviews of a case and run that an earlier review in the list already has, on another day. */
  const repeats = (reviews: Review[]) =>
    reviews.filter((r, i) => r.mode === 'oncall' && reviews.slice(0, i).some((x) => x.mode === 'oncall' && x.caseId === r.caseId && x.run === r.run && x.day !== r.day));

  it('is tried with lists that have two reviews of one case and run on different days', async () => {
    const lists = await fc.sample(hostileReviews, { seed: 1, numRuns: 200 });
    expect(lists.filter((reviews) => repeats(reviews).some((r) => r.run === run.id)).length).toBeGreaterThan(20);
  });

  it('counts each case once, by its first review in the run', async () => {
    await fc.assert(
      fc.property(hostileReviews, (reviews) => {
        const counted = runReviewsFor(run.id, reviews);
        const own = reviews.filter((r) => r.mode === 'oncall' && r.run === run.id);
        expect(new Set(counted.map((r) => r.caseId)).size).toBe(counted.length);
        for (const r of counted) expect(own.find((x) => x.caseId === r.caseId)).toBe(r);
        expect(onCallState(run, reviews, library).handled).toBe(counted.length);
      }),
      runs(150),
    );
  });

  it('only ever loses budget, and never changes again once the budget is spent', async () => {
    await fc.assert(
      fc.property(hostileReviews, (reviews) => {
        let before = onCallState(run, [], library);
        for (let i = 1; i <= reviews.length; i++) {
          const state = onCallState(run, reviews.slice(0, i), library);
          expect(state.budgetLeft).toBeLessThanOrEqual(before.budgetLeft);
          expect(state.handled).toBeGreaterThanOrEqual(before.handled);
          if (before.budgetLeft === 0) expect(state).toEqual(before);
          expect(state.good + state.misses).toBe(state.handled);
          expect(state.budgetLeft).toBe(ERROR_BUDGET - state.misses);
          expect(state.over).toBe(state.nextId === null);
          before = state;
        }
      }),
      runs(150),
    );
  });

  it('is not touched by reviews from practice, a shift or another run, except for who was first', async () => {
    await fc.assert(
      fc.property(hostileReviews, (reviews) => {
        const own = reviews.filter((r) => r.mode === 'oncall' && r.run === run.id);
        const { points: mixed, ...rest } = onCallState(run, reviews, library);
        const { points: alone, ...ownRest } = onCallState(run, own, library);
        expect(rest).toEqual(ownRest);
        expect(mixed).toBeLessThanOrEqual(alone);
      }),
      runs(150),
    );
  });

  it('changes only nextId when defer changes, never budget, counts, points, over, or cleared', async () => {
    const deferArb = fc.subarray([...ids, 'bug-2']).map((list) => new Set(list));
    await fc.assert(
      fc.property(hostileReviews, deferArb, (reviews, defer) => {
        const { nextId: _plainNext, ...plain } = onCallState(run, reviews, library);
        const { nextId: deferredNext, ...withDefer } = onCallState(run, reviews, library, defer);
        expect(withDefer).toEqual(plain);
        expect(deferredNext === null).toBe(plain.over);
      }),
      runs(150),
    );
  });
});

describe('unplayed shift ids', () => {
  it('never includes a case reviewed in that day’s shift, and is empty once the shift is finished', async () => {
    const nonEmptyPool = pool({ min: 3, max: 12 }, { min: 2, max: 6 });
    await fc.assert(
      fc.property(day, nonEmptyPool, hostileReviews, (today, all, reviews) => {
        const pending = unplayedShiftIds(today, reviews, null, [], all);
        const doneToday = new Set(reviews.filter((r) => r.mode === 'shift' && r.day === today).map((r) => r.caseId));
        for (const id of pending) {
          expect(doneToday.has(id)).toBe(false);
        }
        const finished = [
          ...reviews,
          ...[...pending].map((id, i) =>
            reviewOf(all.find((c) => c.id === id)!, { pick: 'right', hintUsed: false, diagnosisCorrect: false, wait: 1 }, i + 1, { day: today, mode: 'shift' }),
          ),
        ];
        expect(unplayedShiftIds(today, finished, null, [], all).size).toBe(0);
      }),
      runs(100),
    );
  });
});
