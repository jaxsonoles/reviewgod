/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { CASES, TUTORIAL_CASE_ID } from '@/lib/game/cases';
import { dailyCases, LAUNCH_DAY, type SavedShift } from '@/lib/game/daily';
import { unplayedShiftIds } from '@/lib/game/oncall';
import type { Verdict } from '@/lib/game/scoring';
import type { Review } from '@/lib/game/stats';
import { mockReactNative } from '../test-mocks';
import { pendingShiftIds } from './practice';

mockReactNative();
const { firstReview, firstReviewMap, reviewHref, savedAnswer, shiftFor, shiftReview } = await import('./progress');

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    caseId: CASES[0].id,
    day: LAUNCH_DAY,
    mode: 'shift',
    at: 1000,
    seconds: 20,
    decision: { type: 'approve' },
    verdict: 'clean-approve',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 100,
    ...overrides,
  };
}

describe('firstReview and firstReviewMap', () => {
  it('returns null / empty map when there are no reviews or the case is absent', () => {
    expect(firstReview([], 'missing')).toBeNull();
    expect(firstReviewMap([]).size).toBe(0);
    expect(firstReview([makeReview({ caseId: 'a' })], 'b')).toBeNull();
  });

  it('picks the first review in recorded order, even if a later retry has an earlier timestamp', () => {
    const first = makeReview({ caseId: 'a', at: 5000, verdict: 'got-through', points: 0 });
    const laterWithEarlierClock = makeReview({ caseId: 'a', at: 1000, verdict: 'caught', points: 100 });
    const other = makeReview({ caseId: 'b', at: 2000, verdict: 'close', points: 60 });
    const reviews = [first, laterWithEarlierClock, other];

    expect(firstReview(reviews, 'a')).toBe(first);
    expect(firstReview(reviews, 'b')).toBe(other);

    const map = firstReviewMap(reviews);
    expect(map.size).toBe(2);
    expect(map.get('a')).toBe(first);
    expect(map.get('b')).toBe(other);
  });
});

describe('shiftReview', () => {
  it('matches only shift-mode reviews for the exact caseId and day', () => {
    const practiceSameDay = makeReview({ caseId: 'c1', mode: 'practice', day: LAUNCH_DAY });
    const oncallSameDay = makeReview({ caseId: 'c1', mode: 'oncall', day: LAUNCH_DAY, run: 'r1' });
    const shiftOtherDay = makeReview({ caseId: 'c1', mode: 'shift', day: '2026-12-17' });
    const shiftOtherCase = makeReview({ caseId: 'c2', mode: 'shift', day: LAUNCH_DAY });
    const match = makeReview({ caseId: 'c1', mode: 'shift', day: LAUNCH_DAY, at: 100 });
    const duplicate = makeReview({ caseId: 'c1', mode: 'shift', day: LAUNCH_DAY, at: 200 });

    const reviews = [practiceSameDay, oncallSameDay, shiftOtherDay, shiftOtherCase, match, duplicate];
    expect(shiftReview(reviews, 'c1', LAUNCH_DAY)).toBe(match);
    expect(shiftReview([practiceSameDay, oncallSameDay, shiftOtherDay], 'c1', LAUNCH_DAY)).toBeNull();
  });
});

describe('savedAnswer', () => {
  const page = { caseId: 'a', shiftDay: null, run: null };
  const practice = makeReview({ caseId: 'a', mode: 'practice', at: 1 });
  const shift = makeReview({ caseId: 'a', mode: 'shift', at: 2 });
  const oncall = makeReview({ caseId: 'a', mode: 'oncall', run: 'run-1', at: 3 });

  it('of an undecided page is the review that a reload would open it with', () => {
    const all = [practice, shift, oncall];
    expect(savedAnswer(all, { ...page, mode: 'shift', shiftDay: LAUNCH_DAY }, null)).toBe(shift);
    expect(savedAnswer(all, { ...page, mode: 'oncall', run: 'run-1' }, null)).toBe(oncall);
    expect(savedAnswer(all, { ...page, mode: 'practice' }, null)).toBe(practice);
    expect(savedAnswer([shift], { ...page, mode: 'practice' }, null)).toBe(shift);
  });

  it('is not one from another day, another run, another mode or another case', () => {
    const all = [practice, shift, oncall];
    expect(savedAnswer(all, { ...page, mode: 'shift', shiftDay: '2026-12-17' }, null)).toBeNull();
    expect(savedAnswer(all, { ...page, mode: 'oncall', run: 'run-2' }, null)).toBeNull();
    expect(savedAnswer([practice, shift], { ...page, mode: 'oncall', run: 'run-1' }, null)).toBeNull();
    expect(savedAnswer(all, { ...page, caseId: 'b', mode: 'practice' }, null)).toBeNull();
  });

  it('of a page that shows an answer is only ever the one saved in its place', () => {
    const shown = makeReview({ caseId: 'a', mode: 'practice', at: 9, points: 150 });
    expect(savedAnswer([shift, practice], { ...page, mode: 'practice' }, shown)).toBe(practice);
    expect(savedAnswer([shift, shown], { ...page, mode: 'practice' }, shown)).toBe(shown);
    // After a reset there is none, and the page stays as it is.
    expect(savedAnswer([shift], { ...page, mode: 'practice' }, shown)).toBeNull();
  });
});

