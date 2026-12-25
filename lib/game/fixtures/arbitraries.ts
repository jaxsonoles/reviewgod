import * as fc from 'fast-check';
import { addDays, dailyCases, LAUNCH_DAY, type SavedShift } from '../daily';
import { judge, points, type Decision, type Verdict } from '../scoring';
import type { Review } from '../stats';
import type { Difficulty, GameCase, LineRef } from '../types';

/**
 * Options for `fc.assert`: a fixed seed, so a run is the same everywhere and a failure can be repeated.
 * Always write `await fc.assert(...)`: it is asynchronous, and without `await` a failure can come after the test.
 */
export const runs = (numRuns: number) => ({ seed: 20261216, numRuns });

export const VERDICTS: Verdict[] = ['caught', 'close', 'wrong-line', 'got-through', 'clean-approve', 'false-alarm'];

export const ANSWER: LineRef = { path: 'a.py', side: 'new', line: 10 };
export const NEAR: LineRef = { path: 'a.py', side: 'old', line: 9 };
const ELSEWHERE: LineRef = { path: 'a.py', side: 'old', line: 99 };

export function makeCase(id: string, kind: GameCase['kind'], overrides: Partial<GameCase> = {}): GameCase {
  const bug = kind === 'bug';
  return {
    id,
    kind,
    repo: 'org/repo',
    license: 'MIT',
    title: id,
    pr: null,
    original: { sha: 'a', url: 'https://example.com', date: '2024-01-01', subject: 's' },
    files: [],
    hiddenFiles: 0,
    prompt: 'p',
    hint: 'h',
    category: bug ? 'edge-case' : null,
    difficulty: 1,
    answer: bug ? [ANSWER] : [],
    near: bug ? [NEAR] : [],
    diagnosis: bug ? { question: 'q', options: ['a', 'b', 'c'], correct: 0 } : null,
    outcome: bug
      ? {
          type: 'hotfix',
          fix: { sha: 'f', url: 'https://example.com', date: '2024-02-01', subject: 'f' },
          daysLive: 31,
          quote: 'fixes the regression',
          files: [],
        }
      : { type: 'held', checked: '2026-01-01', headSha: 'b' },
    happened: 'h',
    why: 'w',
    lesson: 'l',
    links: [],
    ...overrides,
  };
}

export const difficulty = fc.constantFrom<Difficulty>(1, 2, 3);

/** A library with this many bugs and clean cases, in any mix of difficulties and in no particular order. */
export function pool(
  bugs: { min: number; max: number },
  cleans: { min: number; max: number },
  { prefix = '', since }: { prefix?: string; since?: fc.Arbitrary<number | undefined> } = {},
): fc.Arbitrary<GameCase[]> {
  const some = (kind: GameCase['kind'], { min, max }: { min: number; max: number }) =>
    fc
      .array(
        fc.record({
          difficulty,
          since: since ?? fc.constant(undefined),
          repo: fc.constantFrom('org/a', 'org/b', 'org/c', 'org/d', 'org/e', 'org/f'),
          daysLive: fc.constantFrom(0, 364, 365, 4000),
        }),
        { minLength: min, maxLength: max, size: 'max' },
      )
      .map((specs) =>
        specs.map(({ daysLive, ...spec }, i) => {
          const c = makeCase(`${prefix}${kind}-${i}`, kind, spec);
          if (c.outcome.type !== 'held') c.outcome.daysLive = daysLive;
          return c;
        }),
      );
  return fc
    .tuple(some('bug', bugs), some('clean', cleans))
    .chain(([b, c]) => fc.shuffledSubarray([...b, ...c], { minLength: b.length + c.length }));
}

/** A calendar day in a wide range around launch. */
export const day = fc.integer({ min: -400, max: 1500 }).map((n) => addDays(LAUNCH_DAY, n));

export interface History {
  /** every case there was while the player played */
  pool: GameCase[];
  reviews: Review[];
  /** the pack of every day that had a shift */
  packs: SavedShift[];
  /** the last day played, or launch day */
  today: string;
}

/** What identifies a review to the store, which never keeps two with the same key. */
export const reviewKey = (r: Review) =>
  r.mode === 'oncall'
    ? JSON.stringify([r.caseId, r.mode, r.run ?? ''])
    : JSON.stringify([r.caseId, r.mode, r.day]);

const attempt = fc.record({
  /** more hits than misses, so that streaks and commendations do come up */
  pick: fc.constantFrom<'right' | 'near' | 'elsewhere' | 'approve'>('right', 'right', 'right', 'right', 'near', 'elsewhere', 'approve'),
  hintUsed: fc.boolean(),
  diagnosisCorrect: fc.boolean(),
  wait: fc.integer({ min: 1, max: 100_000 }),
});
type Attempt = typeof attempt extends fc.Arbitrary<infer T> ? T : never;

