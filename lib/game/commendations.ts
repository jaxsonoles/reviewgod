import { caseFacts, CASES, RETIRED } from './cases';
import { dayIndex, type SavedShift } from './daily';
import { isGood } from './scoring';
import {
  countedReviews,
  isBugCaught,
  shiftDays,
  type Review,
  type ShiftDay,
} from './stats';
import type { GameCase, RetiredCase } from './types';

export interface Commendation {
  id: string;
  title: string;
  description: string;
  earnedAt: number | null;
}

interface CommendationSpec {
  id: string;
  title: string;
  description: string;
  check: (ctx: EvalContext) => number | null;
}

interface EvalContext {
  counted: Review[];
  byDay: Map<string, ShiftDay>;
  caseById: Map<string, RetiredCase>;
  /** recorded position of each review: the true order of events */
  pos: Map<Review, number>;
}

function nthMatchAt(
  list: readonly Review[],
  target: number,
  predicate: (r: Review) => boolean,
): number | null {
  let hits = 0;
  for (const r of list) {
    if (!predicate(r)) continue;
    hits += 1;
    if (hits === target) return r.at;
  }
  return null;
}

function streakMatchAt(
  list: readonly Review[],
  target: number,
  isSuccess: (r: Review) => boolean,
): number | null {
  let run = 0;
  for (const r of list) {
    if (isSuccess(r)) {
      run += 1;
      if (run === target) return r.at;
    } else {
      run = 0;
    }
  }
  return null;
}

function distinctReposAt(
  list: readonly Review[],
  caseById: Map<string, RetiredCase>,
  target: number,
): number | null {
  const repos = new Set<string>();
  for (const r of list) {
    if (!isBugCaught(r.verdict)) continue;
    const c = caseById.get(r.caseId);
    if (!c) continue;
    repos.add(c.repo);
    if (repos.size === target) return r.at;
  }
  return null;
}

/** The review that finished a shift, or null if it is not finished. */
function completionOf({ reviews, finished }: ShiftDay): Review | null {
  return finished ? reviews[reviews.length - 1] : null;
}

/**
 * Of the reviews given, the one recorded first. Recorded order, not `at`: the clock can be set
 * back, and a later review with an earlier timestamp must not re-date a medal already shown.
 */
function firstRecorded(candidates: readonly Review[], pos: Map<Review, number>): Review | null {
  let best: Review | null = null;
  for (const r of candidates) {
    if (best === null || (pos.get(r) ?? Infinity) < (pos.get(best) ?? Infinity)) best = r;
  }
  return best;
}

function lastRecorded(candidates: readonly Review[], pos: Map<Review, number>): Review {
  let best = candidates[0];
  for (const r of candidates) {
    if ((pos.get(r) ?? -Infinity) > (pos.get(best) ?? -Infinity)) best = r;
  }
  return best;
}

function earliestShiftMatch(
  { byDay, pos }: EvalContext,
  predicate: (list: readonly Review[]) => boolean,
): number | null {
  const completions: Review[] = [];
  for (const shift of byDay.values()) {
    const completion = completionOf(shift);
    if (completion && predicate(shift.reviews)) completions.push(completion);
  }
  return firstRecorded(completions, pos)?.at ?? null;
}

function earliestShiftStreak({ byDay, pos }: EvalContext, targetDays: number): number | null {
  const finished: { idx: number; completion: Review }[] = [];
  for (const [day, shift] of byDay) {
    const completion = completionOf(shift);
    if (completion) finished.push({ idx: dayIndex(day), completion });
  }
  finished.sort((a, b) => a.idx - b.idx);

  // A streak is earned when the last of its days is finished; keep the first streak recorded.
  const earnedBy: Review[] = [];
  let run = 0;
  for (let i = 0; i < finished.length; i++) {
    run = i > 0 && finished[i].idx === finished[i - 1].idx + 1 ? run + 1 : 1;
    if (run >= targetDays) {
      const window = finished.slice(i - targetDays + 1, i + 1).map((f) => f.completion);
      earnedBy.push(lastRecorded(window, pos));
    }
  }
  return firstRecorded(earnedBy, pos)?.at ?? null;
}

