import { CASES, TUTORIAL_CASE_ID } from './cases';
import { compareIds, hash32, mulberry32, shuffle } from './rng';
import type { GameCase } from './types';

export interface SavedShift {
  day: string;
  ids: string[];
  /** Schedule algorithm version that dealt this shift (absent in older saves). */
  scheduleVersion?: number;
}

const MS_PER_DAY = 86_400_000;
export const LAUNCH_DAY = '2026-12-16';
export const DAILY_PACK_SIZE = 5;
export const SCHEDULE_VERSION = 1;
/**
 * Length of one daily schedule season in days (4 weeks = 140 shift slots).
 * Covers more than two full passes of the 67-case launch library (and a full pass
 * up to 140 cases), starts every season on the same weekday as launch day, and lets
 * newly added cases enter daily shifts within four weeks.
 */
export const SEASON_DAYS = 28;
const MAX_BOUNDARY_GAP = Math.floor(SEASON_DAYS / 4);

export function dayKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** The shape of a day everywhere in the game. The save accepts nothing else either. */
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * UTC day number for a 'YYYY-MM-DD' string, avoiding local DST offsets.
 *
 * Throws a RangeError for anything not of that shape, instead of passing NaN on. So do the functions built on
 * it: `shiftNumber`, `seasonNumber` and `dailyCases`. A date that is not on the calendar, such as 2026-02-31,
 * does not throw but rolls over (to 3 March): an old or edited save may hold one, and must still load.
 */
