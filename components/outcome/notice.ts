import { Platform } from 'react-native';
import { FadeIn, ReduceMotion } from 'react-native-reanimated';

/**
 * How a notice comes in: after the verdict above it, and in its own place, which is kept for it from the start. So it
 * never lies over the verdict, not even on its way, and nothing moves under the eyes of a reader.
 */
export const NOTICE_IN = FadeIn.delay(400).duration(300).reduceMotion(ReduceMotion.System);

/**
 * For the words next to an icon, in a row that wraps. On web everything grows with the text: once there is no room for a
 * long word beside the icon, the words go below it. Never wider than the row itself.
 */
export const NOTICE_WORDS = Platform.select({ web: 'min-w-[min(5.5rem,100%)] flex-1', default: 'min-w-0 flex-1' });