const SPECS: CommendationSpec[] = [
  {
    id: 'clean-shift',
    title: 'Clean shift',
    description: 'Finish a daily shift with every pull request handled well.',
    check: (ctx) =>
      earliestShiftMatch(ctx, (list) => list.every((r) => isGood(r.verdict))),
  },
  {
    id: 'cold-case',
    title: 'Cold case',
    description: 'Catch a bug that went unfixed for at least a year.',
    check: ({ counted, caseById }) =>
      nthMatchAt(
        counted,
        1,
        (r) => isBugCaught(r.verdict) && (caseById.get(r.caseId)?.daysLive ?? 0) >= 365,
      ),
  },
  {
    id: 'read-the-red',
    title: 'Read the red',
    description: 'Catch a bug by flagging a removed line.',
    check: ({ counted }) =>
      nthMatchAt(
        counted,
        1,
        (r) =>
          isBugCaught(r.verdict) &&
          r.decision.type === 'request-changes' &&
          r.decision.at.side === 'old',
      ),
  },
  {
    id: 'unassisted-hard',
    title: 'No hints',
    description: 'Catch a hard bug on the exact line without using a hint.',
    check: ({ counted, caseById }) =>
      nthMatchAt(
        counted,
        1,
        (r) =>
          r.verdict === 'caught' &&
          !r.hintUsed &&
          caseById.get(r.caseId)?.difficulty === 3,
      ),
  },
  {
    id: 'root-cause',
    title: 'Root cause',
    description: 'Catch and correctly diagnose five bugs.',
    check: ({ counted }) =>
      nthMatchAt(counted, 5, (r) => isBugCaught(r.verdict) && r.diagnosisCorrect === true),
  },
  {
    id: 'trusted-lgtm',
    title: 'Trusted LGTM',
    description: 'Approve five clean changes in a row without a false alarm.',
    check: ({ counted }) =>
      streakMatchAt(
        counted.filter((r) => r.verdict === 'clean-approve' || r.verdict === 'false-alarm'),
        5,
        (r) => r.verdict === 'clean-approve',
      ),
  },
  {
    id: 'quiet-pager',
    title: 'Quiet pager',
    description: 'Handle ten pull requests in a row without a miss.',
    check: ({ counted }) => streakMatchAt(counted, 10, (r) => isGood(r.verdict)),
  },
  {
    id: 'cross-repo',
    title: 'Cross-repo',
    description: 'Catch bugs in five different open-source repositories.',
    check: ({ counted, caseById }) => distinctReposAt(counted, caseById, 5),
  },
  {
    id: 'three-day-streak',
    title: 'On the rota',
    description: 'Finish daily shifts on three consecutive days.',
    check: (ctx) => earliestShiftStreak(ctx, 3),
  },
  {
    id: 'week-streak',
    title: 'Full week',
    description: 'Finish daily shifts on seven consecutive days.',
    check: (ctx) => earliestShiftStreak(ctx, 7),
  },
];

/** When each earned commendation was first earned, by id. */
export type EarnedDates = Record<string, number>;

export interface CommendationOptions {
  packs?: readonly SavedShift[];
  retired?: RetiredCase[];
  /** already earned: these keep their date, whatever the cases say now */
  earned?: EarnedDates;
}

export function commendations(
  reviews: Review[],
  all: GameCase[] = CASES,
  { packs = [], retired = RETIRED, earned = {} }: CommendationOptions = {},
): Commendation[] {
  const ctx: EvalContext = {
    counted: countedReviews(reviews),
    byDay: shiftDays(reviews, packs, all.length),
    caseById: caseFacts(all, retired),
    pos: new Map(reviews.map((r, i) => [r, i])),
  };

  return SPECS.map((spec) => ({
    id: spec.id,
    title: spec.title,
    description: spec.description,
    earnedAt: earned[spec.id] ?? spec.check(ctx),
  }));
}

/** `earned` with everything these reviews have earned since. */
export function withEarned(
  earned: EarnedDates,
  reviews: Review[],
  packs: readonly SavedShift[],
  all: GameCase[] = CASES,
): EarnedDates {
  const next = { ...earned };
  for (const c of commendations(reviews, all, { packs, earned })) {
    if (c.earnedAt !== null) next[c.id] = c.earnedAt;
  }
  return next;
}

/** What `after` has earned that `before` had not. */
export function newlyEarned(before: Commendation[], after: Commendation[]): Commendation[] {
  const had = new Set(before.filter((c) => c.earnedAt !== null).map((c) => c.id));
  return after.filter((c) => c.earnedAt !== null && !had.has(c.id));
}
