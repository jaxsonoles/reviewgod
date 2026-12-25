import { Spoken } from '@/components/common/spoken';
import { TONE_BG, TONE_TEXT, VERDICT } from '@/components/game/verdict-meta';
import { useCountUp } from '@/components/hooks/use-count-up';
import { FOCUS_TARGET, type useMoveFocus } from '@/components/hooks/use-move-focus';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { Verdict } from '@/lib/game/scoring';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { View } from 'react-native';
import Animated, {
  FadeInDown,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

/** How the title comes in, in ms. `titleRef` has to wait for it. */
const TITLE_IN = { delay: 120, duration: 280 };
export const TITLE_ENTRANCE_MS = TITLE_IN.delay + TITLE_IN.duration;

interface VerdictHeroProps {
  verdict: Verdict;
  points: number;
  /** false for repeat attempts, which earn nothing */
  counted: boolean;
  /** what to say instead of points when the attempt does not count */
  uncountedLabel: string;
  /** just decided: play the moment */
  fresh: boolean;
  titleRef: ReturnType<typeof useMoveFocus>;
}

/** The icon lands: a springy pop when it went well, a short shake when it did not. */
function useLanding(tone: 'good' | 'warn' | 'bad', play: boolean) {
  const scale = useSharedValue(play ? 0.4 : 1);
  const shift = useSharedValue(0);
  React.useEffect(() => {
    if (!play) return;
    scale.value = withSpring(1, { damping: tone === 'good' ? 7 : 12, stiffness: 220 });
    if (tone !== 'good') {
      shift.value = withSequence(
        withTiming(0, { duration: 180 }),
        withTiming(-7, { duration: 50 }),
        withTiming(7, { duration: 70 }),
        withTiming(-4, { duration: 60 }),
        withTiming(0, { duration: 50 })
      );
    }
  }, [play, tone, scale, shift]);
  return useAnimatedStyle(() => ({ transform: [{ translateX: shift.value }, { scale: scale.value }] }));
}

/** The verdict moment: big, quick, one line of why, and the points counting up. */
export function VerdictHero({ verdict, points, counted, uncountedLabel, fresh, titleRef }: VerdictHeroProps) {
  const meta = VERDICT[verdict];
  const reduced = useReducedMotion();
  const landing = useLanding(meta.tone, fresh && !reduced);
  const shown = useCountUp(points, { play: fresh, duration: 650, delay: 250 });
  // The number still counts up when a screen reader gets to it.
  const counting = counted && points > 0;
  const label = !counted ? uncountedLabel : points === 0 ? 'No points this time' : `+${shown} points`;

  return (
    <View className="gap-4">
      <Animated.View style={landing} className={cn('size-14 items-center justify-center rounded-2xl', TONE_BG[meta.tone])}>
        <Icon as={meta.icon} className={cn('size-7', TONE_TEXT[meta.tone])} />
      </Animated.View>
      <Animated.View entering={FadeInDown.delay(TITLE_IN.delay).duration(TITLE_IN.duration).reduceMotion(ReduceMotion.System)} className="gap-2">
        <Text
          ref={titleRef}
          {...FOCUS_TARGET}
          role="heading"
          aria-level={1}
          className="web:outline-none font-sans-semibold text-[28px] leading-9 tracking-tight">
          {meta.title}
        </Text>
        <Text className="text-muted-foreground text-base leading-6">{meta.line}</Text>
        {counting ? <Spoken>{`${points} points`}</Spoken> : null}
        <Text className={cn('font-mono-semibold pt-1 text-sm', TONE_TEXT[meta.tone])} aria-hidden={counting}>
          {label}
        </Text>
      </Animated.View>
    </View>
  );
}
