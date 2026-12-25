import { CASES } from '@/lib/game/cases';
import { commendations, newlyEarned, type Commendation } from '@/lib/game/commendations';
import { dayKey } from '@/lib/game/daily';
import { rankFor, stats, type Rank, type Review } from '@/lib/game/stats';
import { useGame, type PersistedGameState } from '@/lib/game/store';

/** What one review changed beyond its own verdict. Computed once, when it is submitted. */
export interface Moments {
  rankUp: Rank | null;
  earned: Commendation[];
}

export const NO_MOMENTS: Moments = { rankUp: null, earned: [] };

const medals = ({ reviews, packs, earned }: PersistedGameState) => commendations(reviews, CASES, { packs, earned });

function momentsOf(before: PersistedGameState, after: PersistedGameState): Moments {
  const today = dayKey();
  const was = rankFor(stats(before.reviews, today).totalPoints).rank;
  const now = rankFor(stats(after.reviews, today).totalPoints).rank;
  return {
    rankUp: now.id !== was.id && now.min > was.min ? now : null,
    earned: newlyEarned(medals(before), medals(after)),
  };
}

/** A submitted review as it was saved, and what it changed. */
export interface Recorded {
  review: Review;
  moments: Moments;
}

/** Saves a review. What it changed is read from the store, so a review that was not added changes nothing. */
export function recordReview(review: Review): Recorded {
  const before = useGame.getState();
  useGame.getState().addReview(review);
  const after = useGame.getState();
  if (after.reviews === before.reviews) return { review, moments: NO_MOMENTS };
  return { review: after.reviews[after.reviews.length - 1], moments: momentsOf(before, after) };
}
