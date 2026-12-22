import { useWindowDimensions } from 'react-native';
import { useIsClient } from './use-is-client';

/** Width at which the sidebar and the two-pane review replace tabs and stacked panes. */
export const WIDE = 900;

export function useLayout() {
  const { width: windowWidth } = useWindowDimensions();
  // The static HTML is rendered without a window, as a phone. Match it while hydrating.
  const width = useIsClient() ? windowWidth : 0;
  return {
    width,
    wide: width >= WIDE,
    /** room for a side column next to the main one, sidebar included */
    roomy: width >= 1200,
    /** phones: a single line-number gutter in diffs, tighter padding */
    compact: width < 600,
  };
}
