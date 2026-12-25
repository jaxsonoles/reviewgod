import { Platform } from 'react-native';

/**
 * What shows where the keyboard is on web: a solid 2px outline, 2px away from the control. The gap matters. On a blue
 * or a red button the outline would not stand out from the button, but it always does from the page in the gap.
 * An outline, not a shadow: Windows leaves shadows out in its high contrast mode.
 */
export const FOCUS_RING = Platform.select({
  web: 'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
});

/** The same just inside the edge, for rows and segments in a box that cuts off what is outside of it. */
export const FOCUS_RING_INSET = Platform.select({
  web: 'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
});
