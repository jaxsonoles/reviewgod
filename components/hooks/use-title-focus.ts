import * as React from 'react';
import { Platform } from 'react-native';
import { useMoveFocus } from './use-move-focus';

let opened = false;

/** Called once the first screen is there. */
export function markOpened(): void {
  opened = true;
}

/**
 * Web only: moves the focus to the title of a screen that opens, so that a screen reader says where the player is now.
 * A page that has just been loaded is left alone, as the browser reads that one out itself.
 */
export function useTitleFocus() {
  const [moves] = React.useState(() => Platform.OS === 'web' && opened);
  return useMoveFocus({ when: moves });
}
