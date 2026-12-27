import { Platform, useWindowDimensions } from 'react-native';

const LARGE = 1.5;
const NARROW = 360;

/** Whether what stands side by side at the normal text size has to go one under the other on a phone. */
export const isLargeText = (fontScale: number): boolean => fontScale >= LARGE;

/** Whether two buttons go one under the other on a phone. */
export const isStacked = (width: number, fontScale: number): boolean => width < NARROW || isLargeText(fontScale);

/** Always false on web. A browser does not say how large its text is, but its styles can ask what has room. */
export function useLargeText(): boolean {
  const { fontScale } = useWindowDimensions();
  return Platform.OS !== 'web' && isLargeText(fontScale);
}

/**
 * For each of two buttons in a row that wraps, next to a `flex-1` or the like: they share the row while their labels
 * fit, and else go one under the other. On web that is as soon as one of them has less room than its label needs.
 */
export function usePairedButton(): string {
  const { width, fontScale } = useWindowDimensions();
  if (Platform.OS === 'web') return 'min-w-fit';
  // At least as wide as "Take a break" needs, which has the smaller part of its row.
  return isStacked(width, fontScale) ? 'min-w-full' : 'min-w-[120px]';
}
