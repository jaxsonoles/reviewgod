import * as React from 'react';
import { AccessibilityInfo, Platform, type HostInstance, type Text } from 'react-native';

/** What `components/ui/text` takes as its ref. It is the element itself on web and the native view on phones. */
type Target = typeof Text;

interface Options {
  /** the focus moves once this is true, which it may be from the start */
  when?: boolean;
  /** leaves the focus alone if the player has already put it on something else */
  polite?: boolean;
  /** what phones also say, for words around the text that the focus skips */
  say?: string;
}

const RETRY_MS = 50;
/** Longer than any text here stays hidden by its entrance animation. */
const GIVE_UP_MS = 1000;
/** Phones need a moment to lay a new text out before it can be focused. */
const NATIVE_MS = 100;

/** Spread this on a text to let `useMoveFocus` focus it on web. Tab still skips it. */
export const FOCUS_TARGET = Platform.OS === 'web' ? { tabIndex: -1 as const } : {};

function focusOnWeb(el: HTMLElement, polite: boolean): () => void {
  const before = document.activeElement;
  if (polite && before && before !== document.body) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = Date.now();
  const attempt = () => {
    const now = document.activeElement;
    // The player, or a dialog, was faster.
    if (now && now !== before && now !== document.body) return;
    el.focus({ preventScroll: true });
    // A text that is still hidden, as it is while its entrance animation waits, refuses the focus.
    if (document.activeElement !== el && Date.now() - start < GIVE_UP_MS) timer = setTimeout(attempt, RETRY_MS);
  };
  attempt();
  return () => clearTimeout(timer);
}

/** Exported for its test. `target` is asked for late, as a text can be gone or drawn anew by then. */
export function focusOnPhone(target: () => Target | null, say?: string): () => void {
  const timer = setTimeout(() => {
    const el = target();
    if (el) AccessibilityInfo.sendAccessibilityEvent(el as unknown as HostInstance, 'focus');
    // Queued, so on iOS it does not cut off the text that just got the focus.
    if (say) AccessibilityInfo.announceForAccessibilityWithOptions(say, { queue: true });
  }, NATIVE_MS);
  return () => clearTimeout(timer);
}

/**
 * Moves the focus of the keyboard and of screen readers to a text, for when what had the focus is gone. Without it
 * a browser falls back to the top of the page and says nothing.
 */
export function useMoveFocus({ when = true, polite = false, say }: Options = {}): React.RefObject<Target | null> {
  const ref = React.useRef<Target>(null);
  const latest = React.useRef({ polite, say });
  latest.current = { polite, say };

  React.useEffect(() => {
    if (!when) return;
    if (Platform.OS === 'web') {
      return ref.current ? focusOnWeb(ref.current as unknown as HTMLElement, latest.current.polite) : undefined;
    }
    return focusOnPhone(() => ref.current, latest.current.say);
  }, [when]);

  return ref;
}
