import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, ScrollView, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewProps } from 'react-native';
import { keepPlace, type Place } from './place';

type Scroller = { current: ScrollView | null };

const Bars = React.createContext<{ low: boolean; at: Place }>({ low: false, at: { current: 0 } });

/**
 * For one of the two scroll views of a `BarsScreen`, of which only one scrolls at a time. When the other one takes
 * over, it goes on from where the player was. Text wraps in another way on a phone that was turned, so that place is
 * kept as a part of the whole height.
 */
function useTurns(scroller: Scroller, active: boolean, at: Place, fullWhenIdle: boolean): ScrollViewProps {
  const was = React.useRef(active);
  const [place] = React.useState(() => keepPlace(at, (y) => scroller.current?.scrollTo({ y, animated: false }), fullWhenIdle));
  React.useLayoutEffect(() => {
    if (was.current === active) return;
    was.current = active;
    if (!active) return;
    if (Platform.OS !== 'web') return place.takeOver();
    // The new height can be read at once there.
    const el = scroller.current?.getScrollableNode() as HTMLElement | undefined;
    if (el) scroller.current?.scrollTo({ y: at.current * el.scrollHeight, animated: false });
  });
  return {
    // On web a scroll view with nothing to scroll is not in the way, and one that is off would stop a finger on it.
    scrollEnabled: Platform.OS === 'web' || active,
    // An iPhone scrolls to the top when its status bar is pressed, but only if a single scroll view on the screen asks for it.
    scrollsToTop: active,
    scrollEventThrottle: 100,
    onScroll: ({ nativeEvent: { contentOffset, contentSize } }: NativeSyntheticEvent<NativeScrollEvent>) =>
      place.scrolled(contentOffset.y, contentSize.height, active),
    onContentSizeChange: Platform.OS === 'web' ? undefined : (width, height) => place.sized(width, height, active),
  };
}

interface BarsScreenProps {
  /** too low to pin the bars: everything scrolls as one page */
  low: boolean;
  /** a new step starts at its top */
  step: string;
  scroller: Scroller;
  onLayout: ScrollViewProps['onLayout'];
  children: React.ReactNode;
}

/**
 * A screen with a bar at the top, one at the bottom and a `BetweenBars` between them. On a low screen the bars are not
 * pinned, and scroll with the rest. That is a matter of which of two scroll views scrolls, not of what is in them: a
 * phone that is turned keeps the comment being typed, an answer that was picked and what has the focus.
 */
export function BarsScreen({ low, step, scroller, onLayout, children }: BarsScreenProps) {
  const at = React.useRef(0);
  const turns = useTurns(scroller, low, at, false);
  React.useLayoutEffect(() => {
    at.current = 0;
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [step, scroller]);
  const bars = React.useMemo(() => ({ low, at }), [low]);
  return (
    <Bars.Provider value={bars}>
      <ScrollView
        ref={scroller}
        {...turns}
        onLayout={onLayout}
        className={cn('bg-background flex-1', FOCUS_RING_INSET)}
        contentContainerStyle={low ? { flexGrow: 1 } : { flex: 1 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={low}>
        {children}
      </ScrollView>
    </Bars.Provider>
  );
}

/** As high as what is in it while the whole screen scrolls. */
const AS_HIGH_AS_NEEDED = { flexGrow: 1, flexShrink: 0, flexBasis: 'auto', overflow: 'visible' } as const;

/** The scroll view between the bars of a `BarsScreen`. */
export function BetweenBars({ scroller, className, ...props }: Omit<ScrollViewProps, 'ref'> & { scroller?: Scroller }) {
  const { low, at } = React.useContext(Bars);
  const own = React.useRef<ScrollView>(null);
  const ref = scroller ?? own;
  const turns = useTurns(ref, !low, at, true);
  return <ScrollView ref={ref} {...turns} className={cn(FOCUS_RING_INSET, className)} style={low ? AS_HIGH_AS_NEEDED : undefined} {...props} />;
}

/** For the box around a `BetweenBars` and the bar at the bottom. */
export const aroundBars = (low: boolean) => (low ? 'grow' : 'flex-1');
