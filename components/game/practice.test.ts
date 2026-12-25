/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import type { Review } from '@/lib/game/stats';
import type { Difficulty, GameCase } from '@/lib/game/types';
import { nextUnreviewed, pendingShiftIds } from './practice';
import type { Shift } from './progress';

function makeCase(id: string, difficulty: Difficulty): GameCase {
  return {
    id,
    kind: 'bug',
    repo: 'org/repo',
    license: 'MIT',
    title: id,
    pr: null,
    original: { sha: 'a'.repeat(40), url: 'https://example.com/c', date: '2024-01-01T00:00:00Z', subject: 's' },
    files: [],
    hiddenFiles: 0,
    prompt: 'p',
    hint: 'h',
    category: 'edge-case',
    difficulty,
    answer: [{ path: 'a.py', side: 'new', line: 1 }],
    near: [],
    diagnosis: { question: 'q', options: ['a', 'b'], correct: 0 },
    outcome: { type: 'held', checked: '2026-01-01', headSha: 'b'.repeat(40) },
    happened: 'h',
    why: 'w',
    lesson: 'l',
    links: [],
  };
}

function makeReview(caseId: string, mode: Review['mode'] = 'practice'): Review {
  return {
    caseId,
    day: '2026-12-16',
    mode,
    at: 1000,
    seconds: 30,
    decision: { type: 'approve' },
    verdict: 'got-through',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 0,
  };
}

function makeShift(entries: { case: GameCase; reviewed?: boolean }[]): Shift {
  const mapped = entries.map((e) => ({
    case: e.case,
    review: e.reviewed ? makeReview(e.case.id, 'shift') : null,
  }));
  const done = mapped.filter((e) => e.review !== null).length;
  const next = mapped.findIndex((e) => e.review === null);
  return {
    day: '2026-12-16',
    entries: mapped,
    done,
    good: 0,
    total: mapped.length,
    next,
    complete: mapped.length > 0 && next === -1,
  };
}

describe('pendingShiftIds', () => {
  it('returns only the ids of shift entries that have not been reviewed yet', () => {
    const a = makeCase('a', 1);
    const b = makeCase('b', 2);
    const c = makeCase('c', 3);
    const shift = makeShift([
      { case: a, reviewed: true },
      { case: b, reviewed: false },
      { case: c, reviewed: false },
    ]);

    expect(pendingShiftIds(shift)).toEqual(new Set(['b', 'c']));
  });

  it('returns an empty set for an empty or completed shift', () => {
    const a = makeCase('a', 1);
    expect(pendingShiftIds(makeShift([]))).toEqual(new Set());
    expect(pendingShiftIds(makeShift([{ case: a, reviewed: true }]))).toEqual(new Set());
  });
});

describe('nextUnreviewed', () => {
  it('returns null for an empty pool or when every case is pending in today’s shift', () => {
    const a = makeCase('a', 1);
    const b = makeCase('b', 2);
    expect(nextUnreviewed([], makeShift([]), undefined, [])).toBeNull();
    expect(nextUnreviewed([], makeShift([{ case: a }, { case: b }]), undefined, [a, b])).toBeNull();
  });

  it('skips `after` even when it is the only remaining unreviewed case', () => {
    const only = makeCase('only', 1);
    expect(nextUnreviewed([], makeShift([]), 'only', [only])).toBeNull();
  });

  it('treats reviews from shift, practice, and oncall as already seen', () => {
    const a = makeCase('a', 1);
    const b = makeCase('b', 1);
    const c = makeCase('c', 1);
    const d = makeCase('d', 3);
    const reviews = [makeReview('a', 'shift'), makeReview('b', 'practice'), makeReview('c', 'oncall')];

    expect(nextUnreviewed(reviews, makeShift([]), undefined, [a, b, c, d])?.id).toBe('d');
  });

  it('ignores an `after` id that is absent or already reviewed, and tolerates duplicate reviews', () => {
    const a = makeCase('a', 2);
    const b = makeCase('b', 2);
    const reviews = [makeReview('a', 'practice'), makeReview('a', 'oncall')];

    expect(nextUnreviewed(reviews, makeShift([]), 'nonexistent', [a, b])?.id).toBe('b');
    expect(nextUnreviewed(reviews, makeShift([]), 'a', [a, b])?.id).toBe('b');
  });

  it('picks the first case in bundle order among the lowest remaining difficulty tier when no Easy cases remain', () => {
    const h1 = makeCase('h1', 3);
    const h2 = makeCase('h2', 3);
    const m1 = makeCase('m1', 2);
    const m2 = makeCase('m2', 2);
    expect(nextUnreviewed([], makeShift([]), undefined, [h1, m1, h2, m2])?.id).toBe('m1');
    expect(nextUnreviewed([makeReview('m1'), makeReview('m2')], makeShift([]), undefined, [h1, m1, h2, m2])?.id).toBe(
      'h1',
    );
  });

  it('property: never returns a reviewed case, a pending shift case, or `after`, and always picks the minimum eligible difficulty', async () => {
    const diffArb = fc.constantFrom<Difficulty>(1, 2, 3);
    const specArb = fc.array(
      fc.record({
        difficulty: diffArb,
        reviewed: fc.boolean(),
        inShift: fc.boolean(),
        shiftDone: fc.boolean(),
      }),
      { minLength: 0, maxLength: 20 },
    );

    await fc.assert(
      fc.property(specArb, fc.integer({ min: -1, max: 19 }), (specs, afterIdx) => {
        const pool = specs.map((s, i) => makeCase(`case-${i}`, s.difficulty));
        const reviews = specs.flatMap((s, i) => (s.reviewed ? [makeReview(`case-${i}`)] : []));
        const shift = makeShift(
          specs.flatMap((s, i) => (s.inShift ? [{ case: pool[i], reviewed: s.shiftDone }] : [])),
        );
        const after = afterIdx >= 0 && afterIdx < pool.length ? pool[afterIdx].id : undefined;

        const picked = nextUnreviewed(reviews, shift, after, pool);
        const seen = new Set(reviews.map((r) => r.caseId));
        const pending = pendingShiftIds(shift);
        const eligible = pool.filter((c) => !seen.has(c.id) && !pending.has(c.id) && c.id !== after);

        if (eligible.length === 0) {
          expect(picked).toBeNull();
        } else {
          expect(picked).not.toBeNull();
          expect(seen.has(picked!.id)).toBe(false);
          expect(pending.has(picked!.id)).toBe(false);
          expect(picked!.id).not.toBe(after);
          const minDiff = Math.min(...eligible.map((c) => c.difficulty));
          expect<number>(picked!.difficulty).toBe(minDiff);
          expect(picked!.id).toBe(eligible.find((c) => c.difficulty === minDiff)!.id);
        }
      }),
      { numRuns: 200, seed: 7306 },
    );
  });
});
