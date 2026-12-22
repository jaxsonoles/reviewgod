import { useGame } from '@/lib/game/store';
import * as Haptics from 'expo-haptics';
import * as React from 'react';
import { Platform } from 'react-native';

type Kind = 'select' | 'success' | 'warning' | 'error';

/** Haptics that respect the player's setting and do nothing on web. */
export function useHaptics() {
  const enabled = useGame((s) => s.settings.haptics);
  return React.useCallback(
    (kind: Kind) => {
      if (!enabled || Platform.OS === 'web') return;
      const run =
        kind === 'select'
          ? Haptics.selectionAsync()
          : Haptics.notificationAsync(
              kind === 'success'
                ? Haptics.NotificationFeedbackType.Success
                : kind === 'warning'
                  ? Haptics.NotificationFeedbackType.Warning
                  : Haptics.NotificationFeedbackType.Error
            );
      run.catch(() => {});
    },
    [enabled]
  );
}
