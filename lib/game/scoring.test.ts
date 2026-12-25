/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { isGood, judge, points, type Verdict } from './scoring';
import type { Difficulty, GameCase } from './types';

function makeCase(overrides: Partial<GameCase> = {}): GameCase {
  return {
    id: 'fix-1',
    kind: 'bug',
    repo: 'example/repo',
    license: 'MIT',
    title: 'Sample change',
    pr: null,
    original: {
      sha: 'abc123',
      url: 'https://example.com/commit/abc123',
      date: '2024-01-01T00:00:00Z',
      subject: 'Sample change',
    },
    files: [],
    hiddenFiles: 0,
    prompt: 'Prompt',
    hint: 'Hint',
    category: 'none-handling',
    difficulty: 1,
    answer: [{ path: 'src/app.py', side: 'new', line: 10 }],
    near: [
      { path: 'src/app.py', side: 'new', line: 11 },
      { path: 'src/app.py', side: 'old', line: 9 },
    ],
    diagnosis: {
      question: 'What breaks?',
      options: ['A', 'B', 'C'],
      correct: 1,
    },
    outcome: {
      type: 'held',
      checked: '2026-01-01',
      headSha: 'def456',
    },
    happened: 'Happened',
    why: 'Why',
    lesson: 'Lesson',
    links: [],
    ...overrides,
  };
}

describe('judge', () => {
  it('scores bug cases as caught, close, wrong-line, or got-through', () => {
    const bug = makeCase();

    expect(judge(bug, { type: 'request-changes', at: { path: 'src/app.py', side: 'new', line: 10 } })).toBe('caught');
    expect(judge(bug, { type: 'request-changes', at: { path: 'src/app.py', side: 'new', line: 11 } })).toBe('close');
    expect(judge(bug, { type: 'request-changes', at: { path: 'src/app.py', side: 'old', line: 9 } })).toBe('close');
    expect(judge(bug, { type: 'request-changes', at: { path: 'src/app.py', side: 'old', line: 10 } })).toBe('wrong-line');
    expect(judge(bug, { type: 'request-changes', at: { path: 'src/other.py', side: 'new', line: 10 } })).toBe('wrong-line');
    expect(judge(bug, { type: 'approve' })).toBe('got-through');
  });

  it('prefers caught if a line appears in both answer and near', () => {
    const line = { path: 'src/app.py', side: 'new' as const, line: 10 };
    const bug = makeCase({ answer: [line], near: [line] });
    expect(judge(bug, { type: 'request-changes', at: line })).toBe('caught');
  });

  it('scores clean cases as clean-approve or false-alarm', () => {
    const clean = makeCase({ kind: 'clean', category: null, answer: [], near: [], diagnosis: null });

    expect(judge(clean, { type: 'approve' })).toBe('clean-approve');
    expect(
      judge(clean, { type: 'request-changes', at: { path: 'src/app.py', side: 'new', line: 1 } }),
    ).toBe('false-alarm');
  });
});

describe('points', () => {
  it('applies base x difficulty multiplier', () => {
    const cases: [Verdict, Difficulty, number][] = [
      ['caught', 1, 100],
      ['caught', 2, 150],
      ['caught', 3, 200],
      ['close', 1, 60],
      ['close', 2, 90],
      ['close', 3, 120],
      ['wrong-line', 1, 20],
      ['wrong-line', 2, 30],
      ['wrong-line', 3, 40],
      ['got-through', 3, 0],
      ['clean-approve', 2, 150],
      ['false-alarm', 3, 0],
    ];

    for (const [verdict, difficulty, expected] of cases) {
      expect(
        points(makeCase({ difficulty }), verdict, { hintUsed: false, diagnosisCorrect: null }),
      ).toBe(expected);
    }
  });

  it('subtracts 30% for hint and adds 50 for correct diagnosis with whole-number rounding', () => {
    // 60 * 1.5 * 0.7 = 62.99999999999999 -> rounds to 63
    expect(
      points(makeCase({ difficulty: 2 }), 'close', { hintUsed: true, diagnosisCorrect: false }),
    ).toBe(63);

    // 100 * 2 * 0.7 + 50 = 190
    expect(
      points(makeCase({ difficulty: 3 }), 'caught', { hintUsed: true, diagnosisCorrect: true }),
    ).toBe(190);

    // 100 * 1.5 + 50 = 200
    expect(
      points(makeCase({ difficulty: 2 }), 'caught', { hintUsed: false, diagnosisCorrect: true }),
    ).toBe(200);
  });
});

describe('the diagnosis bonus', () => {
  it('is 50 points on a hit, whatever the difficulty and with or without a hint', () => {
    for (const verdict of ['caught', 'close'] as const) {
      for (const difficulty of [1, 2, 3] as const) {
        for (const hintUsed of [false, true]) {
          const c = makeCase({ difficulty });
          const without = points(c, verdict, { hintUsed, diagnosisCorrect: false });
          expect(points(c, verdict, { hintUsed, diagnosisCorrect: true })).toBe(without + 50);
          expect(points(c, verdict, { hintUsed, diagnosisCorrect: null })).toBe(without);
        }
      }
    }
  });

  it('is never paid for a verdict that is not a hit', () => {
    const right = { hintUsed: false, diagnosisCorrect: true };
    expect(points(makeCase(), 'got-through', right)).toBe(0);
    expect(points(makeCase(), 'false-alarm', right)).toBe(0);
    expect(points(makeCase(), 'wrong-line', right)).toBe(20);
    expect(points(makeCase({ kind: 'clean' }), 'clean-approve', right)).toBe(100);
  });
});

describe('isGood', () => {
  it('returns true only for caught, close, and clean-approve', () => {
    expect(isGood('caught')).toBe(true);
    expect(isGood('close')).toBe(true);
    expect(isGood('clean-approve')).toBe(true);
    expect(isGood('wrong-line')).toBe(false);
    expect(isGood('got-through')).toBe(false);
    expect(isGood('false-alarm')).toBe(false);
  });
});
