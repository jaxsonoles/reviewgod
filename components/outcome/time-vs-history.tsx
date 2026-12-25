import { Spoken } from '@/components/common/spoken';
import { formatDuration, plural } from '@/components/game/dates';
import { useCountUp } from '@/components/hooks/use-count-up';
import { Text } from '@/components/ui/text';
import type { Review } from '@/lib/game/stats';
import type { GameCase } from '@/lib/game/types';
import { View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';

/** Days from merge to fix, when this review earns the line "You spotted in 1m 42s what went unfixed for N days". */
export function historyDays(item: GameCase, review: Review): number | null {
  const out = item.outcome;
  if (review.verdict !== 'caught' || out.type === 'held') return null;
  if (review.seconds === null || review.seconds >= 3600 || out.daysLive < 1) return null;
  return out.daysLive;
}

/** The best thing the game can say: your minutes against their months. */
export function TimeVsHistory({ seconds, days, play }: { seconds: number; days: number; play: boolean }) {
  const shown = useCountUp(days, { play, duration: 900, delay: 450 });
  const time = formatDuration(seconds);
  return (
    <Animated.View
      entering={FadeIn.delay(250).duration(300).reduceMotion(ReduceMotion.System)}
      className="border-good/30 bg-good-subtle rounded-xl border px-4 py-3.5">
      {/* One sentence, with the number it counts up to. */}
      <Spoken>{`You spotted in ${time} what went unfixed for ${plural(days, 'day')}.`}</Spoken>
      <View className="gap-1" aria-hidden>
        <Text className="text-foreground text-lg leading-7">
          You spotted in <Text className="font-mono-semibold text-good text-lg">{time}</Text>
        </Text>
        <View className="flex-row flex-wrap items-baseline">
          <Text className="text-foreground text-lg leading-7">what went unfixed for </Text>
          <Text className="font-mono-semibold text-good text-[28px] leading-9">{shown}</Text>
          <Text className="text-foreground text-lg leading-7"> {days === 1 ? 'day' : 'days'}.</Text>
        </View>
      </View>
    </Animated.View>
  );
}
