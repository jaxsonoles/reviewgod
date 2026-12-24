import { useGame } from '@/lib/game/store';
import { router } from 'expo-router';

/** Ends the tutorial, finished or skipped. A new player goes on to the queue, a replay goes back to the You screen. */
export function leaveTutorial(): void {
  const { settings, setSetting } = useGame.getState();
  if (settings.onboarded) {
    router.dismissTo('/you');
    return;
  }
  setSetting('onboarded', true);
  router.replace('/');
}
