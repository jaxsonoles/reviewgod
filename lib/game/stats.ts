import { caseFacts, CASES, RETIRED } from './cases';
import { addDays, DAILY_PACK_SIZE, dayIndex, shiftNumber, type SavedShift } from './daily';
import { isGood, type Decision, type Verdict } from './scoring';
import type { Category, GameCase, RetiredCase } from './types';
import { PUBLIC_URL } from '../public-url';

export interface Review {
  caseId: string;
  day: string;
  mode: 'shift' | 'practice' | 'oncall';
  at: number;
  seconds: number | null;
  run?: string;
  decision: Decision;
  verdict: Verdict;
  hintUsed: boolean;
  diagnosisCorrect: boolean | null;
  points: number;
}

export interface Stats {
  reviewed: number;
  caught: number;
  gotThrough: number;
  falseAlarms: number;
  /** Ratio in [0, 1], or null when no first-attempt reviews exist. */
  uptime: number | null;
  /** Ratio in [0, 1], or null when no bug cases have been reviewed. */
  catchRate: number | null;
  totalPoints: number;
  streak: number;
  bestStreak: number;
  byCategory: { category: Category; seen: number; caught: number }[];
}

export interface DayStatus {
  day: string;
  state: 'none' | 'partial' | 'ok' | 'degraded' | 'down';
  good: number;
  total: number;
}

export interface Rank {
  id: string;
  title: string;
  min: number;
  blurb: string;
}

export const RANKS: Rank[] = [
  {
    id: 'intern',
    title: 'Intern',
    min: 0,
    blurb: 'You just got repo access. Read the diff twice before you approve.',
  },
  {
    id: 'junior',
    title: 'Junior Engineer',
    min: 500,
    blurb: 'People have started tagging you without apologising first. Good start.',
  },
  {
    id: 'engineer',
    title: 'Engineer',
    min: 1800,
    blurb: 'You stopped trusting PR titles and started reading the lines underneath.',
  },
  {
    id: 'senior',
    title: 'Senior Engineer',
    min: 4000,
    blurb: 'People tag you on the changes they are slightly nervous about.',
  },
  {
    id: 'staff',
    title: 'Staff Engineer',
    min: 7500,
    blurb: 'You leave two-sentence comments that save everyone a Friday rollback.',
  },
  {
    id: 'principal',
    title: 'Principal Engineer',
    min: 12500,
    blurb: 'You can spot a shared mutable reference from across the bus.',
  },
  {
    id: 'reviewgod',
    title: 'ReviewGod',
    min: 20000,
    blurb: 'Nothing gets through. Prod is quiet and your coffee is still hot.',
  },
];

function isBugVerdict(v: Verdict): boolean {
  return v === 'caught' || v === 'close' || v === 'wrong-line' || v === 'got-through';
}

export function isBugCaught(v: Verdict): boolean {
  return v === 'caught' || v === 'close';
}

function isIncident(v: Verdict): boolean {
  return v === 'got-through' || v === 'false-alarm';
}

/**
 * Earliest review for each key, in the order reviews were recorded.
 *
 * The store only ever appends, so array order is the true history. `at` is wall-clock time and
 * goes backwards when the device clock is changed; trusting it would let a retry made after
 * setting the clock back replace the real first attempt (and earn its points).
 */
