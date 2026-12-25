import { Link, type Href } from 'expo-router';
import * as React from 'react';
import { Pressable } from 'react-native';

type ScreenLinkProps = Omit<React.ComponentProps<typeof Pressable>, 'onPress' | 'role'> & {
  href: Href;
  /** always opens a new screen, instead of going back to one that is already open */
  push?: boolean;
};

/**
 * A pressable that leads to another screen of the game. On web it is a real link with an address, so Enter, a middle
 * click and "Open in new tab" work. react-native-web gives `role="link"` alone none of these.
 */
export function ScreenLink({ href, push, ...props }: ScreenLinkProps) {
  return (
    <Link href={href} push={push} asChild>
      <Pressable {...props} />
    </Link>
  );
}
