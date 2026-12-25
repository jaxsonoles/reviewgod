import * as React from 'react';
import { AccessibilityInfo, Platform, type HostInstance, type Text } from 'react-native';

/** What `components/ui/text` takes as its ref. It is the element itself on web and the native view on phones. */
type Target = typeof Text;

interface Options {
  /** the focus moves once this is true, which it may be from the start */
  when?: boolean;
  /**
   * For a text that comes later than the press that asked for it. Leaves the focus alone if this says that the player
   * has gone on since. On web also if they have put the focus on something else, which phones cannot tell.
   */
  polite?: () => boolean;
  /** how long the entrance animation of the text takes in ms, from its delay to its end */
  entrance?: number;
  /** what phones also say, for words around the text that the focus skips */
  say?: string;
}

const RETRY_MS = 50;
/** How long to go on trying once the entrance animation of a text should be over. */
const GIVE_UP_MS = 1000;
/** Phones need a moment to lay a new text out before it can be focused. */
const NATIVE_MS = 100;

/** Spread this on a text to let `useMoveFocus` focus it on web. Tab still skips it. */
export const FOCUS_TARGET = Platform.OS === 'web' ? { tabIndex: -1 as const } : {};

type How = Omit<Options, 'when'>;

function focusOnWeb(el: HTMLElement, { polite, entrance = 0 }: How): () => void {
  const before = document.activeElement;
  if (polite && before && before !== document.body) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = Date.now();
  const attempt = () => {
    const now = document.activeElement;
    // The player, or a dialog, was faster.
    if (polite?.() || (now && now !== before && now !== document.body)) return;
    el.focus({ preventScroll: true });
    // A text that is still hidden, as it is while its entrance animation waits, refuses the focus.
    if (document.activeElement !== el && Date.now() - start < entrance + GIVE_UP_MS) timer = setTimeout(attempt, RETRY_MS);
  };
  attempt();
  return () => clearTimeout(timer);
}

/**
 * Exported for its test. `target` is asked for late, as a text can be gone or drawn anew by then. There is one try
 * only, as a phone does not tell whether it worked. So it waits until the text is all there: VoiceOver does not go to
 * a text that its entrance animation still hides.
 */
export function focusOnPhone(target: () => Target | null, { polite, entrance = 0, say }: How = {}): () => void {
  const timer = setTimeout(() => {
    if (polite?.()) return;
    const el = target();
    if (el) AccessibilityInfo.sendAccessibilityEvent(el as unknown as HostInstance, 'focus');
    // Queued, so on iOS it does not cut off the text that just got the focus.
    if (say) AccessibilityInfo.announceForAccessibilityWithOptions(say, { queue: true });
  }, entrance + NATIVE_MS);
  return () => clearTimeout(timer);
}

/** Moves the focus at once, for a press that takes away the very control it was on. */
export function moveFocusTo(ref: React.RefObject<Target | null>): void {
  if (Platform.OS === 'web') (ref.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
  else focusOnPhone(() => ref.current);
}

/**
 * Moves the focus of the keyboard and of screen readers to a text, for when what had the focus is gone. Without it
 * a browser falls back to the top of the page and says nothing.
 */
export function useMoveFocus({ when = true, ...how }: Options = {}): React.RefObject<Target | null> {
  const ref = React.useRef<Target>(null);
  const latest = React.useRef<How>(how);
  latest.current = how;

  React.useEffect(() => {
    if (!when) return;
    if (Platform.OS === 'web') {
      return ref.current ? focusOnWeb(ref.current as unknown as HTMLElement, latest.current) : undefined;
    }
    return focusOnPhone(() => ref.current, latest.current);
  }, [when]);

  return ref;
}