function earliestBy(reviews: readonly Review[], key: (r: Review) => string): Review[] {
  const seen = new Set<string>();
  return reviews.filter((r) => {
    const k = key(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** What you knew going in: your first ever attempt at each case. Retries do not count. */
export function firstAttempts(reviews: readonly Review[]): Review[] {
  return earliestBy(reviews, (r) => r.caseId);
}

/**
 * Shift reviews are deduplicated per day, not globally. Cases come back once the
 * pool runs out, and a shift made of familiar cases is still a shift.
 */
function shiftAttempts(reviews: readonly Review[]): Review[] {
  return earliestBy(
    reviews.filter((r) => r.mode === 'shift'),
    (r) => `${r.day}/${r.caseId}`,
  );
}

/** Ids of the cases reviewed in the shift of `day`. */
export function shiftDone(reviews: readonly Review[], day: string): Set<string> {
  return new Set(reviews.filter((r) => r.mode === 'shift' && r.day === day).map((r) => r.caseId));
}

/** How many of the cases in the library have been reviewed. Removed cases are not in it. */
export function reviewedInLibrary(reviews: readonly Review[], all: readonly GameCase[] = CASES): number {
  const seen = new Set(reviews.map((r) => r.caseId));
  return all.filter((c) => seen.has(c.id)).length;
}

/** Reviews that earn points and affect uptime: first attempts plus every shift, in recorded order. */
export function countedReviews(reviews: readonly Review[]): Review[] {
  const counted = new Set([...firstAttempts(reviews), ...shiftAttempts(reviews)]);
  // delete() is true only the first time, so a review object listed twice counts once.
  return reviews.filter((r) => counted.delete(r));
}

/** The share of these reviews without an incident, or null when there are none. */
export function uptimeOf(counted: readonly Review[]): number | null {
  if (counted.length === 0) return null;
  return counted.filter((r) => !isIncident(r.verdict)).length / counted.length;
}

/** Uptime in tenths of a percent, rounded down: 1000 only when there was no incident at all. */
export function uptimeTenths(uptime: number): number {
  return Math.floor(uptime * 1000);
}

/** Uptime as every screen and the shared text show it, such as "99.5%". */
export function formatUptime(uptime: number): string {
  return `${uptimeTenths(uptime) / 10}%`;
}

function shiftPackTarget(poolSize: number): number {
  return poolSize > 0 ? Math.min(DAILY_PACK_SIZE, poolSize) : DAILY_PACK_SIZE;
}

export interface ShiftDay {
  /** the reviews that count, in recorded order, never more than the pack has cases */
  reviews: Review[];
  finished: boolean;
}

/**
 * Every day's shift, and the single source of truth for whether it is finished. Only reviews of the day's
 * own pack count. A day without a saved pack (played before packs were kept)
 * goes by number alone, as it did when it was played, so an upgrade never takes back a finished day.
 */
export function shiftDays(
  reviews: readonly Review[],
  packs: readonly SavedShift[] = [],
  poolSize: number = CASES.length,
): Map<string, ShiftDay> {
  const packOf = new Map(packs.map((p) => [p.day, new Set(p.ids)]));
  const days = new Map<string, ShiftDay>();
  for (const r of shiftAttempts(reviews)) {
    const pack = packOf.get(r.day);
    if (pack && !pack.has(r.caseId)) continue;
    const shift = days.get(r.day) ?? { reviews: [], finished: false };
    if (shift.finished) continue;
    shift.reviews.push(r);
    shift.finished = shift.reviews.length >= (pack?.size ?? shiftPackTarget(poolSize));
    days.set(r.day, shift);
  }
  return days;
}

function computeStreaks(
  byDay: Map<string, ShiftDay>,
  today: string,
): { streak: number; bestStreak: number } {
  const finishedIndices: number[] = [];
  const finishedSet = new Set<number>();

  for (const [day, shift] of byDay) {
    if (!shift.finished) continue;
    const idx = dayIndex(day);
    if (!finishedSet.has(idx)) {
      finishedSet.add(idx);
      finishedIndices.push(idx);
    }
  }

  if (finishedIndices.length === 0) {
    return { streak: 0, bestStreak: 0 };
  }

  finishedIndices.sort((a, b) => a - b);

  let bestStreak = 0;
  let run = 0;
  let prev = -Infinity;
  for (const idx of finishedIndices) {
    run = idx === prev + 1 ? run + 1 : 1;
    if (run > bestStreak) bestStreak = run;
    prev = idx;
  }

  const todayIdx = dayIndex(today);
  // Not finishing today's shift yet does not break an active streak through yesterday.
  let cursor = finishedSet.has(todayIdx)
    ? todayIdx
    : finishedSet.has(todayIdx - 1)
      ? todayIdx - 1
      : null;

  let streak = 0;
  while (cursor !== null && finishedSet.has(cursor)) {
    streak += 1;
    cursor -= 1;
  }

  return { streak, bestStreak };
}

/**
 * The streak as it stood at the end of `day`, whatever was played later.
 * An unfinished day has none: the one before it ended there.
 */
export function streakAfter(byDay: Map<string, ShiftDay>, day: string): number {
  return byDay.get(day)?.finished ? computeStreaks(byDay, day).streak : 0;
}

export function stats(
  reviews: Review[],
  today: string,
  all: GameCase[] = CASES,
  { packs = [], retired = RETIRED }: { packs?: readonly SavedShift[]; retired?: RetiredCase[] } = {},
): Stats {
  const first = firstAttempts(reviews);
  const caseById = caseFacts(all, retired);

  let caught = 0;
  let bugsSeen = 0;
  let gotThrough = 0;
  let falseAlarms = 0;
  const counted = countedReviews(reviews);
  const totalPoints = counted.reduce((sum, r) => sum + r.points, 0);
  const catCounts = new Map<Category, { seen: number; caught: number }>();

  for (const r of first) {
    if (r.verdict === 'got-through') gotThrough += 1;
    if (r.verdict === 'false-alarm') falseAlarms += 1;
    if (isBugVerdict(r.verdict)) {
      bugsSeen += 1;
      if (isBugCaught(r.verdict)) caught += 1;
    }

    const c = caseById.get(r.caseId);
    if (c && c.category !== null) {
      let entry = catCounts.get(c.category);
      if (!entry) {
        entry = { seen: 0, caught: 0 };
        catCounts.set(c.category, entry);
      }
      entry.seen += 1;
      if (isBugCaught(r.verdict)) entry.caught += 1;
    }
  }

  const reviewed = first.length;
  const uptime = uptimeOf(counted);
  const catchRate = bugsSeen > 0 ? caught / bugsSeen : null;

  const byDay = shiftDays(reviews, packs, all.length);
  const { streak, bestStreak } = computeStreaks(byDay, today);

  const byCategory = Array.from(catCounts.entries())
    .map(([category, counts]) => ({ category, ...counts }))
    .sort((a, b) =>
      b.seen !== a.seen
        ? b.seen - a.seen
        : a.category < b.category
          ? -1
          : a.category > b.category
            ? 1
            : 0,
    );

  return {
    reviewed,
    caught,
    gotThrough,
    falseAlarms,
    uptime,
    catchRate,
    totalPoints,
    streak,
    bestStreak,
    byCategory,
  };
}

export function uptimeStrip(
  reviews: Review[],
  today: string,
  days: number,
  all: GameCase[] = CASES,
  packs: readonly SavedShift[] = [],
): DayStatus[] {
  if (days <= 0) return [];
  const byDay = shiftDays(reviews, packs, all.length);
  const out: DayStatus[] = [];

  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(today, -i);
    const shift = byDay.get(day);
    const list = shift?.reviews ?? [];
    const total = list.length;
    const good = list.filter((r) => isGood(r.verdict)).length;

    let state: DayStatus['state'];
    if (total === 0) {
      state = 'none';
    } else if (!shift?.finished) {
      state = 'partial';
    } else {
      const incidents = list.filter((r) => isIncident(r.verdict)).length;
      state = good === total ? 'ok' : incidents >= 2 ? 'down' : 'degraded';
    }

    out.push({ day, state, good, total });
  }

  return out;
}

export function rankFor(points: number): { rank: Rank; next: Rank | null; progress: number } {
  const score = Math.max(0, points);
  let idx = 0;
  for (let i = RANKS.length - 1; i >= 0; i--) {
    if (score >= RANKS[i].min) {
      idx = i;
      break;
    }
  }

  const rank = RANKS[idx];
  const next = idx + 1 < RANKS.length ? RANKS[idx + 1] : null;
  if (!next) {
    return { rank, next: null, progress: 1 };
  }

  const span = next.min - rank.min;
  const progress = span > 0 ? Math.min(1, Math.max(0, (score - rank.min) / span)) : 1;
  return { rank, next, progress };
}

function square(v: Verdict): string {
  if (isGood(v)) return '🟩';
  return isIncident(v) ? '🟥' : '🟨';
}

/**
 * What the player shares about one shift: no titles, projects or answers. `url` goes last, if there is one.
 * All of it is about that shift alone, so it reads the same however much is played later.
 */
export function shareText(
  day: string,
  reviews: Review[],
  packs: readonly SavedShift[] = [],
  url: string = PUBLIC_URL,
): string {
  const byDay = shiftDays(reviews, packs);
  const shift = byDay.get(day)?.reviews ?? [];
  const streak = streakAfter(byDay, day);
  const uptime = uptimeOf(shift);
  const score = `${shift.filter((r) => isGood(r.verdict)).length}/${shift.length}`;
  return [
    `Got Through #${shiftNumber(day)}`,
    shift.map((r) => square(r.verdict)).join(''),
    uptime === null ? score : `${score} · ${formatUptime(uptime)} uptime`,
    streak >= 2 ? `Streak ${streak} days` : '',
    url,
  ]
    .filter(Boolean)
    .join('\n');
}
