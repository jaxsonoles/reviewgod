import { EmptyState } from '@/components/common/empty-state';
import { ScreenErrorBoundary } from '@/components/common/error-view';
import { ListSkeleton } from '@/components/common/list-skeleton';
import { formatDay } from '@/components/game/dates';
import { firstReviewMap, reviewHref } from '@/components/game/progress';
import { PrRow } from '@/components/queue/pr-row';
import { Page, SectionTitle } from '@/components/shell/page';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { CASES, CATEGORY_LABELS } from '@/lib/game/cases';
import type { Verdict } from '@/lib/game/scoring';
import type { Review } from '@/lib/game/stats';
import { useGame } from '@/lib/game/store';
import type { GameCase } from '@/lib/game/types';
import { router } from 'expo-router';
import { History } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';

const GROUPS: { title: string; note: string; verdicts: Verdict[] }[] = [
  { title: 'Got through', note: 'Bugs you approved. Start here.', verdicts: ['got-through'] },
  { title: 'Missed the mark', note: 'False alarms and comments on the wrong line.', verdicts: ['false-alarm', 'wrong-line'] },
  { title: 'Handled', note: 'Caught, close, or approved clean.', verdicts: ['caught', 'close', 'clean-approve'] },
];

export { ScreenErrorBoundary as ErrorBoundary };

export default function PostmortemsScreen() {
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const seen = React.useMemo(() => firstReviewMap(reviews), [reviews]);

  const groups = React.useMemo(() => {
    // Most recent first, by the order reviews were made.
    const order = new Map([...seen.values()].map((r, i) => [r, i]));
    const rows = CASES.flatMap((c): { c: GameCase; r: Review }[] => {
      const r = seen.get(c.id);
      return r ? [{ c, r }] : [];
    }).sort((a, b) => (order.get(b.r) ?? 0) - (order.get(a.r) ?? 0));
    return GROUPS.map((g) => ({ ...g, rows: rows.filter((x) => g.verdicts.includes(x.r.verdict)) })).filter((g) => g.rows.length);
  }, [seen]);

  return (
    <Page title="Post-mortems" subtitle="Everything you have reviewed, with what really happened. Open one to read it again or retry.">
      {!hydrated ? (
        <ListSkeleton rows={4} />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={History}
          title="No post-mortems yet"
          body="Once you review a pull request, the real story behind it lands here."
          action={
            <Button onPress={() => router.navigate('/')}>
              <Text>Go to the queue</Text>
            </Button>
          }
        />
      ) : (
        <View className="gap-8">
          {groups.map((g) => (
            <View key={g.title}>
              <SectionTitle aside={<Text className="text-muted-foreground font-mono text-xs">{g.rows.length}</Text>}>
                {g.title}
              </SectionTitle>
              <Text className="text-muted-foreground -mt-2 mb-3 text-[13px]">{g.note}</Text>
              <View className="border-border overflow-hidden rounded-lg border border-b-0">
                {g.rows.map(({ c, r }) => (
                  <PrRow
                    key={c.id}
                    item={c}
                    review={r}
                    extra={
                      <Text className="text-muted-foreground text-xs">
                        {c.category ? `${CATEGORY_LABELS[c.category]} · ` : ''}
                        {formatDay(r.day)}
                      </Text>
                    }
                    onPress={() => router.push(reviewHref(c.id, 'practice'))}
                  />
                ))}
              </View>
            </View>
          ))}
        </View>
      )}
    </Page>
  );
}
