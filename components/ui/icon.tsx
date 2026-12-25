import { TextClassContext } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import type { LucideIcon, LucideProps } from 'lucide-react-native';
import * as React from 'react';
import { Platform, View } from 'react-native';
import { withUniwind } from 'uniwind';

type IconProps = LucideProps & {
  as: LucideIcon;
} & React.RefAttributes<LucideIcon>;

function IconImpl({ as: IconComponent, ...props }: IconProps) {
  return <IconComponent {...props} />;
}

const StyledIcon = withUniwind(IconImpl, {
  size: {
    fromClassName: 'className',
    styleProperty: 'width',
  },
  color: {
    fromClassName: 'className',
    styleProperty: 'color',
  },
});

/**
 * Any Lucide icon, sized and coloured with `className`: `<Icon as={X} className="text-bad size-4" />`.
 *
 * On web the classes go on a wrapper and the icon inherits `currentColor`. Resolving the colour in
 * JavaScript, as native does, has no stylesheet to read while the static page is rendered, and
 * hydration keeps that uncoloured markup: every icon turned black after a refresh.
 */
function Icon({ as: IconComponent, className, ...props }: IconProps) {
  const textClass = React.useContext(TextClassContext);
  const classes = cn('text-foreground size-5', textClass, className);
  if (Platform.OS === 'web') {
    return (
      <View className={cn('shrink-0', classes)} pointerEvents="none" aria-hidden>
        <IconComponent size="100%" color="currentColor" {...props} />
      </View>
    );
  }
  return <StyledIcon as={IconComponent} className={classes} {...props} />;
}

export { Icon };
