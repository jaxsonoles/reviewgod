import { FOCUS_RING } from '@/components/ui/focus-ring';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, View } from 'react-native';

/**
 * Web only: keeps a dialog on the screen, however low that is, with its title and its buttons in view. What is long in
 * it gives way: the box of `DialogScroll`, or a ScrollView. Only if the title and the buttons alone are too high does
 * the whole dialog scroll. A low screen is used in full, whatever limit of its own a dialog has, and on a very low one,
 * such as a window at 400% zoom, less room is left empty.
 */
export const FIT_SCREEN = Platform.select({
  web: 'max-h-full shrink overflow-y-auto [@media(max-height:30rem)]:max-h-full [@media(max-height:20rem)]:gap-3 [@media(max-height:20rem)]:py-4',
});

/** Web only: a header gives way if it has a `DialogScroll` in it. Without one, what is in it would be cut off. */
export const HEADER_GIVES_WAY = Platform.select({ web: 'has-[>.overflow-y-auto]:shrink' });

/** Web only: the text of a dialog, which scrolls inside the dialog once the screen is too low for all of it. */
export const DialogScroll = Platform.OS === 'web' ? WebDialogScroll : React.Fragment;

function WebDialogScroll({ children }: { children: React.ReactNode }) {
  const ref = React.useRef<View>(null);
  const [long, setLong] = React.useState(false);
  React.useEffect(() => {
    const box = ref.current as unknown as HTMLElement | null;
    if (!box) return;
    // The observer first calls this after the dialog has given its focus away, so a button still gets it, not the text.
    // The box keeps the focus it has: a phone that is turned must not drop it.
    const sizes = new ResizeObserver(() => setLong(box.scrollHeight > box.clientHeight || box === document.activeElement));
    for (const el of [box, ...box.children]) sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  // There is nothing to press in the text, so the box takes the focus itself. The arrow keys then scroll it.
  const stop = long ? ({ role: 'group', 'aria-label': 'Details', tabIndex: 0 } as const) : undefined;
  return (
    <View ref={ref} {...stop} className={cn('shrink overflow-y-auto', FOCUS_RING)}>
      {children}
    </View>
  );
}
