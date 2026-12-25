import { FadeIn, ReduceMotion } from 'react-native-reanimated';

/**
 * How a notice comes in: after the verdict above it, and in its own place, which is kept for it from the start. So it
 * never lies over the verdict, not even on its way, and nothing moves under the eyes of a reader.
 */
export const NOTICE_IN = FadeIn.delay(400).duration(300).reduceMotion(ReduceMotion.System);
