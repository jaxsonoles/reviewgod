import { getCase } from '@/lib/game/cases';
import { dayKey, savedShiftFor, shiftIds, type SavedShift } from '@/lib/game/daily';
import { isGood } from '@/lib/game/scoring';
import { shiftDone, type Review } from '@/lib/game/stats';
import { sameReview, useGame } from '@/lib/game/store';
import type { GameCase } from '@/lib/game/types';
import { useToday } from '@/components/hooks/use-today';
import * as React from 'react';

// The store keeps reviews in the order they were made, so array order (not the clock) decides what came first.

/** The review that counts for a case: the player's first one. */
export function firstReview(reviews: readonly Review[], caseId: string): Review | null {
  return reviews.find((r) => r.caseId === caseId) ?? null;
}

export function firstReviewMap(reviews: readonly Review[]): Map<string, Review> {
  const map = new Map<string, Review>();
  for (const r of reviews) {
    if (!map.has(r.caseId)) map.set(r.caseId, r);
  }
  return map;
}

export interface ShiftEntry {
  case: GameCase;
  /** today's shift review of this case, if any */
  review: Review | null;
}

export interface Shift {
  day: string;
  /** the pages to show; one that was reviewed and then removed by an update only counts in `done` and `total` */
  entries: ShiftEntry[];
  done: number;
  /** how many of the reviewed ones went well */
  good: number;
  total: number;
  /** index of the next case to review, or -1 when the shift is complete */
  next: number;
  complete: boolean;
}

/** A shift counts the first shift review per case on that day, nothing from practice. */
export function shiftReview(reviews: readonly Review[], caseId: string, day: string): Review | null {
  return reviews.find((r) => r.caseId === caseId && r.mode === 'shift' && r.day === day) ?? null;
}

/** Which page a review screen is: it is answered once, however many tabs have it open. */
export interface ReviewPage {
  caseId: string;
  mode: ReviewMode;
  /** the day of the shift, null outside a shift */
  shiftDay: string | null;
  /** the on-call run, null outside one */
  run: string | null;
}

/**
 * The saved answer to a page, which can come from another tab at any time. `shown` is the answer the page itself
 * has, once it has one: only a review the store takes for the same one can replace it.
 */
export function savedAnswer(reviews: readonly Review[], page: ReviewPage, shown: Review | null): Review | null {
  if (shown) return reviews.find((r) => sameReview(r, shown)) ?? null;
  const { caseId, mode, shiftDay, run } = page;
  if (mode === 'shift') return shiftDay === null ? null : shiftReview(reviews, caseId, shiftDay);
  if (mode === 'oncall') return reviews.find((r) => r.mode === 'oncall' && r.caseId === caseId && r.run === run) ?? null;
  return firstReview(reviews, caseId);
}

/** Today's pack comes from the saved shift, so a content update cannot swap cases mid-day. */
export function shiftFor(
  reviews: readonly Review[],
  saved: SavedShift | null,
  day: string = dayKey(),
  packs: readonly SavedShift[] = [],
): Shift {
  const done = shiftDone(reviews, day);
  const ids = shiftIds(day, savedShiftFor(day, saved, packs, done), done);
  const entries = ids.flatMap((id): ShiftEntry[] => {
    const c = getCase(id);
    return c ? [{ case: c, review: shiftReview(reviews, id, day) }] : [];
  });
  const made = ids.flatMap((id) => shiftReview(reviews, id, day) ?? []);
  const good = made.filter((r) => isGood(r.verdict)).length;
  const next = entries.findIndex((e) => !e.review);
  return { day, entries, done: made.length, good, total: ids.length, next, complete: ids.length > 0 && next === -1 };
}

/** Today's shift, saved on first sight so it stays the same all day. */
export function useShift(): Shift {
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const shift = useGame((s) => s.shift);
  const packs = useGame((s) => s.packs);
  const openShift = useGame((s) => s.openShift);
  const today = useToday();
  React.useEffect(() => {
    if (hydrated) openShift(today);
  }, [hydrated, openShift, today]);
  return React.useMemo(() => shiftFor(reviews, shift, today, packs), [reviews, shift, today, packs]);
}

export type ReviewMode = Review['mode'];

/** What the review screen can be showing. The tutorial is never saved, so no review has it as its mode. */
export type FlowMode = ReviewMode | 'tutorial';

/**
 * `day` is for a page of an older shift: the review made in that shift, not the player's first one.
 * All of this ends up in the address on web, which the host sees: nothing that is unique to a player or a run.
 */
export function reviewHref(id: string, mode: ReviewMode, extra?: { pos?: number; retry?: boolean; day?: string }) {
  const params: { id: string; mode: ReviewMode; pos?: string; retry?: string; day?: string } = { id, mode };
  if (extra?.pos) params.pos = String(extra.pos);
  if (extra?.retry) params.retry = '1';
  if (extra?.day) params.day = extra.day;
  return { pathname: '/review/[id]' as const, params };
}
