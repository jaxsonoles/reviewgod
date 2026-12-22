import { newlyEarned, type Commendation } from '@/lib/game/commendations';
import { dayKey } from '@/lib/game/daily';
import { rankFor, stats, type Rank, type Review } from '@/lib/game/stats';

/** What one review changed beyond its own verdict. Computed once, when it is submitted. */
export interface Moments {
  rankUp: Rank | null;
  earned: Commendation[];
}

export const NO_MOMENTS: Moments = { rankUp: null, earned: [] };

export function momentsOf(before: Review[], review: Review): Moments {
  const after = [...before, review];
  const today = dayKey();
  const was = rankFor(stats(before, today).totalPoints).rank;
  const now = rankFor(stats(after, today).totalPoints).rank;
  return {
    rankUp: now.id !== was.id && now.min > was.min ? now : null,
    earned: newlyEarned(before, after),
  };
}
