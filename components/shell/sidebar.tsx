import { useShift } from '@/components/game/progress';
import { Icon } from '@/components/ui/icon';
import { Progress } from '@/components/ui/progress';
import { Text } from '@/components/ui/text';
import { shiftNumber } from '@/lib/game/daily';
import { useGame } from '@/lib/game/store';
import { cn } from '@/lib/utils';
import { router, usePathname } from 'expo-router';
import { Platform, Pressable, View } from 'react-native';
import { LogoMark } from './logo-mark';
import { isActive, NAV_ITEMS } from './nav-items';

export function Sidebar() {
  const pathname = usePathname();
  const hydrated = useGame((s) => s.hydrated);
  const shift = useShift();

  return (
    <View className="bg-sidebar border-sidebar-border w-60 border-r px-3 pb-4 pt-5">
      <View className="mb-6 flex-row items-center gap-2.5 px-2">
        <LogoMark size={26} />
        <Text className="font-sans-semibold text-[15px] tracking-tight">Got Through</Text>
      </View>
      <View role="navigation" aria-label="Main" className="gap-0.5">
        {NAV_ITEMS.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Pressable
              key={item.href}
              role="link"
              aria-current={active ? 'page' : undefined}
              onPress={() => router.navigate(item.href)}
              className={cn(
                'min-h-10 flex-row items-center gap-3 rounded-md px-2.5',
                active ? 'bg-sidebar-accent' : '',
                Platform.select({
                  web: 'hover:bg-sidebar-accent outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                })
              )}>
              <Icon
                as={item.icon}
                className={cn('size-[18px]', active ? 'text-primary dark:text-accent-foreground' : 'text-muted-foreground')}
              />
              <Text
                className={cn(
                  'text-sm',
                  active ? 'font-sans-semibold text-sidebar-accent-foreground' : 'font-sans-medium text-muted-foreground'
                )}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View className="flex-1" />
      {hydrated && shift.total > 0 ? (
        <View className="gap-2 px-2.5">
          <View className="flex-row items-baseline justify-between">
            <Text className="font-sans-medium text-xs">Shift {shiftNumber(shift.day)}</Text>
            <Text className="text-muted-foreground font-mono text-xs">
              {shift.done}/{shift.total}
            </Text>
          </View>
          <Progress
            value={(shift.done / shift.total) * 100}
            className="bg-idle h-1.5"
            indicatorClassName="bg-primary"
            aria-label={`${shift.done} of ${shift.total} pull requests reviewed today`}
          />
        </View>
      ) : null}
    </View>
  );
}
