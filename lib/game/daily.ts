import { CASES } from './cases';
import { compareIds, hash32, mulberry32, shuffle } from './rng';
import type { GameCase } from './types';

export interface SavedShift {
  day: string;
  ids: string[];
}

const MS_PER_DAY = 86_400_000;
const LAUNCH_DAY = '2026-12-16';
export const DAILY_PACK_SIZE = 5;

export function dayKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** UTC day number for a 'YYYY-MM-DD' string, avoiding local DST offsets. */
export function dayIndex(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

/** Steps a 'YYYY-MM-DD' calendar date by `delta` days using UTC math. */
export function addDays(key: string, delta: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

const LAUNCH_INDEX = dayIndex(LAUNCH_DAY);

export function shiftNumber(key: string): number {
  return dayIndex(key) - LAUNCH_INDEX + 1;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function orderPack(pack: GameCase[], key: string): GameCase[] {
  // Shuffle before stable-sorting by difficulty so ties never reveal bug vs clean.
  const mixed = shuffle(pack, mulberry32(hash32(`order:${key}`)));
  // Explicit tie-break: every platform (Hermes, V8, JSC) must give the same order.
  return mixed
    .map((c, idx) => ({ c, idx }))
    .sort((a, b) => a.c.difficulty - b.c.difficulty || a.idx - b.idx)
    .map((x) => x.c);
}

interface Segment {
  day: number;
  len: number;
  isHead: boolean;
  isTail: boolean;
  lo: number;
  hi: number;
  cleans: number;
}

function pickMixCount(rng: () => number): number {
  const r = rng();
  if (r < 0.1) return 0;
  if (r < 0.5) return 1;
  if (r < 0.9) return 2;
  return 3;
}

function balanceSegmentCleans(segs: Segment[], targetTotal: number, rng: () => number): void {
  let sum = segs.reduce((acc, s) => acc + s.cleans, 0);

  const pickIndex = (candidates: number[]): number =>
    candidates[Math.floor(rng() * candidates.length)];

  while (sum < targetTotal) {
    const canInc = segs.map((s, i) => (s.cleans < s.hi ? i : -1)).filter((i) => i >= 0);
    const preferLow = canInc.filter((i) => segs[i].len === DAILY_PACK_SIZE && segs[i].cleans < 2);
    const preferMid = canInc.filter((i) => segs[i].len === DAILY_PACK_SIZE && segs[i].cleans < 3);
    const pool = preferLow.length > 0 ? preferLow : preferMid.length > 0 ? preferMid : canInc;
    segs[pickIndex(pool)].cleans += 1;
    sum += 1;
  }

  while (sum > targetTotal) {
    const canDec = segs.map((s, i) => (s.cleans > s.lo ? i : -1)).filter((i) => i >= 0);
    const preferHigh = canDec.filter((i) => segs[i].len === DAILY_PACK_SIZE && segs[i].cleans > 2);
    const preferMid = canDec.filter((i) => segs[i].len === DAILY_PACK_SIZE && segs[i].cleans > 1);
    const pool = preferHigh.length > 0 ? preferHigh : preferMid.length > 0 ? preferMid : canDec;
    segs[pickIndex(pool)].cleans -= 1;
    sum -= 1;
  }
}

/**
 * Days at each end of a pool cycle kept apart: a case shown in the last few days of one pass
 * through the pool is not dealt again in the first few days of the next. Without this, a case
 * could come back the very next day after the pool wrapped.
 */
function spacingDays(n: number): number {
  return Math.max(1, Math.floor(n / 15));
}

/**
 * Reorders one kind's shuffled deck so its first `need` cards avoid cases dealt recently
 * (`recent`: id -> day last dealt). Cold cards go first in shuffled order; if there are not
 * enough, the least recently dealt follow, so a case from the very same day is used last.
 */
function spaceOut(deck: GameCase[], need: number, recent: Map<string, number>): GameCase[] {
  if (need <= 0 || recent.size === 0) return deck;
  const cold = deck.filter((c) => !recent.has(c.id));
  const front =
    cold.length >= need
      ? cold.slice(0, need)
      : [
          ...cold,
          ...deck
            .filter((c) => recent.has(c.id))
            .map((c, idx) => ({ c, idx }))
            .sort((a, b) => recent.get(a.c.id)! - recent.get(b.c.id)! || a.idx - b.idx)
            .slice(0, need - cold.length)
            .map((x) => x.c),
        ];
  const inFront = new Set(front);
  return [...front, ...deck.filter((c) => !inFront.has(c))];
}

interface SuperPlan {
  days: GameCase[][];
  /** cases dealt in the last few days of the final cycle, with the day (relative) they were dealt */
  recent: Map<string, number>;
}

/**
 * Deals super-cycle `superIdx`: lcm(n, 5) slots (1 or 5 full pool cycles), so it starts and ends
 * on whole days and computes in O(n) without history. `before` holds the cases dealt at the end
 * of the previous super-cycle, to keep them out of the first days of this one.
 */
function dealSuper(
  superIdx: number,
  bugs: GameCase[],
  cleans: GameCase[],
  before: Map<string, number> | null,
): SuperPlan {
  const B = bugs.length;
  const C = cleans.length;
  const n = B + C;
  const cyclesPerSuper = n % DAILY_PACK_SIZE === 0 ? 1 : DAILY_PACK_SIZE;
  const daysPerSuper = (cyclesPerSuper * n) / DAILY_PACK_SIZE;
  const gap = spacingDays(n);

  const rng = mulberry32(hash32(`shift:${superIdx}:${n}:${C}`));
  const targets = Array.from({ length: daysPerSuper }, () => pickMixCount(rng));
  const days: GameCase[][] = Array.from({ length: daysPerSuper }, () => []);

  let prevTailCleans = 0;
  // Days are relative to this super-cycle; the previous one's end sits just before day 0.
  let recent = new Map<string, number>();
  if (before) for (const [id, day] of before) recent.set(id, day - daysPerSuper);

  for (let cycle = 0; cycle < cyclesPerSuper; cycle++) {
    const start = cycle * n;
    const end = start + n;
    const segs: Segment[] = [];

    let pos = start;
    while (pos < end) {
      const day = Math.floor(pos / DAILY_PACK_SIZE);
      const dayEnd = (day + 1) * DAILY_PACK_SIZE;
      const segEnd = Math.min(dayEnd, end);
      const len = segEnd - pos;
      const isHead = pos % DAILY_PACK_SIZE !== 0;
      const isTail = segEnd < dayEnd;

      let lo: number;
      let hi: number;
      let want: number;
      if (isHead) {
        lo = Math.max(0, DAILY_PACK_SIZE - B - prevTailCleans);
        hi = Math.min(len, C - prevTailCleans);
        want = clamp(targets[day] - prevTailCleans, lo, hi);
      } else if (isTail) {
        lo = 0;
        hi = Math.min(len, C);
        want = clamp(Math.round((targets[day] * len) / DAILY_PACK_SIZE), lo, hi);
      } else {
        lo = Math.max(0, DAILY_PACK_SIZE - B);
        hi = Math.min(DAILY_PACK_SIZE, C);
        want = clamp(targets[day], lo, hi);
      }

      segs.push({ day, len, isHead, isTail, lo, hi, cleans: want });
      pos = segEnd;
    }

    balanceSegmentCleans(segs, C, rng);

    // How many of each kind the first `gap` days of this cycle use.
    const firstDay = segs[0].day;
    let earlyCleans = 0;
    let earlyBugs = 0;
    for (const seg of segs) {
      if (seg.day >= firstDay + gap) break;
      earlyCleans += seg.cleans;
      earlyBugs += seg.len - seg.cleans;
    }
    const cycleBugs = spaceOut(shuffle(bugs, rng), earlyBugs, recent);
    const cycleCleans = spaceOut(shuffle(cleans, rng), earlyCleans, recent);

    const lastDay = segs[segs.length - 1].day;
    recent = new Map();
    let bCursor = 0;
    let cCursor = 0;
    for (const seg of segs) {
      const dealt: GameCase[] = [];
      for (let i = 0; i < seg.cleans; i++) dealt.push(cycleCleans[cCursor++]);
      for (let i = 0; i < seg.len - seg.cleans; i++) dealt.push(cycleBugs[bCursor++]);
      days[seg.day].push(...dealt);
      if (seg.day > lastDay - gap) for (const c of dealt) recent.set(c.id, seg.day);
    }

    const last = segs[segs.length - 1];
    prevTailCleans = last.isTail ? last.cleans : 0;
  }

  return { days, recent };
}

export function dailyCases(key: string, all: GameCase[] = CASES): GameCase[] {
  const n = all.length;
  if (n === 0) return [];

  const canonical = all.slice().sort(compareIds);
  if (n <= DAILY_PACK_SIZE) {
    return orderPack(canonical, key);
  }

  const bugs = canonical.filter((c) => c.kind === 'bug');
  const cleans = canonical.filter((c) => c.kind === 'clean');

  const cyclesPerSuper = n % DAILY_PACK_SIZE === 0 ? 1 : DAILY_PACK_SIZE;
  const daysPerSuper = (cyclesPerSuper * n) / DAILY_PACK_SIZE;
  const offset = shiftNumber(key) - 1;
  const superIdx = Math.floor(offset / daysPerSuper);
  const dayInSuper = ((offset % daysPerSuper) + daysPerSuper) % daysPerSuper;

  // The previous super-cycle is dealt without its own look-back. That only reorders the start of
  // its first cycle, so the end it hands over is the same in all but the smallest pools.
  const previous = dealSuper(superIdx - 1, bugs, cleans, null);
  const plan = dealSuper(superIdx, bugs, cleans, previous.recent);
  return orderPack(plan.days[dayInSuper], key);
}

/** Uses the saved shift pack when it matches `day` and every id still exists, else `dailyCases`. */
export function resolveShift(
  day: string,
  saved: SavedShift | null,
  all: GameCase[] = CASES,
): GameCase[] {
  if (saved && saved.day === day && saved.ids.length > 0) {
    const byId = new Map<string, GameCase>(all.map((c) => [c.id, c]));
    const resolved: GameCase[] = [];
    const seen = new Set<string>();
    let valid = true;
    for (const id of saved.ids) {
      const found = byId.get(id);
      if (!found || seen.has(id)) {
        valid = false;
        break;
      }
      seen.add(id);
      resolved.push(found);
    }
    if (valid) return resolved;
  }
  return dailyCases(day, all);
}
