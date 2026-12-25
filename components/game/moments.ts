import { newlyEarned, type Commendation } from '@/lib/game/commendations';
import { dayKey } from '@/lib/game/daily';
import { rankFor, stats, type Rank, type Review } from '@/lib/game/stats';
import { useGame } from '@/lib/game/store';

/** What one review changed beyond its own verdict. Computed once, when it is submitted. */
export interface Moments {
  rankUp: Rank | null;
  earned: Commendation[];
}

export const NO_MOMENTS: Moments = { rankUp: null, earned: [] };

function momentsOf(before: Review[], after: Review[]): Moments {
  const today = dayKey();
  const was = rankFor(stats(before, today).totalPoints).rank;
  const now = rankFor(stats(after, today).totalPoints).rank;
  return {
    rankUp: now.id !== was.id && now.min > was.min ? now : null,
    earned: newlyEarned(before, after),
  };
}

/** A submitted review as it was saved, and what it changed. */
export interface Recorded {
  review: Review;
  moments: Moments;
}

/** Saves a review. What it changed is read from the store, so a review that was not added changes nothing. */
export function recordReview(review: Review): Recorded {
  const before = useGame.getState().reviews;
  useGame.getState().addReview(review);
  const after = useGame.getState().reviews;
  if (after === before) return { review, moments: NO_MOMENTS };
  return { review: after[after.length - 1], moments: momentsOf(before, after) };
}
