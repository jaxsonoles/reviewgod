import { TONE_FILL, VERDICT } from '@/components/game/verdict-meta';
import { LogoMark } from '@/components/shell/logo-mark';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { Review } from '@/lib/game/stats';
import { cn } from '@/lib/utils';
import { View } from 'react-native';
import Animated, { ReduceMotion, ZoomIn } from 'react-native-reanimated';

/** The spoiler-free summary people share: one square per pull request, no titles, no answers. */
export function ShareCard({
  shiftNo,
  date,
  reviews,
  uptime,
}: {
  shiftNo: number;
  date: string;
  reviews: Review[];
  uptime: string;
}) {
  const good = reviews.filter((r) => VERDICT[r.verdict].tone === 'good').length;
  return (
    <View className="bg-card border-border gap-5 rounded-xl border p-5">
      <View className="flex-row items-center gap-2.5">
        <LogoMark size={24} />
        <View className="flex-1">
          <Text className="font-sans-semibold text-sm">Got Through #{shiftNo}</Text>
          <Text className="text-muted-foreground text-xs">{date}</Text>
        </View>
      </View>
      <View
        role="img"
        className="flex-row gap-2"
        accessibilityLabel={reviews.map((r, i) => `Pull request ${i + 1}: ${VERDICT[r.verdict].label}`).join(', ')}>
        {reviews.map((r, i) => {
          const meta = VERDICT[r.verdict];
          return (
            <Animated.View
              key={i}
              entering={ZoomIn.delay(200 + i * 160).springify().damping(11).reduceMotion(ReduceMotion.System)}
              className={cn('aspect-square max-w-14 flex-1 items-center justify-center rounded-lg', TONE_FILL[meta.tone])}>
              <Icon as={meta.icon} className={cn('size-5', meta.tone === 'warn' ? 'text-[#161a1f]' : 'text-white')} />
            </Animated.View>
          );
        })}
      </View>
      <View className="flex-row flex-wrap items-end justify-between gap-x-3">
        <Text className="font-mono-semibold text-3xl leading-9">
          {good}/{reviews.length}
        </Text>
        <Text className="text-muted-foreground font-mono text-sm">{uptime} uptime</Text>
      </View>
    </View>
  );
}
