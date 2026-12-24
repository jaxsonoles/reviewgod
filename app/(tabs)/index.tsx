import { ScreenErrorBoundary } from '@/components/common/error-view';
import { ListSkeleton } from '@/components/common/list-skeleton';
import { formatDay } from '@/components/game/dates';
import { reviewHref, useShift } from '@/components/game/progress';
import { useIsClient } from '@/components/hooks/use-is-client';
import { useLayout } from '@/components/hooks/use-layout';
import { OnCallCard } from '@/components/oncall/oncall-card';
import { PrRow } from '@/components/queue/pr-row';
import { RankLine } from '@/components/queue/rank-line';
import { ShiftActions } from '@/components/queue/shift-actions';
import { Standing } from '@/components/queue/standing';
import { Page, SectionTitle } from '@/components/shell/page';
import { useShiftCelebration } from '@/components/status/celebrate';
import { UptimeStrip } from '@/components/status/uptime-strip';
import { TeamPanel } from '@/components/team/team-panel';
import { Progress } from '@/components/ui/progress';
import { Text } from '@/components/ui/text';
import { shiftNumber } from '@/lib/game/daily';
import { CASES } from '@/lib/game/cases';
import { stats } from '@/lib/game/stats';
import { useGame } from '@/lib/game/store';
import { router } from 'expo-router';
import * as React from 'react';
import { View } from 'react-native';

export { ScreenErrorBoundary as ErrorBoundary };

export default function QueueScreen() {
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const packs = useGame((s) => s.packs);
  const { roomy } = useLayout();
  const shift = useShift();
  const today = shift.day;
  const st = React.useMemo(() => stats(reviews, today, CASES, { packs }), [reviews, today, packs]);
  const finishedAt = shift.complete ? Math.max(...shift.entries.map((e) => e.review?.at ?? 0)) : null;
  const celebrate = useShiftCelebration(today, hydrated && shift.complete, finishedAt);

  const strip = (
    <View className="border-border rounded-lg border px-4 pb-4 pt-3.5">
      {hydrated ? <UptimeStrip reviews={reviews} packs={packs} today={today} uptime={st.uptime} celebrate={celebrate} /> : <View className="h-40" />}
    </View>
  );

  const todays = (
    <View>
      <SectionTitle
        aside={
          hydrated && shift.total > 0 ? (
            <Text className="text-muted-foreground font-mono text-xs">
              {shift.done} of {shift.total} reviewed
            </Text>
          ) : undefined
        }>
        Today’s shift
      </SectionTitle>
      {hydrated && shift.total > 0 ? (
        <Progress
          value={(shift.done / shift.total) * 100}
          className="bg-idle mb-4 h-1.5"
          indicatorClassName="bg-primary"
          aria-label={`${shift.done} of ${shift.total} reviewed`}
        />
      ) : null}
      {!hydrated ? (
        <ListSkeleton rows={5} />
      ) : (
        <View className="gap-4">
          <ShiftActions shift={shift} />
          {shift.total > 0 ? (
            <View className="border-border overflow-hidden rounded-lg border border-b-0">
              {shift.entries.map((e, i) => (
                <PrRow
                  key={e.case.id}
                  index={i + 1}
                  item={e.case}
                  review={e.review}
                  tag={i === shift.next ? 'Up next' : undefined}
                  onPress={() => router.push(reviewHref(e.case.id, 'shift', { pos: i + 1 }))}
                />
              ))}
            </View>
          ) : null}
        </View>
      )}
    </View>
  );

  const onCall = hydrated ? <OnCallCard inviting={shift.complete} /> : null;
  const standing = hydrated ? (
    <View className="gap-4">
      <SectionTitle>Standing</SectionTitle>
      <RankLine points={st.totalPoints} />
      <Standing stats={st} />
    </View>
  ) : null;

  // The static page was built on another day, so the date waits for the client.
  const client = useIsClient();
  const subtitle = client ? `Shift ${shiftNumber(today)}  ·  ${formatDay(today, { weekday: true })}` : ' ';

  if (roomy) {
    return (
      <Page title="Queue" subtitle={subtitle} width="wide">
        <View className="flex-row items-start gap-8">
          <View className="min-w-0 flex-1 gap-8">
            {strip}
            {todays}
          </View>
          <View className="w-[340px] gap-8">
            {onCall}
            {standing}
            {hydrated ? (
              <View>
                <SectionTitle>Your team</SectionTitle>
                <TeamPanel />
              </View>
            ) : null}
          </View>
        </View>
      </Page>
    );
  }

  return (
    <Page title="Queue" subtitle={subtitle}>
      <View className="gap-8">
        {strip}
        {shift.complete ? onCall : null}
        {todays}
        {shift.complete ? null : onCall}
        {standing}
      </View>
    </Page>
  );
}
