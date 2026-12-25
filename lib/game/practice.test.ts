/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { nextUnreviewed } from '../../components/game/practice';
import type { Shift } from '../../components/game/progress';
import { CASES } from './cases';
import type { Review } from './stats';
import type { Difficulty, GameCase } from './types';

function makeCase(id: string, difficulty: Difficulty): GameCase {
  return {
    id,
    kind: 'bug',
    repo: 'org/repo',
    license: 'MIT',
    title: id,
    pr: null,
    original: { sha: 'a', url: 'https://example.com', date: '2024-01-01', subject: 's' },
    files: [],
    hiddenFiles: 0,
    prompt: 'p',
    hint: 'h',
    category: 'edge-case',
    difficulty,
    answer: [{ path: 'a.py', side: 'new', line: 1 }],
    near: [],
    diagnosis: { question: 'q', options: ['a', 'b', 'c'], correct: 0 },
    outcome: { type: 'held', checked: '2026-01-01', headSha: 'b', yearsLive: 1 },
    happened: 'h',
    why: 'w',
    lesson: 'l',
    links: [],
  };
}

function makeReview(caseId: string): Review {
  return {
    caseId,
    day: '2026-12-16',
    mode: 'practice',
    at: 1000,
    seconds: null,
    decision: { type: 'approve' },
    verdict: 'got-through',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 0,
  };
}

function emptyShift(): Shift {
  return {
    day: '2026-12-16',
    entries: [],
    done: 0,
    good: 0,
    total: 0,
    next: -1,
    complete: false,
  };
}

describe('nextUnreviewed', () => {
  it('picks an Easy (difficulty 1) case from the real bundle even when the first case is Medium', () => {
    expect(CASES[0].difficulty).toBeGreaterThan(1);
    const picked = nextUnreviewed([], emptyShift());
    expect(picked).not.toBeNull();
    expect(picked!.difficulty).toBe(1);
  });

  it('prefers the lowest difficulty and preserves bundle order within a tier', () => {
    const pool = [
      makeCase('hard-1', 3),
      makeCase('med-1', 2),
      makeCase('easy-1', 1),
      makeCase('easy-2', 1),
      makeCase('med-2', 2),
    ];
    const shift: Shift = {
      day: '2026-12-16',
      entries: [{ case: pool[2], review: null }], // easy-1 is pending in today's shift
      done: 0,
      good: 0,
      total: 1,
      next: 0,
      complete: false,
    };

    // easy-1 is pending in today's shift, so easy-2 comes first
    expect(nextUnreviewed([], shift, undefined, pool)?.id).toBe('easy-2');
    // skipping easy-2 via `after` drops down to the first Medium case in bundle order
    expect(nextUnreviewed([], shift, 'easy-2', pool)?.id).toBe('med-1');
    // once easy-2 and med-1 are reviewed, med-2 comes next, then hard-1, then null
    expect(nextUnreviewed([makeReview('easy-2'), makeReview('med-1')], shift, undefined, pool)?.id).toBe('med-2');
    expect(
      nextUnreviewed([makeReview('easy-2'), makeReview('med-1'), makeReview('med-2')], shift, undefined, pool)?.id,
    ).toBe('hard-1');
    expect(
      nextUnreviewed(
        [makeReview('easy-2'), makeReview('med-1'), makeReview('med-2'), makeReview('hard-1')],
        shift,
        undefined,
        pool,
      ),
    ).toBeNull();
  });
});
