import * as React from 'react';
import type { LayoutChangeEvent, ScrollView } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/** Scrolls a short diff of the tutorial to the middle of its scroll view, or to the buttons. The change sits in the middle of its context lines. */
export function useShowDiff(low: boolean) {
  const scroller = React.useRef<ScrollView>(null);
  // On a low screen the whole page scrolls instead, with the bar at its top.
  const page = React.useRef<ScrollView>(null);
  const pageHeight = React.useRef(0);
  const barHeight = React.useRef(0);
  const viewHeight = React.useRef(0);
  const diff = React.useRef({ y: 0, height: 0 });
  const reduced = useReducedMotion();

  return {
    page,
    scroller,
    onPageLayout: (e: LayoutChangeEvent) => {
      pageHeight.current = e.nativeEvent.layout.height;
    },
    onBarLayout: (e: LayoutChangeEvent) => {
      barHeight.current = e.nativeEvent.layout.height;
    },
    onViewLayout: (e: LayoutChangeEvent) => {
      viewHeight.current = e.nativeEvent.layout.height;
    },
    onDiffLayout: (e: LayoutChangeEvent) => {
      diff.current = e.nativeEvent.layout;
    },
    showDiff: () => {
      const { y, height } = diff.current;
      const [view, from, room] = low ? [page, barHeight.current + y, pageHeight.current] : [scroller, y, viewHeight.current];
      view.current?.scrollTo({ y: Math.max(0, from + (height - room) / 2), animated: !reduced });
    },
    /** On a low screen only: elsewhere the buttons are always in sight. */
    showActions: () => page.current?.scrollToEnd({ animated: !reduced }),
  };
}
