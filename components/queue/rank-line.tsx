import { Progress } from '@/components/ui/progress';
import { Text } from '@/components/ui/text';
import { rankFor } from '@/lib/game/stats';
import { View } from 'react-native';

/** Current rank with progress to the next one. */
export function RankLine({ points }: { points: number }) {
  const { rank, next, progress } = rankFor(points);
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <Text className="font-sans-semibold shrink text-[15px]">
          {rank.title}
        </Text>
        <Text className="text-muted-foreground font-mono shrink text-xs">
          {next ? `${points.toLocaleString('en-US')} / ${next.min.toLocaleString('en-US')} pts` : `${points.toLocaleString('en-US')} pts`}
        </Text>
      </View>
      <Progress
        value={progress * 100}
        className="bg-idle h-1.5"
        indicatorClassName="bg-primary"
        aria-label={next ? `${Math.round(progress * 100)}% of the way to ${next.title}` : 'Top rank reached'}
      />
      <Text className="text-muted-foreground text-[13px] leading-5">
        {next ? `${(next.min - points).toLocaleString('en-US')} points to ${next.title}. ` : ''}
        {rank.blurb}
      </Text>
    </View>
  );
}
