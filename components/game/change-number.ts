import type { Review } from '@/lib/game/stats';
import type { GameCase } from '@/lib/game/types';

/**
 * The pull request number, or the short commit for a change pushed without one. Null until the case has been
 * reviewed: whether a change had a pull request says a lot about whether it was a bug.
 */
export function changeNumber(c: GameCase, review: Review | null): string | null {
  if (!review) return null;
  return c.pr ? `#${c.pr.number}` : c.original.sha.slice(0, 7);
}
