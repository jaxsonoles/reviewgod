import { useIsFocused, usePathname } from 'expo-router';
import * as React from 'react';
import { Platform } from 'react-native';
import { useMoveFocus } from './use-move-focus';

let first: string | null = null;
let moved = false;

/** Whether the player has gone from the address the page was loaded at to another one, if only to come back. */
function hasMoved(pathname: string): boolean {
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
 * False on web while another screen lies over this one. A screen that was left that way stays in the page, and what had
 * the focus on it does not get it back. Always true on phones, which look after this themselves.
 */
export function useOnTop(): boolean {
  const focused = useIsFocused();
  return Platform.OS !== 'web' || focused;
}

/**
 * Web only: moves the focus to the title of a screen that opens or comes back, so that a screen reader says where the
 * player is now. A page that has just been loaded is left alone, as the browser reads that one out itself.
 */
export function useTitleFocus() {
  const pathname = usePathname();
  const onTop = useOnTop();
  // Not worked out again for a screen that stays on top, or the first one would take the focus later on.
  const [moves, setMoves] = React.useState(() => Platform.OS === 'web' && hasMoved(pathname));
  if (!onTop && !moves) setMoves(true);
  return useMoveFocus({ when: moves && onTop });
}
