import { FOCUS_RING } from '@/components/ui/focus-ring';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, View, type ViewProps } from 'react-native';

/**
 * Web only: keeps a dialog on the screen, however low that is, with its title and its buttons in view. What is long in
 * it gives way: the box of `DialogScroll`, or a ScrollView, down to about two lines. If that is still too high, as with
 * large text on a small screen, the whole dialog scrolls. A low screen is used in full, whatever limit of its own a
 * dialog has, and on a very low one, such as a window at 400% zoom, less room is left empty. The space around things is
 * in pixels, so that it does not grow with the text and take the room for it. Only above and below on a very low screen
 * it still grows: with 16 pixels there, the cross lies over the box of the title at 200% text. How wide a dialog gets is
 * up to its own `sm:max-w-*`. What is left free beside it is the padding of the overlay, or it would undo that.
 */
export const FIT_SCREEN = Platform.select({
  web: 'max-h-full max-w-full shrink overflow-y-auto p-[24px] [@media(max-height:30rem)]:max-h-full [@media(max-height:20rem)]:gap-3 [@media(max-height:20rem)]:py-4',
});

const SetLeast = React.createContext<(height: number) => void>(() => {});

/** The box for the title and the text of a dialog. */
export const DialogHeaderBox = Platform.OS === 'web' ? WebDialogHeaderBox : View;

/** Gives way if it has a `DialogScroll` in it, but only as far as that does, or the buttons would cover the title. */
function WebDialogHeaderBox({ className, style, ...props }: ViewProps) {
  const [least, setLeast] = React.useState(0);
  return (
    <SetLeast.Provider value={setLeast}>
      <View className={cn('has-[>.overflow-y-auto]:shrink', className)} style={[style, { minHeight: least }]} {...props} />
    </SetLeast.Provider>
  );
}

/** Web only: the text of a dialog, which scrolls inside the dialog once the screen is too low for all of it. */
export const DialogScroll = Platform.OS === 'web' ? WebDialogScroll : React.Fragment;

function WebDialogScroll({ children }: { children: React.ReactNode }) {
  const ref = React.useRef<View>(null);
  const [long, setLong] = React.useState(false);
  const [least, setLeast] = React.useState(0);
  const measure = React.useRef(() => {});
  const setLeastOfHeader = React.useContext(SetLeast);
  React.useEffect(() => {
    const box = ref.current as unknown as HTMLElement | null;
    if (!box) return;
    // The observer first calls this after the dialog has given its focus away, so a button still gets it, not the text.
    // The box keeps the focus it has: a phone that is turned must not drop it.
    // Once the focus moves on, the box is no stop any more if there is nothing left to scroll.
    measure.current = () => {
      setLong(box.scrollHeight > box.clientHeight || box === document.activeElement);
      // Two lines, or all of a text that is shorter. Rounded down: a dialog with room must not grow by a part of a pixel.
      const { height, lineHeight } = getComputedStyle(box.firstElementChild!);
      const lines = Math.floor(Math.min(parseFloat(height), 2 * parseFloat(lineHeight)));
      setLeast(lines);
      setLeastOfHeader(box.offsetTop + lines - 1);
    };
    const sizes = new ResizeObserver(() => measure.current());
    // What is above the box too: it can go when the screen gets lower, and then the box starts higher up.
    for (const el of [box, ...box.children, ...box.parentElement!.children]) sizes.observe(el);
    return () => sizes.disconnect();
  }, [setLeastOfHeader]);
  // There is nothing to press in the text, so the box takes the focus itself. The arrow keys then scroll it.
  const stop = long ? ({ role: 'group', 'aria-label': 'Details', tabIndex: 0 } as const) : undefined;
  return (
    <View
      ref={ref}
      {...stop}
      onBlur={() => measure.current()}
      className={cn('shrink overflow-y-auto', FOCUS_RING)}
      style={{ minHeight: least }}>
      {children}
    </View>
  );
}
