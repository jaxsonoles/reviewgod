import * as React from 'react';
import type { LayoutChangeEvent, ScrollView } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/** Scrolls a short diff to the middle of its scroll view. The change sits in the middle of its context lines. */
export function useShowDiff() {
  const scroller = React.useRef<ScrollView>(null);
  const viewHeight = React.useRef(0);
  const diff = React.useRef({ y: 0, height: 0 });
  const reduced = useReducedMotion();

  return {
    scroller,
    onViewLayout: (e: LayoutChangeEvent) => {
      viewHeight.current = e.nativeEvent.layout.height;
    },
    onDiffLayout: (e: LayoutChangeEvent) => {
      diff.current = e.nativeEvent.layout;
    },
    showDiff: () => {
      const { y, height } = diff.current;
      scroller.current?.scrollTo({ y: Math.max(0, y + (height - viewHeight.current) / 2), animated: !reduced });
    },
  };
}
