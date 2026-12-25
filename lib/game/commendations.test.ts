/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { caseFacts } from './cases';
import { commendations, newlyEarned, withEarned } from './commendations';
import { addDays } from './daily';
import { mulberry32 } from './rng';
import type { Verdict } from './scoring';
import type { Review } from './stats';
import type { Difficulty, GameCase } from './types';

function makeCase(overrides: Partial<GameCase> & { id: string }): GameCase {
  const kind = overrides.kind ?? 'bug';
  return {
    kind,
    repo: 'org/repo-a',
    license: 'MIT',
    title: `Case ${overrides.id}`,
    pr: null,
    original: { sha: 'a', url: 'https://example.com', date: '2024-01-01', subject: 's' },
    files: [],
    hiddenFiles: 0,
    prompt: 'p',
    hint: 'h',
    category: kind === 'clean' ? null : 'edge-case',
    difficulty: 1 as Difficulty,
    answer: kind === 'clean' ? [] : [{ path: 'a.py', side: 'new', line: 1 }],
    near: [],
    diagnosis: kind === 'clean' ? null : { question: 'q', options: ['a', 'b', 'c'], correct: 0 },
    outcome:
      kind === 'clean'
        ? { type: 'held', checked: '2026-01-01', headSha: 'b' }
        : {
            type: 'hotfix',
            fix: { sha: 'f', url: 'https://example.com/fix', date: '2024-02-01', subject: 'fix' },
            daysLive: 30,
            quote: 'fix bug',
            files: [],
          },
    happened: 'h',
    why: 'w',
    lesson: 'l',
    links: [],
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> & { caseId: string }): Review {
  return {
    day: '2026-12-16',
    mode: 'shift',
    at: 1000,
    seconds: 30,
    decision: { type: 'request-changes', at: { path: 'a.py', side: 'new', line: 1 } },
    verdict: 'caught',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 100,
    ...overrides,
  };
}

function earnedMap(reviews: Review[], pool: GameCase[]): Map<string, number | null> {
  return new Map(commendations(reviews, pool).map((c) => [c.id, c.earnedAt]));
}

describe('commendations metadata', () => {
  it('defines about ten commendations in stable order with clean dry copy and no em dashes', () => {
    const empty = commendations([]);
    expect(empty.length).toBeGreaterThanOrEqual(8);
    expect(empty.length).toBeLessThanOrEqual(12);
    expect(new Set(empty.map((c) => c.id)).size).toBe(empty.length);

    for (const c of empty) {
      expect(c.title.trim().length).toBeGreaterThan(0);
      expect(c.title.length).toBeLessThanOrEqual(24);
      expect(c.description.trim().endsWith('.')).toBe(true);
      expect(c.title).not.toContain('—');
      expect(c.title).not.toContain('–');
      expect(c.title).not.toContain('--');
      expect(c.description).not.toContain('—');
      expect(c.description).not.toContain('–');
      expect(c.description).not.toContain('--');
      expect(c.earnedAt).toBeNull();
    }

    // Order is identical across calls
    expect(commendations([]).map((c) => c.id)).toEqual(empty.map((c) => c.id));
  });
});

describe('commendation conditions and timestamps', () => {
  const pool: GameCase[] = [
    makeCase({
      id: 'old-bug',
      repo: 'org/r1',
      outcome: {
        type: 'hotfix',
        fix: { sha: 'f', url: 'https://example.com', date: '2025-05-01', subject: 'fix' },
        daysLive: 400,
        quote: 'q',
        files: [],
      },
    }),
    makeCase({ id: 'del-bug', repo: 'org/r2' }),
    makeCase({ id: 'hard-bug', repo: 'org/r3', difficulty: 3 }),
    makeCase({ id: 'b4', repo: 'org/r4' }),
    makeCase({ id: 'b5', repo: 'org/r5' }),
    makeCase({ id: 'b6', repo: 'org/r6' }),
    makeCase({ id: 'c1', kind: 'clean' }),
    makeCase({ id: 'c2', kind: 'clean' }),
    makeCase({ id: 'c3', kind: 'clean' }),
    makeCase({ id: 'c4', kind: 'clean' }),
    makeCase({ id: 'c5', kind: 'clean' }),
    makeCase({ id: 'c6', kind: 'clean' }),
  ];

  it('earns cold-case, read-the-red, and unassisted-hard with exact earnedAt timestamps', () => {
    const reviews: Review[] = [
      // Hard bug WITH hint must not earn unassisted-hard
      makeReview({ caseId: 'hard-bug', mode: 'practice', at: 100, verdict: 'caught', hintUsed: true }),
      // Removed line with wrong-line must not earn read-the-red
      makeReview({
        caseId: 'b4',
        mode: 'practice',
        at: 150,
        verdict: 'wrong-line',
        decision: { type: 'request-changes', at: { path: 'a.py', side: 'old', line: 5 } },
      }),
      // Qualifying reviews
      makeReview({ caseId: 'old-bug', mode: 'practice', at: 200, verdict: 'caught' }),
      makeReview({
        caseId: 'del-bug',
        mode: 'oncall',
        run: 'run-1',
        at: 300,
        verdict: 'caught',
        decision: { type: 'request-changes', at: { path: 'a.py', side: 'old', line: 8 } },
      }),
      // Hard bug in a shift (shift review counts even though seen in practice earlier)
      makeReview({ caseId: 'hard-bug', mode: 'shift', day: '2026-12-17', at: 400, verdict: 'caught', hintUsed: false }),
    ];

    const map = earnedMap(reviews, pool);
    expect(map.get('cold-case')).toBe(200);
    expect(map.get('read-the-red')).toBe(300);
    expect(map.get('unassisted-hard')).toBe(400);
  });

  it.each([
    [364, null],
    [365, 1000],
    [366, 1000],
  ])('gives cold-case for a bug that was live for %i days: %p', (daysLive, earnedAt) => {
    const bug = makeCase({ id: 'cold' });
    if (bug.outcome.type !== 'held') bug.outcome.daysLive = daysLive;
    for (const verdict of ['caught', 'close'] as const) {
      expect(earnedMap([makeReview({ caseId: 'cold', verdict })], [bug]).get('cold-case')).toBe(earnedAt);
    }
    for (const verdict of ['wrong-line', 'got-through'] as const) {
      expect(earnedMap([makeReview({ caseId: 'cold', verdict })], [bug]).get('cold-case')).toBeNull();
    }
  });

  it('earns clean-shift, three-day-streak, and week-streak on the completing shift review', () => {
    const reviews: Review[] = [];
    for (let d = 0; d < 7; d++) {
      const day = addDays('2026-12-16', d);
      for (let i = 0; i < 5; i++) {
        // Day 0 has one miss, Day 1 is perfect
        const verdict: Verdict = d === 0 && i === 0 ? 'got-through' : 'caught';
        reviews.push(
          makeReview({
            caseId: pool[i].id,
            day,
            mode: 'shift',
            at: (d + 1) * 1000 + i * 10,
            verdict,
          }),
        );
      }
    }

    const map = earnedMap(reviews, pool);
    expect(map.get('clean-shift')).toBe(2040); // Day 1's 5th review
    expect(map.get('three-day-streak')).toBe(3040); // Day 2's 5th review
    expect(map.get('week-streak')).toBe(7040); // Day 6's 5th review
  });

  it('earns trusted-lgtm across interspersed bugs and resets on false-alarm', () => {
    const reviews: Review[] = [
      makeReview({ caseId: 'c1', mode: 'practice', at: 10, verdict: 'clean-approve', decision: { type: 'approve' } }),
      makeReview({ caseId: 'c2', mode: 'practice', at: 20, verdict: 'false-alarm' }),
      makeReview({ caseId: 'c3', mode: 'practice', at: 30, verdict: 'clean-approve', decision: { type: 'approve' } }),
      // Bug in between does not break clean streak
      makeReview({ caseId: 'b4', mode: 'practice', at: 35, verdict: 'caught' }),
      makeReview({ caseId: 'c4', mode: 'practice', at: 40, verdict: 'clean-approve', decision: { type: 'approve' } }),
      makeReview({ caseId: 'c5', mode: 'practice', at: 50, verdict: 'clean-approve', decision: { type: 'approve' } }),
      makeReview({ caseId: 'c6', mode: 'practice', at: 60, verdict: 'clean-approve', decision: { type: 'approve' } }),
      // 5th clean approve after the false alarm, earned in a shift
      makeReview({ caseId: 'c1', mode: 'shift', day: '2026-12-17', at: 70, verdict: 'clean-approve', decision: { type: 'approve' } }),
    ];

    expect(earnedMap(reviews.slice(0, -1), pool).get('trusted-lgtm')).toBeNull();
    expect(earnedMap(reviews, pool).get('trusted-lgtm')).toBe(70);
  });

  it('earns root-cause, cross-repo, and quiet-pager at the exact completing review', () => {
    const reviews: Review[] = [
      makeReview({ caseId: 'old-bug', mode: 'practice', at: 100, verdict: 'caught', diagnosisCorrect: true }),
      makeReview({ caseId: 'del-bug', mode: 'practice', at: 200, verdict: 'close', diagnosisCorrect: true }),
      makeReview({ caseId: 'hard-bug', mode: 'practice', at: 300, verdict: 'caught', diagnosisCorrect: true }),
      makeReview({ caseId: 'b4', mode: 'practice', at: 400, verdict: 'caught', diagnosisCorrect: true }),
      makeReview({ caseId: 'b5', mode: 'practice', at: 500, verdict: 'caught', diagnosisCorrect: true }),
      makeReview({ caseId: 'b6', mode: 'practice', at: 600, verdict: 'caught', diagnosisCorrect: false }),
      makeReview({ caseId: 'c1', mode: 'practice', at: 700, verdict: 'clean-approve', decision: { type: 'approve' } }),
      makeReview({ caseId: 'c2', mode: 'practice', at: 800, verdict: 'clean-approve', decision: { type: 'approve' } }),
      makeReview({ caseId: 'c3', mode: 'practice', at: 900, verdict: 'clean-approve', decision: { type: 'approve' } }),
      makeReview({ caseId: 'c4', mode: 'practice', at: 1000, verdict: 'clean-approve', decision: { type: 'approve' } }),
    ];

    const map = earnedMap(reviews, pool);
    expect(map.get('root-cause')).toBe(500);
    expect(map.get('cross-repo')).toBe(500);
    expect(map.get('quiet-pager')).toBe(1000);
  });

  it('cannot be farmed via practice or on-call retries and ignores unknown case ids safely', () => {
    const firstMisses: Review[] = [
      makeReview({ caseId: 'old-bug', mode: 'practice', at: 10, verdict: 'got-through', decision: { type: 'approve' } }),
      makeReview({ caseId: 'hard-bug', mode: 'practice', at: 20, verdict: 'got-through', decision: { type: 'approve' } }),
      makeReview({ caseId: 'deleted-case', mode: 'practice', at: 30, verdict: 'caught', diagnosisCorrect: true }),
    ];
    const retries: Review[] = [
      makeReview({
        caseId: 'old-bug',
        mode: 'practice',
        day: '2026-12-17',
        at: 100,
        verdict: 'caught',
        decision: { type: 'request-changes', at: { path: 'a.py', side: 'old', line: 1 } },
        diagnosisCorrect: true,
      }),
      makeReview({
        caseId: 'hard-bug',
        mode: 'oncall',
        run: 'run-1',
        day: '2026-12-17',
        at: 200,
        verdict: 'caught',
        hintUsed: false,
        diagnosisCorrect: true,
      }),
    ];

    const map = earnedMap([...firstMisses, ...retries], pool);
    expect(map.get('cold-case')).toBeNull();
    expect(map.get('read-the-red')).toBeNull();
    expect(map.get('unassisted-hard')).toBeNull();
  });

  it('newlyEarned returns only commendations unlocked between before and after', () => {
    const before = [
      makeReview({ caseId: 'b4', mode: 'practice', at: 100, verdict: 'caught' }),
    ];
    const after = [
      ...before,
      makeReview({
        caseId: 'old-bug',
        mode: 'practice',
        at: 200,
        verdict: 'caught',
        decision: { type: 'request-changes', at: { path: 'a.py', side: 'old', line: 2 } },
      }),
    ];

    const gained = newlyEarned(commendations(before, pool), commendations(after, pool));
    expect(gained.map((c) => c.id)).toEqual(['cold-case', 'read-the-red']);
    expect(gained.every((c) => c.earnedAt === 200)).toBe(true);
    expect(newlyEarned(commendations(after, pool), commendations(after, pool))).toEqual([]);
  });
});

describe('earned commendations stay earned', () => {
  const pool: GameCase[] = [
    makeCase({
      id: 'old-bug',
      repo: 'org/r1',
      difficulty: 3,
      outcome: {
        type: 'revert',
        fix: { sha: 'f', url: 'https://example.com', date: '2025-05-01', subject: 'fix' },
        daysLive: 500,
        quote: 'q',
        files: [],
      },
    }),
    ...Array.from({ length: 6 }, (_, i) => makeCase({ id: `b${i}`, repo: `org/r${i + 2}` })),
    ...Array.from({ length: 6 }, (_, i) => makeCase({ id: `c${i}`, kind: 'clean' })),
  ];

  it('keeps a stored one and its date after its case is removed or re-rated, and adds new ones', () => {
    const catches = pool.slice(0, 5).map((c, i) =>
      makeReview({ caseId: c.id, mode: 'practice', at: 100 + i, verdict: 'caught' }),
    );
    const earned = withEarned({}, catches.slice(0, 1), [], pool);
    expect(earned).toEqual({ 'cold-case': 100, 'unassisted-hard': 100 });
    const removed = pool.slice(1);
    // Without the stored dates, the new ratings would move both to a later review.
    const rated = pool.map((c, i) => (i === 0 ? { ...c, difficulty: 1 as const } : { ...c, difficulty: 3 as const }));
    for (const all of [removed, rated]) {
      const shown = new Map(commendations(catches, all, { retired: [], earned }).map((c) => [c.id, c.earnedAt]));
      expect(shown.get('cold-case')).toBe(100);
      expect(shown.get('unassisted-hard')).toBe(100);
    }
    expect(withEarned(earned, catches, [], rated)).toEqual({ ...earned, 'cross-repo': 104 });
  });

  it('gives nothing for a shift with a page missing, even with a stray review that day', () => {
    const day = '2026-12-16';
    const four = pool.slice(1, 5).map((c, i) => makeReview({ caseId: c.id, day, at: 100 + i }));
    const reviews = [makeReview({ caseId: 'old-bug', day, at: 1 }), ...four];
    const packs = [{ day, ids: pool.slice(1, 6).map((c) => c.id) }];
    const clean = (rs: Review[]) =>
      commendations(rs, pool, { packs }).find((c) => c.id === 'clean-shift')!.earnedAt;
    expect(clean(reviews)).toBeNull();
    expect(clean([...reviews, makeReview({ caseId: 'b4', day, at: 200 })])).toBe(200);
  });

  it('keeps every commendation when the cases it was earned on are retired', () => {
    const reviews = pool.slice(0, 5).map((c, i) =>
      makeReview({ caseId: c.id, mode: 'practice', at: 100 + i, verdict: 'caught' }),
    );
    const before = earnedMap(reviews, pool);
    for (const id of ['cold-case', 'unassisted-hard', 'cross-repo']) expect(before.get(id)).not.toBeNull();
    const retired = [...caseFacts(pool.slice(0, 5), []).values()];
    const after = commendations(reviews, pool.slice(5), { retired });
    expect(new Map(after.map((c) => [c.id, c.earnedAt]))).toEqual(before);
  });

  it('keeps a perfect shift when a sixth shift review lands on the same day', () => {
    const perfect = pool.slice(1, 6).map((c, i) =>
      makeReview({ caseId: c.id, mode: 'shift', at: 100 + i, verdict: 'caught' }),
    );
    // e.g. a pack swapped mid-day by a content update, or a review finished after midnight
    const sixth = makeReview({ caseId: 'b5', mode: 'shift', at: 200, verdict: 'got-through' });

    expect(earnedMap(perfect, pool).get('clean-shift')).toBe(104);
    expect(earnedMap([...perfect, sixth], pool).get('clean-shift')).toBe(104);
  });

  it('never un-earns or re-dates a commendation when reviews are appended, even if the clock jumps', () => {
    const verdicts: Verdict[] = ['caught', 'close', 'wrong-line', 'got-through'];
    for (let seed = 1; seed <= 40; seed++) {
      const rng = mulberry32(seed);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
      const reviews: Review[] = [];
      let clock = 10_000;
      let before = earnedMap(reviews, pool);
      for (let step = 0; step < 45; step++) {
        const c = pick(pool);
        // mostly forward, sometimes set back
        clock += rng() < 0.15 ? -Math.floor(rng() * 5000) : 1 + Math.floor(rng() * 100);
        const verdict: Verdict =
          c.kind === 'clean' ? (rng() < 0.8 ? 'clean-approve' : 'false-alarm') : pick(verdicts);
        reviews.push(
          makeReview({
            caseId: c.id,
            mode: pick(['shift', 'shift', 'practice', 'oncall'] as const),
            run: 'run-1',
            day: addDays('2026-12-16', Math.floor(step / 7)),
            at: clock,
            verdict,
            hintUsed: rng() < 0.2,
            diagnosisCorrect: rng() < 0.5,
            decision:
              verdict === 'clean-approve' || verdict === 'got-through'
                ? { type: 'approve' }
                : { type: 'request-changes', at: { path: 'a.py', side: rng() < 0.5 ? 'old' : 'new', line: 1 } },
          }),
        );
        const after = earnedMap(reviews, pool);
        for (const [id, at] of before) {
          if (at !== null) expect([seed, step, id, after.get(id)]).toEqual([seed, step, id, at]);
        }
        before = after;
      }
    }
  });
});
