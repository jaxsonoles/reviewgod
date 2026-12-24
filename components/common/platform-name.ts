import { Platform } from 'react-native';

/** "web", "ios 26.0" or "android 36", for problem reports. */
export function platformName(): string {
  return Platform.OS === 'web' ? 'web' : `${Platform.OS} ${Platform.Version}`;
}