describe('shiftFor', () => {
  it('uses the saved pack for that day and falls back to dailyCases when saved is null or for another day', () => {
    const customIds = CASES.slice(0, 5).map((c) => c.id);
    const saved: SavedShift = { day: LAUNCH_DAY, ids: customIds };

    const fromSaved = shiftFor([], saved, LAUNCH_DAY);
    expect(fromSaved.day).toBe(LAUNCH_DAY);
    expect(fromSaved.entries.map((e) => e.case.id)).toEqual(customIds);
    expect(fromSaved.done).toBe(0);
    expect(fromSaved.good).toBe(0);
    expect(fromSaved.total).toBe(5);
    expect(fromSaved.next).toBe(0);
    expect(fromSaved.complete).toBe(false);

    const expectedDaily = dailyCases(LAUNCH_DAY).map((c) => c.id);
    expect(shiftFor([], null, LAUNCH_DAY).entries.map((e) => e.case.id)).toEqual(expectedDaily);
    expect(
      shiftFor([], { day: '2026-12-15', ids: customIds }, LAUNCH_DAY).entries.map((e) => e.case.id),
    ).toEqual(expectedDaily);
  });

  it('tracks done, good, next, and complete across partial and finished shifts while ignoring practice and oncall reviews', () => {
    const ids = CASES.slice(0, 5).map((c) => c.id);
    const saved: SavedShift = { day: LAUNCH_DAY, ids };

    // Practice/oncall reviews on the same day do not count toward today's shift.
    const nonShift = [
      makeReview({ caseId: ids[0], mode: 'practice', day: LAUNCH_DAY, verdict: 'caught' }),
      makeReview({ caseId: ids[1], mode: 'oncall', day: LAUNCH_DAY, run: 'r1', verdict: 'caught' }),
    ];
    const untouched = shiftFor(nonShift, saved, LAUNCH_DAY);
    expect(untouched.done).toBe(0);
    expect(untouched.next).toBe(0);
    expect(untouched.complete).toBe(false);

    // Out-of-order completion: indices 0 and 2 done -> next points to index 1.
    const partialReviews = [
      ...nonShift,
      makeReview({ caseId: ids[0], mode: 'shift', day: LAUNCH_DAY, verdict: 'caught' }),
      makeReview({ caseId: ids[2], mode: 'shift', day: LAUNCH_DAY, verdict: 'wrong-line' }),
    ];
    const partial = shiftFor(partialReviews, saved, LAUNCH_DAY);
    expect(partial.done).toBe(2);
    expect(partial.good).toBe(1); // caught is good; wrong-line is not
    expect(partial.next).toBe(1);
    expect(partial.complete).toBe(false);
    expect(partial.entries[0].review?.verdict).toBe('caught');
    expect(partial.entries[1].review).toBeNull();
    expect(partial.entries[2].review?.verdict).toBe('wrong-line');

    // Finish all 5 with a mix of good and non-good verdicts.
    const verdicts: Verdict[] = ['caught', 'close', 'wrong-line', 'got-through', 'clean-approve'];
    const allDone = ids.map((id, i) =>
      makeReview({ caseId: id, mode: 'shift', day: LAUNCH_DAY, verdict: verdicts[i] }),
    );
    const finished = shiftFor(allDone, saved, LAUNCH_DAY);
    expect(finished.done).toBe(5);
    expect(finished.good).toBe(3); // caught, close, clean-approve
    expect(finished.total).toBe(5);
    expect(finished.next).toBe(-1);
    expect(finished.complete).toBe(true);
  });

  it('keeps a removed case that was already reviewed in done/good/total without reopening a finished shift', () => {
    const activeIds = CASES.slice(0, 4).map((c) => c.id);
    const removedId = 'retired-removed-case-id';
    const saved: SavedShift = { day: LAUNCH_DAY, ids: [...activeIds, removedId] };

    const reviews = [
      ...activeIds.map((id) => makeReview({ caseId: id, mode: 'shift', day: LAUNCH_DAY, verdict: 'caught' })),
      makeReview({ caseId: removedId, mode: 'shift', day: LAUNCH_DAY, verdict: 'clean-approve' }),
    ];

    const shift = shiftFor(reviews, saved, LAUNCH_DAY);
    expect(shift.entries.map((e) => e.case.id)).toEqual(activeIds);
    expect(shift.done).toBe(5);
    expect(shift.good).toBe(5);
    expect(shift.total).toBe(5);
    expect(shift.next).toBe(-1);
    expect(shift.complete).toBe(true);
  });

  it('replaces an unreviewed removed case id in the saved shift with a live spare from dailyCases', () => {
    const activeIds = CASES.slice(0, 4).map((c) => c.id);
    const removedId = 'retired-unreviewed-case-id';
    const saved: SavedShift = { day: LAUNCH_DAY, ids: [...activeIds, removedId] };

    const shift = shiftFor([], saved, LAUNCH_DAY);
    expect(shift.total).toBe(5);
    expect(shift.entries.length).toBe(5);
    expect(shift.entries.map((e) => e.case.id)).not.toContain(removedId);
    expect(shift.entries.slice(0, 4).map((e) => e.case.id)).toEqual(activeIds);
    expect(shift.complete).toBe(false);
  });

  it('matches unplayedShiftIds on first render for a pre-packs save with a shift review for today', () => {
    const dailyIds = new Set(dailyCases(LAUNCH_DAY).map((c) => c.id));
    const extra = CASES.find((c) => c.id !== TUTORIAL_CASE_ID && !dailyIds.has(c.id))!;
    const reviews = [makeReview({ caseId: extra.id, mode: 'shift', day: LAUNCH_DAY })];
    const yesterdayShift: SavedShift = { day: '2026-12-15', ids: CASES.slice(0, 5).map((c) => c.id) };

    const fromUnplayed = unplayedShiftIds(LAUNCH_DAY, reviews, null, []);
    const fromShiftFor = pendingShiftIds(shiftFor(reviews, null, LAUNCH_DAY));
    expect(fromShiftFor).toEqual(fromUnplayed);
    expect(fromShiftFor.size).toBe(4);
    expect(fromShiftFor.has(extra.id)).toBe(false);

    // Same when `shift` still points to yesterday and `packs` is empty
    expect(pendingShiftIds(shiftFor(reviews, yesterdayShift, LAUNCH_DAY))).toEqual(
      unplayedShiftIds(LAUNCH_DAY, reviews, yesterdayShift, []),
    );

    // Same when today's pack lives in `packs` while `shift` points to another day
    const customIds = CASES.slice(0, 5).map((c) => c.id);
    const packs: SavedShift[] = [{ day: LAUNCH_DAY, ids: customIds }];
    expect(pendingShiftIds(shiftFor([], yesterdayShift, LAUNCH_DAY, packs))).toEqual(
      unplayedShiftIds(LAUNCH_DAY, [], yesterdayShift, packs),
    );
  });
});