export function dayIndex(key: string): number {
  if (!DAY_KEY.test(key)) throw new RangeError(`Not a YYYY-MM-DD day: ${JSON.stringify(key)}`);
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

/**
 * The day a link asks for, or `today` if that is not a date on the calendar from launch day up to today.
 * A day outside that range counts too if its shift is in `played`: the local date can go back after a shift,
 * on a flight over the date line or when a clock is put right, and a shift can have been played before a
 * launch day that was set later.
 */
export function linkedDay(asked: unknown, today: string, played?: { has(day: string): boolean }): string {
  if (typeof asked !== 'string' || !DAY_KEY.test(asked) || addDays(asked, 0) !== asked) return today;
  return (asked >= LAUNCH_DAY && asked <= today) || played?.has(asked) ? asked : today;
}

const LAUNCH_INDEX = dayIndex(LAUNCH_DAY);

export function shiftNumber(key: string): number {
  return dayIndex(key) - LAUNCH_INDEX + 1;
}

/** 1-indexed season number on and after launch day (each season spans `SEASON_DAYS` days). */
export function seasonNumber(key: string): number {
  return Math.floor((shiftNumber(key) - 1) / SEASON_DAYS) + 1;
}

function caseSince(c: GameCase): number {
  return c.since ?? 1;
}

/** Canonical case pool eligible for `season` (isolated so future retirement filters fit here). */
function seasonPool(all: GameCase[], season: number): GameCase[] {
  const release = Math.max(1, season);
  return all.filter((c) => caseSince(c) <= release && c.id !== TUTORIAL_CASE_ID).sort(compareIds);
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

function boundaryGap(n: number): number {
  return Math.min(spacingDays(n), MAX_BOUNDARY_GAP);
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

function countEasy(pack: readonly GameCase[]): number {
  let count = 0;
  for (const c of pack) if (c.difficulty === 1) count += 1;
  return count;
}

/**
 * Ensures every full day in the current cycle has at least one Easy (difficulty 1) case when
 * enough exist in the cycle, by swapping same-kind cases within the cycle (or with undealt
 * cards from a partial cycle at the end of a season). Preserves bug/clean counts, cycle
 * uniqueness, and the `prevRecent` spacing window.
 */
function ensureEasyCases(
  segs: Segment[],
  segDealt: GameCase[][],
  undealt: GameCase[],
  days: GameCase[][],
  prevRecent: Map<string, number>,
  firstDay: number,
  lastDay: number,
  gap: number,
  seedPrefix: string,
): void {
  const easyCount = (s: number): number => {
    let count = countEasy(segDealt[s]);
    if (s === 0 && segs[0].isHead) count += countEasy(days[segs[0].day]);
    return count;
  };

  const canPlace = (s: number, c: GameCase): boolean => {
    if (segs[s].day < firstDay + gap && prevRecent.has(c.id)) return false;
    if (s === 0 && segs[0].isHead && days[segs[0].day].some((x) => x.id === c.id)) return false;
    return true;
  };

  const donorTiers = (s: number, allowTailSingle: boolean): number[][] => {
    const midSurplus: number[] = [];
    const headSurplus: number[] = [];
    const endSurplus: number[] = [];
    const tailSingle: number[] = [];
    const lateMidStart = Math.floor((firstDay + lastDay) / 2);
    const lateMidSurplus: number[] = [];
    for (let d = 0; d < segs.length; d++) {
      if (d === s) continue;
      const ec = easyCount(d);
      if (ec >= 2) {
        if (segs[d].day < firstDay + gap) headSurplus.push(d);
        else if (segs[d].day > lastDay - gap) endSurplus.push(d);
        else if (segs[d].day >= lateMidStart) lateMidSurplus.push(d);
        else midSurplus.push(d);
      } else if (allowTailSingle && segs[d].isTail && ec === 1) {
        tailSingle.push(d);
      }
    }
    const ordered =
      segs[s].day > lastDay - gap
        ? [endSurplus, lateMidSurplus, midSurplus, headSurplus, tailSingle]
        : [midSurplus, headSurplus, lateMidSurplus, endSurplus, tailSingle];
    return ordered.filter((tier) => tier.length > 0);
  };

  const tryGiveEasy = (s: number, allowTailSingle: boolean): boolean => {
    const rng = mulberry32(hash32(`${seedPrefix}:${s}`));
    const tiers = donorTiers(s, allowTailSingle);

    // 1-step same-kind swap with a surplus donor in this cycle.
    for (const donors of tiers) {
      const choices: [number, number, number][] = [];
      for (const d of donors) {
        for (let i = 0; i < segDealt[s].length; i++) {
          const target = segDealt[s][i];
          if (target.difficulty === 1) continue;
          for (let j = 0; j < segDealt[d].length; j++) {
            const donor = segDealt[d][j];
            if (donor.difficulty !== 1 || donor.kind !== target.kind) continue;
            if (canPlace(s, donor) && canPlace(d, target)) {
              choices.push([i, d, j]);
            }
          }
        }
      }
      if (choices.length > 0) {
        const [i, d, j] = choices[Math.floor(rng() * choices.length)];
        [segDealt[s][i], segDealt[d][j]] = [segDealt[d][j], segDealt[s][i]];
        return true;
      }
    }

    // In a partial cycle at the end of a season, swap with an undealt Easy case from the same cycle.
    if (undealt.length > 0) {
      const choices: [number, number][] = [];
      for (let i = 0; i < segDealt[s].length; i++) {
        const target = segDealt[s][i];
        if (target.difficulty === 1) continue;
        for (let u = 0; u < undealt.length; u++) {
          const donor = undealt[u];
          if (donor.difficulty !== 1 || donor.kind !== target.kind) continue;
          if (canPlace(s, donor)) choices.push([i, u]);
        }
      }
      if (choices.length > 0) {
        const [i, u] = choices[Math.floor(rng() * choices.length)];
        [segDealt[s][i], undealt[u]] = [undealt[u], segDealt[s][i]];
        return true;
      }
    }

    // 2-step bridge swap when the recipient only has one kind (e.g. a 0-clean day) and
    // surplus donors only hold Easy cases of the other kind.
    for (const donors of tiers) {
      const choices: [number, number, number, number, number, number][] = [];
      for (const d of donors) {
        for (let b = 0; b < segs.length; b++) {
          if (b === s || b === d) continue;
          for (let i = 0; i < segDealt[s].length; i++) {
            const target = segDealt[s][i];
            if (target.difficulty === 1) continue;
            for (let k1 = 0; k1 < segDealt[b].length; k1++) {
              const bridgeEasy = segDealt[b][k1];
              if (bridgeEasy.difficulty !== 1 || bridgeEasy.kind !== target.kind) continue;
              if (!canPlace(s, bridgeEasy) || !canPlace(b, target)) continue;
              for (let j = 0; j < segDealt[d].length; j++) {
                const donorEasy = segDealt[d][j];
                if (donorEasy.difficulty !== 1 || donorEasy.kind === target.kind) continue;
                for (let k2 = 0; k2 < segDealt[b].length; k2++) {
                  const bridgeHard = segDealt[b][k2];
                  if (bridgeHard.difficulty === 1 || bridgeHard.kind !== donorEasy.kind) continue;
                  if (canPlace(b, donorEasy) && canPlace(d, bridgeHard)) {
                    choices.push([i, b, k1, k2, d, j]);
                  }
                }
              }
            }
          }
        }
      }
      if (choices.length > 0) {
        const [i, b, k1, k2, d, j] = choices[Math.floor(rng() * choices.length)];
        [segDealt[s][i], segDealt[b][k1]] = [segDealt[b][k1], segDealt[s][i]];
        [segDealt[b][k2], segDealt[d][j]] = [segDealt[d][j], segDealt[b][k2]];
        return true;
      }
    }

    return false;
  };

  for (let s = segs.length - 1; s >= 0; s--) {
    if (!segs[s].isTail && segs[s].day > lastDay - gap && easyCount(s) === 0) {
      tryGiveEasy(s, true);
    }
  }
  for (let s = 0; s < segs.length; s++) {
    if (!segs[s].isTail && segs[s].day <= lastDay - gap && easyCount(s) === 0) {
      tryGiveEasy(s, true);
    }
  }
  const lastIdx = segs.length - 1;
  if (lastIdx >= 0 && segs[lastIdx].isTail && easyCount(lastIdx) === 0) {
    tryGiveEasy(lastIdx, false);
  }
}

interface SeasonPlan {
  days: GameCase[][];
  /** Last day index in `0..SEASON_DAYS-1` containing slots from Cycle 0. */
  cycle0LastDay: number;
  /** Number of slots on `cycle0LastDay` that belong to Cycle 0 (prefix of `days[cycle0LastDay]`). */
  cycle0LastDayLen: number;
}

/**
 * Deals all `SEASON_DAYS` days of `season` purely from `(season, canonical)` without
 * consulting any previous season. Its seed depends only on `season`, never on library size.
 */
function dealSeason(season: number, canonical: GameCase[]): SeasonPlan {
  const n = canonical.length;
  if (n === 0) {
    return {
      days: Array.from({ length: SEASON_DAYS }, () => []),
      cycle0LastDay: -1,
      cycle0LastDayLen: 0,
    };
  }
  if (n <= DAILY_PACK_SIZE) {
    return {
      days: Array.from({ length: SEASON_DAYS }, () => canonical.slice()),
      cycle0LastDay: 0,
      cycle0LastDayLen: n,
    };
  }

  const bugs = canonical.filter((c) => c.kind === 'bug');
  const cleans = canonical.filter((c) => c.kind === 'clean');
  const B = bugs.length;
  const C = cleans.length;
  const totalSlots = SEASON_DAYS * DAILY_PACK_SIZE;
  const cycles = Math.ceil(totalSlots / n);
  const gap = boundaryGap(n);

  const rng = mulberry32(hash32(`season:${season}`));
  const targets = Array.from({ length: SEASON_DAYS }, () => pickMixCount(rng));
  const days: GameCase[][] = Array.from({ length: SEASON_DAYS }, () => []);

  let prevTailCleans = 0;
  let recent = new Map<string, number>();
  let cycle0LastDay = -1;
  let cycle0LastDayLen = 0;

  for (let cycle = 0; cycle < cycles; cycle++) {
    const start = cycle * n;
    const end = Math.min(start + n, totalSlots);
    const cycleLen = end - start;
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

    const currentCleans = segs.reduce((acc, s) => acc + s.cleans, 0);
    const targetCleans =
      cycleLen === n ? C : clamp(currentCleans, Math.max(0, cycleLen - B), Math.min(C, cycleLen));
    balanceSegmentCleans(segs, targetCleans, rng);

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
    const segDealt: GameCase[][] = [];
    let bCursor = 0;
    let cCursor = 0;
    for (const seg of segs) {
      const dealt: GameCase[] = [];
      for (let i = 0; i < seg.cleans; i++) dealt.push(cycleCleans[cCursor++]);
      for (let i = 0; i < seg.len - seg.cleans; i++) dealt.push(cycleBugs[bCursor++]);
      segDealt.push(dealt);
    }

    const undealt =
      cycleLen < n ? [...cycleBugs.slice(bCursor), ...cycleCleans.slice(cCursor)] : [];
    ensureEasyCases(
      segs,
      segDealt,
      undealt,
      days,
      recent,
      firstDay,
      lastDay,
      gap,
      `easy:${season}:${cycle}`,
    );

    recent = new Map();
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      const dealt = segDealt[s];
      days[seg.day].push(...dealt);
      if (seg.day > lastDay - gap) for (const c of dealt) recent.set(c.id, seg.day);
    }

    const last = segs[segs.length - 1];
    if (cycle === 0) {
      cycle0LastDay = last.day;
      cycle0LastDayLen = last.len;
    }
    prevTailCleans = last.isTail ? last.cleans : 0;
  }

  return { days, cycle0LastDay, cycle0LastDayLen };
}

/**
 * Keeps cases shown in the last `gap` days of the previous season out of the first `gap` days
 * of this season by swapping them with Cycle 0 middle days. Where no swap can, a case dealt on the
 * very last day still moves off the first day, as far as possible. Never modifies the last
 * `MAX_BOUNDARY_GAP` days of a season, so any season's ending days remain independent of the
 * season before it and can be looked up in O(1).
 */
function avoidBoundaryRepeats(
  plan: SeasonPlan,
  prevDays: GameCase[][],
  gap: number,
  season: number,
): void {
  const { days, cycle0LastDay, cycle0LastDayLen } = plan;
  if (cycle0LastDay < gap) return;

  const before = new Set<string>();
  for (let d = SEASON_DAYS - gap; d < SEASON_DAYS; d++) {
    for (const c of prevDays[d]) before.add(c.id);
  }
  if (before.size === 0) return;

  const maxDonorDay = Math.min(cycle0LastDay, SEASON_DAYS - MAX_BOUNDARY_GAP - 1);
  if (maxDonorDay < gap) return;

  const hasNearby = (id: string, targetDay: number, excludeDay: number): boolean => {
    const lo = Math.max(0, targetDay - gap);
    const hi = Math.min(SEASON_DAYS - 1, targetDay + gap);
    for (let d = lo; d <= hi; d++) {
      if (d === excludeDay) continue;
      if (days[d].some((x) => x.id === id)) return true;
    }
    return false;
  };

  const slotLimit = (day: number): number =>
    day === cycle0LastDay ? cycle0LastDayLen : days[day].length;

  /** How far from `day` a case is dealt next, the end of the previous season included. Stops looking after a week. */
  const nearest = (id: string, day: number, excludeDay: number): number => {
    for (let gone = 0; gone < MAX_BOUNDARY_GAP; gone++) {
      for (const d of [day - gone, day + gone]) {
        if (d === excludeDay || d >= SEASON_DAYS) continue;
        const pack = d < 0 ? prevDays[SEASON_DAYS + d] : days[d];
        if (pack.some((x) => x.id === id)) return gone;
      }
    }
    return MAX_BOUNDARY_GAP;
  };

  for (let dayA = 0; dayA < gap; dayA++) {
    for (let idxA = 0; idxA < days[dayA].length; idxA++) {
      const c = days[dayA][idxA];
      if (!before.has(c.id)) continue;

      const easyA = countEasy(days[dayA]);
      const choices: [number, number][] = [];
      for (let dayB = gap; dayB <= maxDonorDay; dayB++) {
        const easyB = countEasy(days[dayB]);
        const limit = slotLimit(dayB);
        for (let idxB = 0; idxB < limit; idxB++) {
          const d = days[dayB][idxB];
          if (before.has(d.id) || d.kind !== c.kind) continue;
          if (c.difficulty === 1 && easyA === 1 && d.difficulty !== 1) continue;
          if (d.difficulty === 1 && easyB === 1 && c.difficulty !== 1) continue;
          if (hasNearby(c.id, dayB, dayA) || hasNearby(d.id, dayA, dayB)) continue;
          choices.push([dayB, idxB]);
        }
      }

      if (choices.length > 0) {
        const rng = mulberry32(hash32(`boundary:${season}:${dayA}:${idxA}`));
        const [dayB, idxB] = choices[Math.floor(rng() * choices.length)];
        [days[dayA][idxA], days[dayB][idxB]] = [days[dayB][idxB], days[dayA][idxA]];
      } else if (dayA === 0 && nearest(c.id, 0, 0) === 1) {
        // Dealt yesterday, and no swap keeps the full distance: take the one that keeps the most.
        let best: [number, number] | null = null;
        let most = 1;
        for (let dayB = 1; dayB <= maxDonorDay; dayB++) {
          const easyB = countEasy(days[dayB]);
          const limit = slotLimit(dayB);
          for (let idxB = 0; idxB < limit; idxB++) {
            const d = days[dayB][idxB];
            if (d.kind !== c.kind) continue;
            if (c.difficulty === 1 && easyA === 1 && d.difficulty !== 1) continue;
            if (d.difficulty === 1 && easyB === 1 && c.difficulty !== 1) continue;
            const apart = Math.min(nearest(c.id, dayB, 0), nearest(d.id, 0, dayB));
            if (apart > most) [best, most] = [[dayB, idxB], apart];
          }
        }
        if (best) {
          const [dayB, idxB] = best;
          [days[0][idxA], days[dayB][idxB]] = [days[dayB][idxB], days[0][idxA]];
        }
      }
    }
  }
}

/** The pack of a day. Throws a RangeError when `key` is not a 'YYYY-MM-DD' day, see `dayIndex`. */
export function dailyCases(key: string, all: GameCase[] = CASES): GameCase[] {
  const offset = shiftNumber(key) - 1;
  const season = seasonNumber(key);
  const dayInSeason = ((offset % SEASON_DAYS) + SEASON_DAYS) % SEASON_DAYS;

  const canonical = seasonPool(all, season);
  if (canonical.length === 0) return [];
  if (canonical.length <= DAILY_PACK_SIZE) {
    return orderPack(canonical, key);
  }

  const plan = dealSeason(season, canonical);
  const prevPool = seasonPool(all, season - 1);
  if (prevPool.length > DAILY_PACK_SIZE) {
    const previous = dealSeason(season - 1, prevPool);
    avoidBoundaryRepeats(plan, previous.days, boundaryGap(canonical.length), season);
  }

  return orderPack(plan.days[dayInSeason], key);
}

/**
 * The saved shift pack when it is for `day`, else `dailyCases`. A saved case that no longer exists gives
 * its slot to one of that day's `dailyCases`; the others stay where they are.
 */
export function resolveShift(
  day: string,
  saved: SavedShift | null,
  all: GameCase[] = CASES,
): GameCase[] {
  if (!saved || saved.day !== day) return dailyCases(day, all);
  const byId = new Map<string, GameCase>(all.map((c) => [c.id, c]));
  const size = Math.min(DAILY_PACK_SIZE, all.length);
  const slots = [...new Set(saved.ids)].slice(0, size).map((id) => byId.get(id));
  while (slots.length < size) slots.push(undefined);
  if (!slots.includes(undefined)) return slots as GameCase[];
  const spare = dailyCases(day, all).filter((c) => !slots.includes(c));
  return slots.flatMap((c) => c ?? spare.shift() ?? []);
}

/**
 * The saved pack for `day`: the open `shift` when it is for `day`, else the kept entry in
 * `packs`, else (for a save from before `packs` existed) the cases already reviewed in `day`'s
 * shift so they stay in its pack.
 */
export function savedShiftFor(
  day: string,
  shift: SavedShift | null,
  packs: readonly SavedShift[],
  done: ReadonlySet<string>,
): SavedShift | null {
  if (shift?.day === day) return shift;
  const kept = packs.find((p) => p.day === day);
  if (kept) return kept;
  return done.size > 0 ? { day, ids: [...done] } : null;
}

/**
 * The ids of a day's shift, as saved. Like `resolveShift`, but a removed case that was already reviewed
 * that day (`done`) keeps its slot, so an update cannot add a page to the shift or reopen a finished one.
 */
export function shiftIds(
  day: string,
  saved: SavedShift | null,
  done: ReadonlySet<string>,
  all: GameCase[] = CASES,
): string[] {
  const known = new Set(all.map((c) => c.id));
  const ids = saved?.day === day ? [...new Set(saved.ids)].slice(0, DAILY_PACK_SIZE) : [];
  const kept = ids.filter((id) => done.has(id) && !known.has(id));
  const rest = saved && { ...saved, ids: ids.filter((id) => !kept.includes(id)) };
  const out = resolveShift(day, kept.length > 0 ? rest : saved, all)
    .slice(0, DAILY_PACK_SIZE - kept.length)
    .map((c) => c.id);
  for (const id of kept) out.splice(ids.indexOf(id), 0, id);
  return out;
}
