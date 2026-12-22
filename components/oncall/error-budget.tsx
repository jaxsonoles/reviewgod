import { Text } from '@/components/ui/text';
import { ERROR_BUDGET } from '@/lib/game/oncall';
import { cn } from '@/lib/utils';
import { View } from 'react-native';
import Animated, { ReduceMotion, ZoomIn } from 'react-native-reanimated';

/** Three slots, like the uptime strip: green while you have them, red once burned. Always labelled in words too. */
export function ErrorBudget({ left, size = 'sm' }: { left: number; size?: 'sm' | 'lg' }) {
  const label = `Error budget: ${left} of ${ERROR_BUDGET} left`;
  return (
    <View className="flex-row items-center gap-2" accessible accessibilityLabel={label} role="img">
      <View className="flex-row gap-1" aria-hidden>
        {Array.from({ length: ERROR_BUDGET }, (_, i) => {
          const burned = i >= left;
          return (
            <Animated.View
              key={`${i}-${burned}`}
              entering={burned ? ZoomIn.springify().damping(9).reduceMotion(ReduceMotion.System) : undefined}
              className={cn(
                'rounded-sm',
                size === 'lg' ? 'h-6 w-3' : 'h-4 w-2',
                burned ? 'bg-bad-fill' : 'bg-good-fill'
              )}
            />
          );
        })}
      </View>
      <Text className={cn('text-muted-foreground font-mono', size === 'lg' ? 'text-sm' : 'text-xs')} aria-hidden>
        {left} left
      </Text>
    </View>
  );
}
