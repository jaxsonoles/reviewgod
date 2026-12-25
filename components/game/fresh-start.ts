import { clearRuns } from '@/components/oncall/run-page';
import { clearAllAttempts, session } from '@/components/review/attempt-memory';
import { clearCelebrations } from '@/components/status/celebrate';
import { useGame, type GameState, type GameStore } from '@/lib/game/store';
import { create } from 'zustand';

// Each tab keeps some notes outside the save: the clock and the hint of a review that is still open, the on-call run a
// page was opened in, and the shifts it has celebrated. "Reset everything" has to clear them too, and in every tab. So
// each tab watches for the mark that a reset leaves beside the save. The save itself does not tell: an import replaces
// it as well, and its times come from clocks that can be wrong.

/** The mark of the last reset before this tab's notes. Kept with them, for a tab that was away during the next one. */
const KEY = 'got-through-notes-reset';

/** Goes up each time the notes are cleared. A review that was open before that starts over, and leaves no note. */
export const useFreshStarts = create<{ count: number }>()(() => ({ count: 0 }));

export function clearNotesOnReset(store: GameStore): void {
  let known: string | null = null;

  const storedMark = (): string | null => {
    try {
      return session()?.getItem(KEY) ?? null;
    } catch {
      return null;
    }
  };

  const follow = ({ lastReset }: Pick<GameState, 'lastReset'>): void => {
    if (!lastReset) return;
    const stored = storedMark();
    const before = known ?? stored;
    if (lastReset.mark === before) return;
    known = lastReset.mark;
    try {
      session()?.setItem(KEY, known);
    } catch {
      // Storage full or blocked: the copy in memory still covers this session.
    }
    // The first mark a tab reads can be of a reset long ago. Its notes are from after that. And a mark that is gone was
    // deleted in the browser, which is not a reset.
    if (!lastReset.here && (before === null || known === '')) return;
    // Back can lead to a page that the browser had frozen before the reset. If a newer page of this tab has followed the
    // reset by then, the stored notes are from after it. Only what this page has in memory is old.
    const keepStored = !lastReset.here && stored === lastReset.mark;
    clearAllAttempts({ keepStored });
    clearRuns({ keepStored });
    clearCelebrations();
    useFreshStarts.setState(({ count }) => ({ count: count + 1 }));
  };

  follow(store.getState());
  store.subscribe(follow);
}

clearNotesOnReset(useGame);
