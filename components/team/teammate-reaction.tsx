import { Text } from '@/components/ui/text';
import type { Verdict } from '@/lib/game/scoring';
import { View } from 'react-native';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';
import { reactionFor } from './team';
import { TeammateAvatar } from './teammate-avatar';

/** One line from a (made-up) teammate after the verdict. */
export function TeammateReaction({ verdict, seed, delay = 0 }: { verdict: Verdict; seed: string; delay?: number }) {
  const { who, text } = reactionFor(verdict, seed);
  return (
    <Animated.View
      entering={FadeInDown.delay(delay).duration(260).reduceMotion(ReduceMotion.System)}
      className="flex-row gap-2.5">
      <TeammateAvatar who={who} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row flex-wrap items-baseline gap-x-2">
          <Text className="font-sans-semibold text-[13px]">{who.name}</Text>
          <Text className="text-muted-foreground text-xs">{who.role}</Text>
        </View>
        <View className="bg-muted self-start rounded-2xl rounded-tl-sm px-3.5 py-2.5">
          <Text className="text-[14px] leading-[21px]">{text}</Text>
        </View>
      </View>
    </Animated.View>
  );
}