function decide(c: GameCase, pick: Attempt['pick']): Decision {
  if (pick === 'approve' || (pick === 'right' && c.kind === 'clean')) return { type: 'approve' };
  return { type: 'request-changes', at: pick === 'right' ? ANSWER : pick === 'near' ? NEAR : ELSEWHERE };
}

/** A review as the review screen would make it: the verdict and the points follow from the decision. */
export function reviewOf(c: GameCase, a: Attempt, at: number, where: Pick<Review, 'day' | 'mode' | 'run'>): Review {
  const decision = decide(c, a.pick);
  const verdict = judge(c, decision);
  const diagnosisCorrect = verdict === 'caught' || verdict === 'close' ? a.diagnosisCorrect : null;
  const { hintUsed } = a;
  return {
    caseId: c.id,
    ...where,
    at,
    seconds: a.wait % 600,
    decision,
    verdict,
    hintUsed,
    diagnosisCorrect,
    points: points(c, verdict, { hintUsed, diagnosisCorrect }),
  };
}

/**
 * A history a real player could have: whole and half shifts on days that move forward, with practice and on
 * call in between. Time always moves forward too.
 */
export function history({ maxSteps = 14 }: { maxSteps?: number } = {}): fc.Arbitrary<History> {
  const step = fc.oneof(
    { weight: 3, arbitrary: fc.record({ type: fc.constant('shift' as const), pages: fc.constantFrom(5, 5, 5, 4, 1), skip: fc.constantFrom(1, 1, 1, 1, 2), attempts: fc.array(attempt, { minLength: 5, maxLength: 5 }) }) },
    { weight: 1, arbitrary: fc.record({ type: fc.constant('other' as const), mode: fc.constantFrom('practice' as const, 'oncall' as const), run: fc.constantFrom('run-1', 'run-2'), which: fc.nat(), attempts: fc.array(attempt, { minLength: 1, maxLength: 1 }) }) },
  );
  return fc.tuple(pool({ min: 6, max: 14 }, { min: 3, max: 8 }), fc.array(step, { maxLength: maxSteps, size: 'max' })).map(([all, steps]) => {
    const reviews: Review[] = [];
    const packs: SavedShift[] = [];
    const seen = new Set<string>();
    let today = LAUNCH_DAY;
    let clock = Date.UTC(2026, 11, 16);
    const add = (c: GameCase, a: Attempt, where: Pick<Review, 'day' | 'mode' | 'run'>) => {
      clock += a.wait;
      const review = reviewOf(c, a, clock, where);
      if (seen.has(reviewKey(review))) return;
      seen.add(reviewKey(review));
      reviews.push(review);
    };
    for (const s of steps) {
      if (s.type === 'other') {
        const { mode, run } = s;
        add(all[s.which % all.length], s.attempts[0], { day: today, mode, ...(mode === 'oncall' ? { run } : {}) });
        continue;
      }
      if (packs.length > 0) today = addDays(today, s.skip);
      const cases = dailyCases(today, all);
      packs.push({ day: today, ids: cases.map((c) => c.id) });
      cases.slice(0, s.pages).forEach((c, i) => add(c, s.attempts[i], { day: today, mode: 'shift' }));
    }
    return { pool: all, reviews, packs, today };
  });
}

/**
 * Any list of reviews the types allow: the clock jumps, verdicts do not fit the case, and most cases are not in
 * any library. Points are what the game can award, and times are ones a date can hold: the store refuses others.
 *
 * Unlike the store, it keeps on-call reviews of one case and run made on different days: `onCallState` and
 * `runReviewsFor` have to count such a pair once, whoever made the list.
 */
export const hostileReviews: fc.Arbitrary<Review[]> = fc
  .array(
    fc.record({
      caseId: fc.oneof(fc.constantFrom('bug-0', 'bug-1', 'clean-0', '__proto__', 'constructor', 'gone'), fc.string({ minLength: 1 })),
      day: fc.integer({ min: 0, max: 8 }).map((n) => addDays('2026-12-28', n)),
      mode: fc.constantFrom('shift' as const, 'shift' as const, 'practice' as const, 'oncall' as const),
      at: fc.oneof(fc.integer({ min: 0, max: 20 }), fc.double({ min: -8.64e15, max: 8.64e15, noNaN: true })),
      seconds: fc.option(fc.nat()),
      run: fc.constantFrom('run-1', 'run-2'),
      decision: fc.constantFrom<Decision>({ type: 'approve' }, { type: 'request-changes', at: ANSWER }, { type: 'request-changes', at: NEAR }),
      verdict: fc.constantFrom(...VERDICTS),
      hintUsed: fc.boolean(),
      diagnosisCorrect: fc.option(fc.boolean()),
      points: fc.integer({ min: 0, max: 250 }),
    }),
    { maxLength: 60, size: 'max' },
  )
  .map((reviews) => [...new Map(reviews.map((r) => [JSON.stringify([reviewKey(r), r.day]), r])).values()]);
