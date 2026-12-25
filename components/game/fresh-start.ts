import { clearRuns } from '@/components/oncall/run-page';
import { clearAllAttempts, session } from '@/components/review/attempt-memory';
import { clearCelebrations } from '@/components/status/celebrate';
import { useSaveStatus } from '@/lib/game/save-status';
import { useGame, type GameStore, type PersistedGameState } from '@/lib/game/store';
import { create } from 'zustand';

type Save = Pick<PersistedGameState, 'reviews' | 'replacedAt'> & { hydrated: boolean };

// Each tab keeps some notes outside the save: the clock and the hint of a review that is still open, the on-call run a
// page was opened in, and the shifts it has celebrated. "Reset everything" has to clear them too, and in every tab. So
// each tab watches the save for a reset, and it makes no difference which one has the button.

/** The `replacedAt` of the save this tab's notes belong to. Kept with them, for a tab that was away during the reset. */
const KEY = 'got-through-notes-since';

/** Goes up each time the notes are cleared. A review that was open before that starts over, and leaves no note. */
export const useFreshStarts = create<{ count: number }>()(() => ({ count: 0 }));

/**
 * Clears the notes when the save is emptied after they were made. An import, and a new save in place of a damaged one,
 * move `replacedAt` too. But the player goes on with the reviews that are in it, or with the very same list, and a hint
 * that was used stays used.
 */
export function clearNotesOnReset(store: GameStore): void {
  let since: number | null = null;

  const notesSince = (): number | null => {
    if (since !== null) return since;
    try {
      const at = Number(session()?.getItem(KEY) ?? NaN);
      return Number.isFinite(at) ? at : null;
    } catch {
      return null;
    }
  };

  const noteSince = (replacedAt: number): void => {
    since = replacedAt;
    try {
      session()?.setItem(KEY, String(replacedAt));
    } catch {
      // Storage full or blocked: the copy in memory still covers this session.
    }
  };

  const follow = (save: Save, last: Save | null): void => {
    // Before a save has loaded there is nothing to compare with, and the first one that does may have been reset long
    // ago. A reset in this tab does not wait for that.
    const { problem } = useSaveStatus.getState();
    const unread = !save.hydrated || problem === 'unreadable' || problem === 'corrupt';
    if (unread && save.replacedAt === 0) return;
    const before = notesSince() ?? (unread ? 0 : null);
    if (before !== null && save.replacedAt <= before) return;
    noteSince(save.replacedAt);
    if (before === null || save.reviews === last?.reviews || save.reviews.some((r) => r.at <= save.replacedAt)) return;
    clearAllAttempts();
    clearRuns();
    clearCelebrations();
    useFreshStarts.setState(({ count }) => ({ count: count + 1 }));
  };

  follow(store.getState(), null);
  store.subscribe(follow);
}

clearNotesOnReset(useGame);
