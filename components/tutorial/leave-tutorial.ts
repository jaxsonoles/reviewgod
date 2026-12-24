import { useGame } from '@/lib/game/store';
import { router } from 'expo-router';

/** Until this is set, opening the queue leads back to the introduction. */
export function markOnboarded(): void {
  useGame.getState().setSetting('onboarded', true);
}

/** Ends the tutorial, finished or skipped. A new player goes on to the queue, a replay goes back to the You screen. */
export function leaveTutorial(): void {
  if (useGame.getState().settings.onboarded) {
    router.dismissTo('/you');
    return;
  }
  markOnboarded();
  router.replace('/');
}
