import { reviewHref } from '@/components/game/progress';
import { CASES } from '@/lib/game/cases';
import { dayKey } from '@/lib/game/daily';
import { onCallState, unplayedShiftIds } from '@/lib/game/oncall';
import { useGame } from '@/lib/game/store';
import { router, useFocusEffect } from 'expo-router';
import { rememberRun } from './run-page';

/**
 * A page was pushed and no screen with a button for it has had the focus since. Not a timer: a busy phone can
 * handle the second tap of a double tap at any time, and a player can be back for an honest tap at once.
 */
let opening = false;

const readyToOpen = () => {
  opening = false;
};

/**
 * Every screen with a button that calls `startRun` or `continueRun` must use this, or the button stays dead after
 * Back. Use it in a part that stays mounted while the page opens: mounting on a screen in focus counts too.
 */
export function useReadyToOpen(): void {
  useFocusEffect(readyToOpen);
}

function openPage(runId: string, next: string): void {
  rememberRun(next, runId);
  opening = true;
  try {
    router.push(reviewHref(next, 'oncall'));
  } catch (error) {
    // No page opened, so the focus will not come back.
    opening = false;
    throw error;
  }
}

/** Hand over the pager: close any current run (so it counts toward the best), start a new one, open its first page. */
export function startRun(): void {
  if (opening) return;
  const today = dayKey();
  const game = useGame.getState();
  if (game.onCall.run) game.finishOnCall();
  game.startOnCall(today);
  const { onCall, reviews, shift, packs } = useGame.getState();
  const run = onCall.run;
  const defer = unplayedShiftIds(today, reviews, shift, packs);
  const next = run ? onCallState(run, reviews, CASES, defer).nextId : null;
  if (!run || !next) return;
  openPage(run.id, next);
}

/** Open the current run's next page, if there is one. */
export function continueRun(): void {
  if (opening) return;
  const today = dayKey();
  const { onCall, reviews, shift, packs } = useGame.getState();
  const run = onCall.run;
  const defer = unplayedShiftIds(today, reviews, shift, packs);
  const next = run ? onCallState(run, reviews, CASES, defer).nextId : null;
  if (!run || !next) return;
  openPage(run.id, next);
}
