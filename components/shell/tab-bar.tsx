import { ScreenLink } from '@/components/common/screen-link';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { TAB_TEXT_MAX } from '@/components/ui/text-scale';
import { cn } from '@/lib/utils';
import { router, usePathname } from 'expo-router';
import { Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isActive, NAV_ITEMS, type NavItem } from './nav-items';

const WEB = Platform.OS === 'web';

/** Navigation on web, where tabs would promise arrow keys and panels. Phones have a tab bar of their own to match. */

export function TabBar() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  return (
    <View
      role={WEB ? 'navigation' : 'tablist'}
      aria-label={WEB ? 'Main' : undefined}
      className="border-border bg-background flex-row border-t"
      style={{ paddingBottom: insets.bottom }}>
      {NAV_ITEMS.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Tab
            key={item.href}
            item={item}
            active={active}
            className={cn('min-h-14 flex-1 items-center justify-center gap-1 pb-1 pt-2', FOCUS_RING_INSET)}>
            <Icon
              as={item.icon}
              className={cn('size-[22px]', active ? 'text-primary dark:text-accent-foreground' : 'text-muted-foreground')}
              strokeWidth={active ? 2.25 : 1.75}
            />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={TAB_TEXT_MAX}
              className={cn(
                'text-[11px] leading-[14px]',
                active ? 'text-primary dark:text-accent-foreground font-sans-semibold' : 'text-muted-foreground font-sans-medium'
              )}>
              {item.label}
            </Text>
          </Tab>
        );
      })}
    </View>
  );
}

interface TabProps {
  item: NavItem;
  active: boolean;
  className: string;
  children: React.ReactNode;
}

function Tab({ item, active, ...props }: TabProps) {
  if (WEB) return <ScreenLink href={item.href} aria-current={active ? 'page' : undefined} {...props} />;
  return (
    <Pressable
      role="tab"
      aria-selected={active}
      accessibilityLabel={item.label}
      onPress={() => router.navigate(item.href)}
      {...props}
    />
  );
}
