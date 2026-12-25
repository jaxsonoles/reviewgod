import { ScreenLink } from '@/components/common/screen-link';
import { useLayout } from '@/components/hooks/use-layout';
import { Button } from '@/components/ui/button';
import { FOCUS_RING } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { Commendation } from '@/lib/game/commendations';
import { cn } from '@/lib/utils';
import { Medal, X } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';
import Animated, { FadeOutUp, ReduceMotion, SlideInUp } from 'react-native-reanimated';

const SHOW_MS = 6500;

/** A small notice when a review earns a commendation. Waits for the verdict (and any page) first. */
export function CommendationNotice({ items, delay }: { items: Commendation[]; delay: number }) {
  const { wide } = useLayout();
  const [state, setState] = React.useState<'waiting' | 'open' | 'gone'>('waiting');

  React.useEffect(() => {
    if (state === 'waiting') {
      const t = setTimeout(() => setState('open'), delay);
      return () => clearTimeout(t);
    }
    if (state === 'open') {
      const t = setTimeout(() => setState('gone'), SHOW_MS);
      return () => clearTimeout(t);
    }
  }, [state, delay]);

  if (state !== 'open' || items.length === 0) return null;
  const first = items[0];
  const more = items.length - 1;
  return (
    <Animated.View
      entering={SlideInUp.springify().damping(17).reduceMotion(ReduceMotion.System)}
      exiting={FadeOutUp.duration(220).reduceMotion(ReduceMotion.System)}
      role="status"
      aria-live="polite"
      className={cn('absolute z-20', wide ? 'right-6 top-4 w-[380px]' : 'left-3 right-3 top-3')}>
      <View className="bg-popover border-border flex-row items-center gap-3 rounded-xl border py-2.5 pl-3 pr-1.5 shadow-lg shadow-black/15">
        <ScreenLink
          href="/you"
          push
          accessibilityLabel={`Commendation earned: ${first.title}. ${first.description} Open your performance review.`}
          className={cn('min-h-11 flex-1 flex-row items-center gap-3 rounded-md', FOCUS_RING)}>
          <View className="bg-accent size-9 items-center justify-center rounded-lg">
            <Icon as={Medal} className="text-accent-foreground size-5" />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-muted-foreground text-xs">Commendation earned{more > 0 ? `, and ${more} more` : ''}</Text>
            <Text className="font-sans-semibold text-sm" numberOfLines={1}>
              {first.title}
            </Text>
          </View>
        </ScreenLink>
        <Button variant="ghost" size="icon" onPress={() => setState('gone')} accessibilityLabel="Dismiss">
          <Icon as={X} className="text-muted-foreground size-4" />
        </Button>
      </View>
    </Animated.View>
  );
}
