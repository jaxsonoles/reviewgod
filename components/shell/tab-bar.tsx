import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { router, usePathname } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isActive, NAV_ITEMS } from './nav-items';

export function TabBar() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  return (
    <View
      role="tablist"
      className="border-border bg-background flex-row border-t"
      style={{ paddingBottom: insets.bottom }}>
      {NAV_ITEMS.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Pressable
            key={item.href}
            role="tab"
            aria-selected={active}
            accessibilityLabel={item.label}
            onPress={() => router.navigate(item.href)}
            className={cn('min-h-14 flex-1 items-center justify-center gap-1 pb-1 pt-2', FOCUS_RING_INSET)}>
            <Icon
              as={item.icon}
              className={cn('size-[22px]', active ? 'text-primary dark:text-accent-foreground' : 'text-muted-foreground')}
              strokeWidth={active ? 2.25 : 1.75}
            />
            <Text
              numberOfLines={1}
              className={cn(
                'text-[11px] leading-[14px]',
                active ? 'text-primary dark:text-accent-foreground font-sans-semibold' : 'text-muted-foreground font-sans-medium'
              )}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
