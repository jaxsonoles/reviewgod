import { CASES } from '@/lib/game/cases';
import type { Review } from '@/lib/game/stats';
import type { GameCase } from '@/lib/game/types';
import { firstReviewMap, type Shift } from './progress';

/** Today's shift cases not reviewed yet. Practice routes these to the shift. */
export function pendingShiftIds(shift: Shift): Set<string> {
  return new Set(shift.entries.filter((e) => !e.review).map((e) => e.case.id));
}

/**
 * The next case to practice: never reviewed, and not waiting in today's shift
 * (practising those first would spoil the shift).
 */
export function nextUnreviewed(reviews: readonly Review[], shift: Shift, after?: string): GameCase | null {
  const seen = firstReviewMap(reviews);
  const pending = pendingShiftIds(shift);
  return CASES.find((c) => !seen.has(c.id) && !pending.has(c.id) && c.id !== after) ?? null;
}
