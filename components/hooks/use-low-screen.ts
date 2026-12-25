import * as React from 'react';
import { Platform, useWindowDimensions } from 'react-native';

/** Under this height, at the normal text size, two pinned bars leave too little of the screen to read between them. */
const LOW = 500;

/** The bars grow with the text, so a screen counts as low sooner when the text is large. */
export const isLow = (height: number, fontScale: number): boolean => height < LOW * fontScale;

/** In em, which stands for the text size of the browser here. A `rem` or `em` of the page itself has no say in it. */
const HIGH_ENOUGH = `(min-height: ${LOW / 16}em)`;

const subscribe = (changed: () => void) => {
  const query = window.matchMedia(HIGH_ENOUGH);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** Not from `useWindowDimensions`: there the keyboard of a phone makes the window lower, and the bars would jump. */
const useLowOnWeb = () =>
  React.useSyncExternalStore(
    subscribe,
    () => !window.matchMedia(HIGH_ENOUGH).matches,
    // The static HTML is rendered without a window, as a phone held upright.
    () => false
  );

function useLowOnPhone(): boolean {
  const { height, fontScale } = useWindowDimensions();
  return isLow(height, fontScale);
}

/** Whether the screen is too low to pin bars to its edges: a phone on its side, a zoomed browser, very large text. */
export const useLowScreen = Platform.OS === 'web' ? useLowOnWeb : useLowOnPhone;
