import { Progress } from '@/components/ui/progress';
import { Text } from '@/components/ui/text';
import { CATEGORY_LABELS } from '@/lib/game/cases';
import type { Stats } from '@/lib/game/stats';
import { View } from 'react-native';

/** Caught versus seen, per kind of bug. Only reviewed cases appear, so nothing is spoiled. */
export function CategoryAccuracy({ rows }: { rows: Stats['byCategory'] }) {
  if (rows.length === 0) {
    return (
      <Text className="text-muted-foreground text-sm leading-5">
        Review a few bugs and this fills in with where you are sharp and where things slip past.
      </Text>
    );
  }
  return (
    <View className="border-border rounded-lg border px-4 py-1">
      {rows.map((r, i) => {
        const ratio = r.seen ? r.caught / r.seen : 0;
        return (
          <View key={r.category} className={i > 0 ? 'border-border gap-2 border-t py-3' : 'gap-2 py-3'}>
            <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
              <Text className="font-sans-medium text-sm">{CATEGORY_LABELS[r.category]}</Text>
              <Text className="text-muted-foreground font-mono text-xs">
                {r.caught} of {r.seen} caught
              </Text>
            </View>
            <Progress
              value={ratio * 100}
              className="bg-idle h-1.5"
              indicatorClassName={ratio >= 0.5 ? 'bg-good-fill' : 'bg-warn-fill'}
              aria-label={`${CATEGORY_LABELS[r.category]}: ${r.caught} of ${r.seen} caught`}
            />
          </View>
        );
      })}
    </View>
  );
}
