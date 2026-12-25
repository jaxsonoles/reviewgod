import { reviewHref } from '@/components/game/progress';
import { CASES } from '@/lib/game/cases';
import { dayKey } from '@/lib/game/daily';
import { onCallState, unplayedShiftIds } from '@/lib/game/oncall';
import { useGame } from '@/lib/game/store';
import { router } from 'expo-router';
import { rememberRun } from './run-page';

/** Hand over the pager: close any current run (so it counts toward the best), start a new one, open its first page. */
export function startRun(): void {
  const today = dayKey();
  const game = useGame.getState();
  if (game.onCall.run) game.finishOnCall();
  game.startOnCall(today);
  const { onCall, reviews, shift, packs } = useGame.getState();
  const run = onCall.run;
  const defer = unplayedShiftIds(today, reviews, shift, packs);
  const next = run ? onCallState(run, reviews, CASES, defer).nextId : null;
  if (!run || !next) return;
  rememberRun(next, run.id);
  router.push(reviewHref(next, 'oncall'));
}

/** Open the current run's next page, if there is one. */
export function continueRun(): void {
  const today = dayKey();
  const { onCall, reviews, shift, packs } = useGame.getState();
  const run = onCall.run;
  const defer = unplayedShiftIds(today, reviews, shift, packs);
  const next = run ? onCallState(run, reviews, CASES, defer).nextId : null;
  if (!run || !next) return;
  rememberRun(next, run.id);
  router.push(reviewHref(next, 'oncall'));
}
