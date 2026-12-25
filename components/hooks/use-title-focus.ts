import { usePathname } from 'expo-router';
import * as React from 'react';
import { Platform } from 'react-native';
import { useMoveFocus } from './use-move-focus';

let first: string | null = null;
let moved = false;

/** Whether the player has gone from the address the page was loaded at to another one, if only to come back. */
export function hasMoved(pathname: string): boolean {
  first ??= pathname;
  if (pathname !== first) moved = true;
  return moved;
}

/** For the root layout, so that screens without `useTitleFocus` count as well. */
export function useNoteMoves(): void {
  const pathname = usePathname();
  React.useEffect(() => {
    hasMoved(pathname);
  }, [pathname]);
}

/**
 * Web only: moves the focus to the title of a screen that opens, so that a screen reader says where the player is now.
 * A page that has just been loaded is left alone, as the browser reads that one out itself.
 */
export function useTitleFocus() {
  const pathname = usePathname();
  // Settled once, or the first screen would take the focus later on.
  const [moves] = React.useState(() => Platform.OS === 'web' && hasMoved(pathname));
  return useMoveFocus({ when: moves });
}