describe('reviewHref', () => {
  it('builds the base route params and includes pos, retry, and day only when given', () => {
    expect(reviewHref('case-1', 'shift')).toEqual({
      pathname: '/review/[id]',
      params: { id: 'case-1', mode: 'shift' },
    });

    expect(reviewHref('case-1', 'shift', { pos: 3 })).toEqual({
      pathname: '/review/[id]',
      params: { id: 'case-1', mode: 'shift', pos: '3' },
    });

    expect(reviewHref('case-1', 'practice', { retry: true })).toEqual({
      pathname: '/review/[id]',
      params: { id: 'case-1', mode: 'practice', retry: '1' },
    });

    expect(reviewHref('case-1', 'oncall', { pos: 2, retry: true })).toEqual({
      pathname: '/review/[id]',
      params: { id: 'case-1', mode: 'oncall', pos: '2', retry: '1' },
    });

    expect(reviewHref('case-1', 'practice', { day: '2026-12-16' })).toEqual({
      pathname: '/review/[id]',
      params: { id: 'case-1', mode: 'practice', day: '2026-12-16' },
    });

    // Falsy optional values are omitted rather than serialized as "0" / "false" / "".
    expect(reviewHref('case-1', 'practice', { pos: 0, retry: false })).toEqual({
      pathname: '/review/[id]',
      params: { id: 'case-1', mode: 'practice' },
    });
  });
});
