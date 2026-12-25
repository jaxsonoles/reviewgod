import { CASES } from '@/lib/game/cases';
import type { Review } from '@/lib/game/stats';
import type { GameCase } from '@/lib/game/types';
import type { Shift } from './progress';

/** Today's shift cases not reviewed yet. Practice routes these to the shift. */
export function pendingShiftIds(shift: Shift): Set<string> {
  return new Set(shift.entries.filter((e) => !e.review).map((e) => e.case.id));
}

/**
 * The next case to practice: never reviewed, and not waiting in today's shift
 * (practising those first would spoil the shift). Prefers easier cases first,
 * then bundle order.
 */
export function nextUnreviewed(
  reviews: readonly Review[],
  shift: Shift,
  after?: string,
  all: readonly GameCase[] = CASES,
): GameCase | null {
  const seen = new Set(reviews.map((r) => r.caseId));
  const pending = pendingShiftIds(shift);
  let best: GameCase | null = null;
  for (const c of all) {
    if (seen.has(c.id) || pending.has(c.id) || c.id === after) continue;
    if (best === null || c.difficulty < best.difficulty) {
      best = c;
      if (best.difficulty === 1) return best;
    }
  }
  return best;
}
