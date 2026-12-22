import { reviewHref } from '@/components/game/progress';
import { onCallState } from '@/lib/game/oncall';
import { useGame } from '@/lib/game/store';
import { router } from 'expo-router';

/** Hand over the pager: close any current run (so it counts toward the best), start a new one, open its first page. */
export function startRun(): void {
  const game = useGame.getState();
  if (game.onCall.run) game.finishOnCall();
  game.startOnCall();
  const { onCall, reviews } = useGame.getState();
  const run = onCall.run;
  const next = run ? onCallState(run, reviews).nextId : null;
  if (run && next) router.push(reviewHref(next, 'oncall', { run: run.id }));
}

/** Open the current run's next page, if there is one. */
export function continueRun(): void {
  const { onCall, reviews } = useGame.getState();
  const run = onCall.run;
  const next = run ? onCallState(run, reviews).nextId : null;
  if (run && next) router.push(reviewHref(next, 'oncall', { run: run.id }));
}
