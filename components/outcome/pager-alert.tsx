import { plural } from '@/components/game/dates';
import { useLayout } from '@/components/hooks/use-layout';
import { LogoMark } from '@/components/shell/logo-mark';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { X } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';
import Animated, { ReduceMotion, SlideInUp, SlideOutUp } from 'react-native-reanimated';

const SHOW_MS = 5200;

/**
 * The game's own pager. It interrupts the outcome like a real page would, then leaves.
 * It pages you, inside the game, never the real project.
 */
export function PagerAlert({ repo, days }: { repo: string; days: number }) {
  const { wide } = useLayout();
  const [open, setOpen] = React.useState(true);

  React.useEffect(() => {
    const t = setTimeout(() => setOpen(false), SHOW_MS);
    return () => clearTimeout(t);
  }, []);

  if (!open) return null;
  return (
    <Animated.View
      entering={SlideInUp.springify().damping(17).reduceMotion(ReduceMotion.System)}
      exiting={SlideOutUp.duration(260).reduceMotion(ReduceMotion.System)}
      role="alert"
      className={cn('absolute z-20', wide ? 'right-6 top-4 w-[380px]' : 'left-3 right-3 top-3')}>
      <View className="bg-popover border-border gap-1.5 rounded-xl border py-3 pl-3.5 pr-1.5 shadow-lg shadow-black/15">
        <View className="flex-row items-center gap-2">
          <LogoMark size={18} />
          <Text className="font-sans-medium text-xs">Got Through on-call</Text>
          <Text className="text-muted-foreground text-xs">· now</Text>
          <View className="bg-bad-fill rounded px-1.5 py-0.5">
            <Text className="font-mono-semibold text-[10px] text-white">SEV 2</Text>
          </View>
          <View className="flex-1" />
          <Button variant="ghost" size="icon" className="-my-3" onPress={() => setOpen(false)} accessibilityLabel="Dismiss the page">
            <Icon as={X} className="text-muted-foreground size-4" />
          </Button>
        </View>
        <Text className="font-sans-semibold pr-2 text-[15px]">Your pager just went off</Text>
        <Text className="text-muted-foreground pr-2 text-[13px] leading-5">
          The change you approved is failing in your production. In the real {repo} history it went unfixed for{' '}
          {days < 1 ? 'under a day' : plural(days, 'day')}.
        </Text>
      </View>
    </Animated.View>
  );
}
