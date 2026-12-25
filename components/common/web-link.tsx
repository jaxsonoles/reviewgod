import * as React from 'react';
import { Linking, Platform, Pressable } from 'react-native';

type WebLinkProps = Omit<React.ComponentProps<typeof Pressable>, 'onPress' | 'role'> & { url: string };

/** A pressable that leads out of the game. On web it is a real link to a new tab, on phones it opens the browser. */
export function WebLink({ url, ...props }: WebLinkProps) {
  // react-native-web draws anything with an `href` as an anchor. The types of React Native do not know these two.
  const target =
    Platform.OS === 'web'
      ? { href: url, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } }
      : { onPress: () => void Linking.openURL(url).catch(() => {}) };
  return <Pressable {...props} {...target} role="link" />;
}
