import { CASES, TUTORIAL_CASE_ID } from './cases';
import { shiftIds, type SavedShift } from './daily';
import { compareIds, hash32, mulberry32, shuffle } from './rng';
import { isGood } from './scoring';
import { firstAttempts, shiftDone, type Review } from './stats';
import type { GameCase } from './types';
import { PUBLIC_URL } from '../public-url';

export const ERROR_BUDGET = 3;

const WARM_SLOTS = 5;

export interface OnCallRun {
  id: string;
  startedAt: number;
  order: string[];
}

export interface OnCallState {
  handled: number;
  good: number;
  misses: number;
  budgetLeft: number;
  points: number;
  nextId: string | null;
  over: boolean;
  cleared: boolean;
}

type Kind = GameCase['kind'];

function longestRun(seq: readonly Kind[], kind: Kind): number {
  let best = 0;
  let run = 0;
  for (const k of seq) {
    run = k === kind ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

const MAX_MIXING_TRIES = 200;

/** Sorts the opening pages easiest first, keeping the shuffled order among equals. */
function warmUp(order: GameCase[]): GameCase[] {
  const warm = order
    .slice(0, WARM_SLOTS)
    .map((item, idx) => ({ item, idx }))
    .sort((x, y) => x.item.difficulty - y.item.difficulty || x.idx - y.idx)
    .map((x) => x.item);
  return [...warm, ...order.slice(WARM_SLOTS)];
}

/**
 * Lays two decks (bugs, cleans) out in a uniform random bug/clean pattern, so no position and no
 * streak so far says anything about the next page. Orders with a freak streak are redrawn so the
 * run still feels mixed; the caps are loose enough that reaching one is rare, so a streak is not
 * a tell. (A stratified "one clean in every few" pattern looks tidier but a player who watches the
 * verdicts can predict it: right after a clean, another was 6% likely instead of 25%, and after
 * six bugs a clean was certain.)
 */
function mixDecks(bugs: GameCase[], cleans: GameCase[], rng: () => number, warm: boolean = true): GameCase[] {
  const kinds: Kind[] = [
    ...bugs.map((): Kind => 'bug'),
    ...cleans.map((): Kind => 'clean'),
  ];
  const layOut = (pattern: Kind[]): GameCase[] => {
    let b = 0;
    let c = 0;
    const laid = pattern.map((k) => (k === 'bug' ? bugs[b++] : cleans[c++]));
    return warm ? warmUp(laid) : laid;
  };
  if (bugs.length === 0 || cleans.length === 0) return layOut(kinds);

  const minority: Kind = cleans.length <= bugs.length ? 'clean' : 'bug';
  const majority: Kind = minority === 'clean' ? 'bug' : 'clean';
  const ratio = Math.ceil(Math.max(bugs.length, cleans.length) / Math.min(bugs.length, cleans.length));
  const maxMinority = 3;
  const maxMajority = 5 * ratio;

  let order = layOut(shuffle(kinds, rng));
  for (let i = 1; i < MAX_MIXING_TRIES; i++) {
    const final = order.map((x) => x.kind);
    if (longestRun(final, minority) <= maxMinority && longestRun(final, majority) <= maxMajority) break;
    order = layOut(shuffle(kinds, rng));
  }
  return order;
}

/**
 * Ids of `day`'s shift cases not yet reviewed in that shift. Uses the saved pack for `day`
 * (from `shift` or `packs`) when there is one, matching the queue even after a content update.
 */
export function unplayedShiftIds(
  day: string,
  reviews: readonly Review[],
  shift: SavedShift | null = null,
  packs: readonly SavedShift[] = [],
  all: GameCase[] = CASES,
): Set<string> {
  const done = shiftDone(reviews, day);
  const kept = packs.find((p) => p.day === day);
  const reviewed: SavedShift | null = done.size > 0 ? { day, ids: [...done] } : null;
  const saved = shift?.day === day ? shift : (kept ?? reviewed);
  const ids = shiftIds(day, saved, done, all);
  return new Set(ids.filter((id) => !done.has(id)));
}

/**
 * Every case except the tutorial's once, in a fresh random order.
 *
 * Never-reviewed cases come first within each kind, but the bug/clean pattern is drawn over the
 * whole pool. Putting every unseen case first regardless of kind leaks the answer whenever the
 * unseen ones are mostly one kind: when clean cases ship after a player has reviewed every bug,
 * the run would open with all of them, and approving everything would win.
 *
 * Cases in `defer` (such as today's unplayed shift cases) go after every other case so an
 * on-call run does not spoil today's shift unless all other cases are exhausted.
 *
 * The first few pages are sorted easiest first, like a daily shift. They are chosen without
 * looking at difficulty, so difficulty says no more about bug or clean there than anywhere else.
 */
export function newRun(
  seed: number,
  reviews: Review[],
  all: GameCase[] = CASES,
  defer?: ReadonlySet<string>,
): OnCallRun {
  const canonical = all.filter((c) => c.id !== TUTORIAL_CASE_ID).sort(compareIds);
  const reviewedIds = new Set(reviews.map((r) => r.caseId));
  const rng = mulberry32(hash32(`oncall:${seed}`));

  const deck = (pool: GameCase[], kind: Kind): GameCase[] => {
    const ofKind = pool.filter((c) => c.kind === kind);
    const fresh = ofKind.filter((c) => !reviewedIds.has(c.id));
    const seen = ofKind.filter((c) => reviewedIds.has(c.id));
    return [...shuffle(fresh, rng), ...shuffle(seen, rng)];
  };

  const primary = defer && defer.size > 0 ? canonical.filter((c) => !defer.has(c.id)) : canonical;
  const deferred = defer && defer.size > 0 ? canonical.filter((c) => defer.has(c.id)) : [];

  const mainOrder = primary.length > 0 ? mixDecks(deck(primary, 'bug'), deck(primary, 'clean'), rng) : [];
  const deferredOrder =
    deferred.length > 0
      ? mixDecks(deck(deferred, 'bug'), deck(deferred, 'clean'), rng, primary.length === 0)
      : [];

  return {
    id: `run-${seed}`,
    startedAt: seed,
    order: [...mainOrder, ...deferredOrder].map((c) => c.id),
  };
}

/**
 * The run's first review of each case, in recorded order, up to the miss that used up the error
 * budget. Anything recorded after that (a second tab, a stale screen) is not part of the run.
 */
function runReviewsFor(runId: string, reviews: readonly Review[]): Review[] {
  const seen = new Set<string>();
  const out: Review[] = [];
  let misses = 0;
  for (const r of reviews) {
    if (misses >= ERROR_BUDGET) break;
    if (r.mode !== 'oncall' || r.run !== runId || seen.has(r.caseId)) continue;
    seen.add(r.caseId);
    out.push(r);
    if (!isGood(r.verdict)) misses += 1;
  }
  return out;
}

export function onCallState(
  run: OnCallRun,
  reviews: Review[],
  all: GameCase[] = CASES,
  defer?: ReadonlySet<string>,
): OnCallState {
  const knownIds = new Set(all.map((c) => c.id));
  const runReviews = runReviewsFor(run.id, reviews);

  const handled = runReviews.length;
  const good = runReviews.filter((r) => isGood(r.verdict)).length;
  const misses = handled - good;
  const budgetLeft = Math.max(0, ERROR_BUDGET - misses);
  // Like practice, a page earns points only on the player's first ever attempt at that case.
  const firsts = new Set(firstAttempts(reviews));
  const points = runReviews.reduce((sum, r) => sum + (firsts.has(r) ? r.points : 0), 0);

  const doneIds = new Set(runReviews.map((r) => r.caseId));
  const budgetGone = misses >= ERROR_BUDGET;
  const remaining = (id: string) => knownIds.has(id) && !doneIds.has(id);
  const nextId = budgetGone
    ? null
    : (run.order.find((id) => remaining(id) && !defer?.has(id)) ??
      run.order.find(remaining) ??
      null);

  const hasPlayable = handled > 0 || run.order.some((id) => knownIds.has(id));
  const cleared = !budgetGone && nextId === null && hasPlayable;
  const over = budgetGone || nextId === null;

  return {
    handled,
    good,
    misses,
    budgetLeft,
    points,
    nextId,
    over,
    cleared,
  };
}

/** What the player shares about a run: no titles, projects or answers. `url` goes last, if there is one. */
export function onCallShareText(state: OnCallState, url: string = PUBLIC_URL): string {
  return [
    'Got Through, on call',
    `${state.good} of ${state.handled} handled well`,
    `Error budget left: ${state.budgetLeft} of ${ERROR_BUDGET}`,
    url,
  ]
    .filter(Boolean)
    .join('\n');
}
