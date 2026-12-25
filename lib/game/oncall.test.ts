/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { CASES } from './cases';
import { dailyCases } from './daily';
import { ERROR_BUDGET, newRun, onCallShareText, onCallState, runReviewsFor, unplayedShiftIds, type OnCallRun } from './oncall';
import type { Verdict } from './scoring';
import type { Review } from './stats';
import type { Difficulty, GameCase } from './types';

function makePool(bugs: number, cleans: number): GameCase[] {
  const out: GameCase[] = [];
  for (let i = 0; i < bugs; i++) {
    out.push({
      id: `bug-${String(i).padStart(3, '0')}`,
      kind: 'bug',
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
      difficulty: ((i % 3) + 1) as Difficulty,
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
      id: `clean-${String(i).padStart(3, '0')}`,
      kind: 'clean',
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
      difficulty: ((i % 3) + 1) as Difficulty,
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

function makeReview(overrides: Partial<Review> & { caseId: string }): Review {
  return {
    day: '2026-12-16',
    mode: 'oncall',
    at: 1000,
    seconds: 25,
    run: 'run-1',
    decision: { type: 'approve' },
    verdict: 'caught',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 100,
    ...overrides,
  };
}

function maxStreak(items: ('bug' | 'clean')[], kind: 'bug' | 'clean'): number {
  let best = 0;
  let cur = 0;
  for (const item of items) {
    if (item === kind) {
      cur += 1;
      if (cur > best) best = cur;
    } else {
      cur = 0;
    }
  }
  return best;
}

describe('newRun', () => {
  it('is deterministic for a seed, independent of input order, and includes every case once', () => {
    const pool = makePool(24, 12);
    const a = newRun(1700000000123, [], pool);
    const b = newRun(1700000000123, [], pool.slice().reverse());
    const c = newRun(1700000000124, [], pool);

    expect(a).toEqual(b);
    expect(a.startedAt).toBe(1700000000123);
    expect(a.order).toHaveLength(36);
    expect(new Set(a.order).size).toBe(36);
    expect(c.id).not.toBe(a.id);
    expect(c.order).not.toEqual(a.order);
  });

  it('puts never-reviewed cases first within each kind', () => {
    const pool = makePool(20, 10);
    const byId = new Map(pool.map((c) => [c.id, c]));
    const seenIds = new Set([...pool.slice(0, 12), ...pool.slice(20, 24)].map((c) => c.id));
    const reviews = Array.from(seenIds).map((caseId) =>
      makeReview({ caseId, mode: 'shift', run: undefined }),
    );

    for (let seed = 1; seed <= 50; seed++) {
      const run = newRun(seed, reviews, pool);
      for (const kind of ['bug', 'clean'] as const) {
        const ofKind = run.order.filter((id) => byId.get(id)!.kind === kind);
        const firstSeen = ofKind.findIndex((id) => seenIds.has(id));
        expect(ofKind.slice(firstSeen).every((id) => seenIds.has(id))).toBe(true);
        expect(ofKind.slice(0, firstSeen).every((id) => !seenIds.has(id))).toBe(true);
      }
    }
  });

  it('stays mixed when every bug was already reviewed and only clean cases are new', () => {
    // e.g. clean cases arrive in an update, or the player practised by category (bugs only)
    const pool = makePool(51, 17);
    const byId = new Map(pool.map((c) => [c.id, c]));
    const reviews = pool
      .filter((c) => c.kind === 'bug')
      .map((c) => makeReview({ caseId: c.id, mode: 'shift', run: undefined }));

    const trials = 400;
    const cleanAtPos = Array.from({ length: 10 }, () => 0);
    let approveAllScore = 0;
    for (let seed = 1; seed <= trials; seed++) {
      const order = newRun(seed, reviews, pool).order;
      order.slice(0, 10).forEach((id, i) => {
        if (byId.get(id)!.kind === 'clean') cleanAtPos[i] += 1;
      });
      // approving everything must not be a winning strategy
      let misses = 0;
      for (const id of order) {
        if (byId.get(id)!.kind === 'clean') approveAllScore += 1;
        else if (++misses === ERROR_BUDGET) break;
      }
    }
    for (const count of cleanAtPos) {
      expect(count / trials).toBeGreaterThan(0.15);
      expect(count / trials).toBeLessThan(0.38);
    }
    expect(approveAllScore / trials).toBeLessThan(2);
  });

  it('does not let the kinds seen so far predict the next one', () => {
    const pool = makePool(51, 17);
    const byId = new Map(pool.map((c) => [c.id, c]));
    // P(next is clean) after a clean, and after a long run of bugs
    let afterClean = 0;
    let afterCleanHits = 0;
    let afterFourBugs = 0;
    let afterFourBugsHits = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const kinds = newRun(seed, [], pool).order.map((id) => byId.get(id)!.kind);
      let bugRun = 0;
      for (let i = 1; i < 25; i++) {
        bugRun = kinds[i - 1] === 'bug' ? bugRun + 1 : 0;
        if (kinds[i - 1] === 'clean') {
          afterClean += 1;
          if (kinds[i] === 'clean') afterCleanHits += 1;
        }
        if (bugRun >= 4) {
          afterFourBugs += 1;
          if (kinds[i] === 'clean') afterFourBugsHits += 1;
        }
      }
    }
    // base rate is 17/68 = 25%
    expect(afterCleanHits / afterClean).toBeGreaterThan(0.17);
    expect(afterFourBugsHits / afterFourBugs).toBeLessThan(0.33);
  });

  it('keeps bugs and cleans well mixed without positional bias across seeds', () => {
    const pool = makePool(30, 15); // 2:1 bug:clean
    const byId = new Map(pool.map((c) => [c.id, c]));
    const cleanAtPos = Array.from({ length: pool.length }, () => 0);
    const trials = 300;

    for (let seed = 1; seed <= trials; seed++) {
      const run = newRun(seed, [], pool);
      const kinds = run.order.map((id) => byId.get(id)!.kind);

      // No very long streaks of either kind
      expect(maxStreak(kinds, 'clean')).toBeLessThanOrEqual(3);
      expect(maxStreak(kinds, 'bug')).toBeLessThanOrEqual(10);

      kinds.forEach((k, idx) => {
        if (k === 'clean') cleanAtPos[idx] += 1;
      });
    }

    // Every position should have clean frequency near 1/3 (never 0% or 100%)
    for (const count of cleanAtPos) {
      const rate = count / trials;
      expect(rate).toBeGreaterThan(0.2);
      expect(rate).toBeLessThan(0.47);
    }
  });

  it('opens with the first five easiest first, then mixes the rest', () => {
    const pool = makePool(30, 15);
    const byId = new Map(pool.map((c) => [c.id, c]));

    let nonMonotonicTailRuns = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const diffs = newRun(seed, [], pool).order.map((id) => byId.get(id)!.difficulty);
      const early = diffs.slice(0, 5);
      expect(early).toEqual(early.slice().sort((a, b) => a - b));

      // Tail should be genuinely mixed, not sorted ascending
      const tail = diffs.slice(5);
      const sortedTail = tail.slice().sort((a, b) => a - b);
      if (tail.some((d, i) => d !== sortedTail[i])) nonMonotonicTailRuns += 1;
    }
    expect(nonMonotonicTailRuns).toBe(30);
  });

  it('does not make difficulty a tell for bug or clean in the opening pages', () => {
    // No easy clean cases at all: an "easiest of each kind" warm-up would make every
    // medium case in the first five a clean one.
    const pool = makePool(30, 15).map((c) =>
      c.kind === 'clean' ? { ...c, difficulty: (c.difficulty === 1 ? 2 : c.difficulty) as Difficulty } : c,
    );
    const byId = new Map(pool.map((c) => [c.id, c]));
    const medium = pool.filter((c) => c.difficulty === 2);
    const baseRate = medium.filter((c) => c.kind === 'clean').length / medium.length;

    let seen = 0;
    let clean = 0;
    for (let seed = 1; seed <= 600; seed++) {
      for (const id of newRun(seed, [], pool).order.slice(0, 5)) {
        const c = byId.get(id)!;
        if (c.difficulty !== 2) continue;
        seen += 1;
        if (c.kind === 'clean') clean += 1;
      }
    }
    expect(Math.abs(clean / seen - baseRate)).toBeLessThan(0.08);
  });

  it('handles empty pools and all-bug pools cleanly', () => {
    expect(newRun(1, [], []).order).toEqual([]);
    const bugOnly = makePool(12, 0);
    const run = newRun(1, [], bugOnly);
    expect(run.order).toHaveLength(12);
    expect(new Set(run.order).size).toBe(12);
  });

  it('places deferred unplayed shift cases after all non-shift cases', () => {
    const pool = makePool(48, 17);
    const defer = new Set([pool[0].id, pool[1].id, pool[2].id, pool[48].id, pool[49].id]);
    // Simulate 10 completed shifts (50 reviewed cases), leaving the 5 deferred cases unreviewed
    const reviews = pool
      .filter((c) => !defer.has(c.id))
      .slice(0, 50)
      .map((c) => makeReview({ caseId: c.id, mode: 'shift', run: undefined }));

    const nonDeferredCount = pool.length - defer.size;
    for (let seed = 1; seed <= 50; seed++) {
      const { order } = newRun(seed, reviews, pool, defer);
      expect(order).toHaveLength(pool.length);
      expect(new Set(order).size).toBe(pool.length);
      const firstDeferred = order.findIndex((id) => defer.has(id));
      expect(firstDeferred).toBe(nonDeferredCount);
      expect(order.slice(0, nonDeferredCount).every((id) => !defer.has(id))).toBe(true);
      expect(order.slice(nonDeferredCount).every((id) => defer.has(id))).toBe(true);
    }

    // Also holds when fewer than five non-deferred cases exist (warm-up must not hoist deferred easy cases)
    const small = makePool(4, 2);
    const smallDefer = new Set([small[0].id, small[3].id, small[4].id]); // includes difficulty-1 cases
    for (let seed = 1; seed <= 20; seed++) {
      const { order } = newRun(seed, [], small, smallDefer);
      const split = small.length - smallDefer.size;
      expect(order.slice(0, split).every((id) => !smallDefer.has(id))).toBe(true);
      expect(order.slice(split).every((id) => smallDefer.has(id))).toBe(true);
    }
  });

  it('behaves identically when no cases are deferred (e.g. after the shift finishes)', () => {
    const pool = makePool(24, 12);
    const reviews = pool.slice(0, 10).map((c) => makeReview({ caseId: c.id, mode: 'shift', run: undefined }));
    for (let seed = 1; seed <= 20; seed++) {
      expect(newRun(seed, reviews, pool, new Set())).toEqual(newRun(seed, reviews, pool));
      expect(newRun(seed, reviews, pool, new Set(['unknown-id']))).toEqual(newRun(seed, reviews, pool));
    }
  });

  it('handles deferring the entire pool cleanly', () => {
    const pool = makePool(3, 2);
    const allIds = new Set(pool.map((c) => c.id));
    const run = newRun(7, [], pool, allIds);
    expect(run.order).toHaveLength(pool.length);
    expect(new Set(run.order)).toEqual(allIds);
  });
});

describe('onCallState', () => {
  const pool = makePool(4, 2);
  const run: OnCallRun = {
    id: 'run-42',
    startedAt: 42,
    order: pool.map((c) => c.id),
  };

  it('starts fresh with full error budget and ignores reviews from other runs or modes', () => {
    const noise: Review[] = [
      makeReview({ caseId: pool[0].id, mode: 'shift', run: undefined, verdict: 'got-through' }),
      makeReview({ caseId: pool[1].id, mode: 'practice', run: undefined, verdict: 'false-alarm' }),
      makeReview({ caseId: pool[2].id, mode: 'oncall', run: 'run-other', verdict: 'got-through' }),
    ];

    expect(onCallState(run, noise, pool)).toEqual({
      handled: 0,
      good: 0,
      misses: 0,
      budgetLeft: ERROR_BUDGET,
      points: 0,
      nextId: pool[0].id,
      over: false,
      cleared: false,
    });
  });

  it('burns budget on got-through, false-alarm, and wrong-line and ends when budget hits 0', () => {
    const verdicts: Verdict[] = ['caught', 'wrong-line', 'close', 'false-alarm', 'got-through'];
    const reviews = verdicts.map((verdict, i) =>
      makeReview({
        caseId: pool[i].id,
        run: run.id,
        at: 100 + i,
        verdict,
        points: verdict === 'caught' ? 150 : verdict === 'close' ? 90 : verdict === 'wrong-line' ? 20 : 0,
      }),
    );

    const mid = onCallState(run, reviews.slice(0, 4), pool);
    expect(mid).toEqual({
      handled: 4,
      good: 2,
      misses: 2,
      budgetLeft: 1,
      points: 260,
      nextId: pool[4].id,
      over: false,
      cleared: false,
    });

    const end = onCallState(run, reviews, pool);
    expect(end).toEqual({
      handled: 5,
      good: 2,
      misses: 3,
      budgetLeft: 0,
      points: 260,
      nextId: null,
      over: true,
      cleared: false,
    });
  });

  it('marks the run cleared when every known case is handled within error budget', () => {
    const reviews = pool.map((c, i) =>
      makeReview({
        caseId: c.id,
        run: run.id,
        at: 100 + i,
        verdict: i === 2 ? 'wrong-line' : c.kind === 'bug' ? 'caught' : 'clean-approve',
        points: i === 2 ? 20 : 100,
      }),
    );

    expect(onCallState(run, reviews, pool)).toEqual({
      handled: 6,
      good: 5,
      misses: 1,
      budgetLeft: 2,
      points: 520,
      nextId: null,
      over: true,
      cleared: true,
    });
  });

  it('earns points only for first attempts, but every page counts toward the run', () => {
    const reviews: Review[] = [
      // seen before in a shift: counts for the run, earns nothing here
      makeReview({ caseId: pool[0].id, mode: 'shift', run: undefined, at: 10, verdict: 'got-through', points: 0 }),
      makeReview({ caseId: pool[0].id, run: run.id, at: 100, verdict: 'caught', points: 150 }),
      makeReview({ caseId: pool[1].id, run: run.id, at: 101, verdict: 'caught', points: 200 }),
    ];
    const state = onCallState(run, reviews, pool);
    expect(state.handled).toBe(2);
    expect(state.good).toBe(2);
    expect(state.points).toBe(200);
  });

  it('ignores pages recorded after the budget ran out', () => {
    const verdicts: Verdict[] = ['got-through', 'false-alarm', 'wrong-line', 'caught', 'caught'];
    const reviews = verdicts.map((verdict, i) =>
      makeReview({ caseId: pool[i].id, run: run.id, at: 100 + i, verdict, points: verdict === 'caught' ? 100 : 0 }),
    );
    expect(onCallState(run, reviews, pool)).toEqual({
      handled: 3,
      good: 0,
      misses: 3,
      budgetLeft: 0,
      points: 0,
      nextId: null,
      over: true,
      cleared: false,
    });
  });

  it('runReviewsFor keeps only the first review of each case in the run and stops at the third miss', () => {
    const reviews = [
      makeReview({ caseId: pool[0].id, mode: 'practice', run: undefined, at: 50 }),
      makeReview({ caseId: pool[0].id, run: 'run-other', at: 60 }),
      makeReview({ caseId: pool[0].id, run: run.id, day: '2026-12-16', verdict: 'caught', at: 100 }),
      makeReview({ caseId: pool[0].id, run: run.id, day: '2026-12-17', verdict: 'got-through', at: 110 }),
      makeReview({ caseId: pool[1].id, run: run.id, verdict: 'got-through', at: 120 }),
      makeReview({ caseId: pool[2].id, run: run.id, verdict: 'false-alarm', at: 130 }),
      makeReview({ caseId: pool[3].id, run: run.id, verdict: 'wrong-line', at: 140 }),
      makeReview({ caseId: pool[4].id, run: run.id, verdict: 'caught', at: 150 }),
    ];
    const kept = runReviewsFor(run.id, reviews);
    expect(kept.map((r) => [r.caseId, r.day, r.verdict])).toEqual([
      [pool[0].id, '2026-12-16', 'caught'],
      [pool[1].id, '2026-12-16', 'got-through'],
      [pool[2].id, '2026-12-16', 'false-alarm'],
      [pool[3].id, '2026-12-16', 'wrong-line'],
    ]);
    expect(kept).toHaveLength(onCallState(run, reviews, pool).handled);
  });

  it('skips unknown case ids in an old run without crashing', () => {
    const oldRun: OnCallRun = {
      id: 'run-old',
      startedAt: 1,
      order: ['deleted-1', pool[0].id, 'deleted-2', pool[1].id],
    };

    expect(onCallState(oldRun, [], pool).nextId).toBe(pool[0].id);

    const afterFirst = [
      makeReview({ caseId: pool[0].id, run: oldRun.id, verdict: 'caught', points: 100 }),
    ];
    expect(onCallState(oldRun, afterFirst, pool).nextId).toBe(pool[1].id);

    const afterBoth = [
      ...afterFirst,
      makeReview({ caseId: pool[1].id, run: oldRun.id, verdict: 'caught', points: 100 }),
    ];
    const done = onCallState(oldRun, afterBoth, pool);
    expect(done.nextId).toBeNull();
    expect(done.over).toBe(true);
    expect(done.cleared).toBe(true);
  });

  it('defers unplayed shift cases on a carried-over run until all other cases are handled', () => {
    const defer = new Set([pool[0].id, pool[2].id]);
    const reviews: Review[] = [];
    const seenOrder: string[] = [];

    while (true) {
      const state = onCallState(run, reviews, pool, defer);
      if (state.over) {
        expect(state.cleared).toBe(true);
        break;
      }
      seenOrder.push(state.nextId!);
      reviews.push(makeReview({ caseId: state.nextId!, run: run.id, verdict: 'caught', points: 100 }));
    }

    expect(seenOrder).toEqual([pool[1].id, pool[3].id, pool[4].id, pool[5].id, pool[0].id, pool[2].id]);
  });

  it('resumes deferred cases in their run order once they leave the deferred set', () => {
    const firstDefer = new Set([pool[0].id, pool[2].id]);
    expect(onCallState(run, [], pool, firstDefer).nextId).toBe(pool[1].id);

    const afterOne = [makeReview({ caseId: pool[1].id, run: run.id, verdict: 'caught', points: 100 })];
    // Still deferred: skips pool[0] and pool[2] to pool[3]
    expect(onCallState(run, afterOne, pool, firstDefer).nextId).toBe(pool[3].id);

    // Once pool[0] is played in today's shift, it is no longer deferred and comes up next
    const partialDefer = new Set([pool[2].id]);
    expect(onCallState(run, afterOne, pool, partialDefer).nextId).toBe(pool[0].id);

    // Once today's shift finishes completely, defer is empty and behaves identically to omitting it
    expect(onCallState(run, afterOne, pool, new Set())).toEqual(onCallState(run, afterOne, pool));
  });

  it('handles an out-of-order review in the run without skipping earlier cases or repeating it', () => {
    // Player answers pool[2] (e.g. from a reloaded open page after nextId moved to pool[0])
    const reviews = [makeReview({ caseId: pool[2].id, run: run.id, verdict: 'caught', points: 100 })];
    expect(onCallState(run, reviews, pool).nextId).toBe(pool[0].id);

    const afterFirstTwo = [
      ...reviews,
      makeReview({ caseId: pool[0].id, run: run.id, verdict: 'caught', points: 100 }),
      makeReview({ caseId: pool[1].id, run: run.id, verdict: 'caught', points: 100 }),
    ];
    // pool[2] is already done, so nextId advances past it to pool[3]
    expect(onCallState(run, afterFirstTwo, pool).nextId).toBe(pool[3].id);
  });
});

describe('unplayedShiftIds', () => {
  const day = '2026-12-16';
  const nextDay = '2026-12-17';

  it('uses the saved shift pack when present, even when it differs from dailyCases', () => {
    const customIds = CASES.slice(0, 5).map((c) => c.id);
    const computedIds = dailyCases(day).map((c) => c.id);
    expect(customIds).not.toEqual(computedIds);

    const saved = { day, ids: customIds };
    expect(unplayedShiftIds(day, [], saved)).toEqual(new Set(customIds));

    // Only reviews from today's shift remove cases from the unplayed set
    const reviews: Review[] = [
      makeReview({ caseId: customIds[0], day, mode: 'shift', run: undefined }),
      makeReview({ caseId: customIds[1], day, mode: 'practice', run: undefined }),
      makeReview({ caseId: customIds[2], day, mode: 'oncall', run: 'run-1' }),
      makeReview({ caseId: customIds[3], day: nextDay, mode: 'shift', run: undefined }),
    ];
    expect(unplayedShiftIds(day, reviews, saved)).toEqual(new Set(customIds.slice(1)));

    // Once every case in the saved pack is reviewed in today's shift, nothing is deferred
    const allDone = customIds.map((caseId) => makeReview({ caseId, day, mode: 'shift', run: undefined }));
    expect(unplayedShiftIds(day, allDone, saved)).toEqual(new Set());
  });

  it('uses a saved pack from packs when shift is for another day, and falls back to dailyCases when none is saved', () => {
    const customIds = CASES.slice(0, 5).map((c) => c.id);
    const otherShift = { day: nextDay, ids: dailyCases(nextDay).map((c) => c.id) };

    expect(unplayedShiftIds(day, [], otherShift, [{ day, ids: customIds }])).toEqual(new Set(customIds));
    expect(unplayedShiftIds(day, [], otherShift, [])).toEqual(new Set(dailyCases(day).map((c) => c.id)));
  });

  it('handles removed cases in a saved pack the same way the queue does', () => {
    const alive = dailyCases(day).map((c) => c.id).slice(0, 3);
    const saved = { day, ids: ['gone-done', ...alive, 'gone-open'] };
    const reviews = [
      makeReview({ caseId: 'gone-done', day, mode: 'shift', run: undefined }),
      makeReview({ caseId: alive[0], day, mode: 'shift', run: undefined }),
    ];
    const pending = unplayedShiftIds(day, reviews, saved);
    expect(pending.size).toBe(3);
    expect(pending.has('gone-done')).toBe(false);
    expect(pending.has('gone-open')).toBe(false);
    expect(pending.has(alive[0])).toBe(false);
    expect(pending.has(alive[1])).toBe(true);
    expect(pending.has(alive[2])).toBe(true);
  });
});

describe('onCallShareText', () => {
  it('sums up the run and ends with the public link only when there is one', () => {
    const reviews = CASES.slice(0, 8).map((c, i) => makeReview({ caseId: c.id, verdict: i < 6 ? 'caught' : 'got-through' }));
    const run: OnCallRun = { id: 'run-1', startedAt: 1, order: reviews.map((r) => r.caseId) };
    const plain = 'Got Through, on call\n6 of 8 handled well\nError budget left: 1 of 3';
    expect(onCallShareText(onCallState(run, reviews), '')).toBe(plain);
    const text = onCallShareText(onCallState(run, reviews), 'https://play.example');
    expect(text).toBe(`${plain}\nhttps://play.example`);
    for (const c of CASES) for (const secret of [c.id, c.title, c.repo]) expect(text).not.toContain(secret);
  });
});
