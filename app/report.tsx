import { EmptyState } from '@/components/common/empty-state';
import { ScreenErrorBoundary } from '@/components/common/error-view';
import { formatDay, plural } from '@/components/game/dates';
import { reviewHref, useShift } from '@/components/game/progress';
import { useCountUp } from '@/components/hooks/use-count-up';
import { useIsClient } from '@/components/hooks/use-is-client';
import { usePairedButton } from '@/components/hooks/use-large-text';
import { useLayout } from '@/components/hooks/use-layout';
import { FOCUS_TARGET } from '@/components/hooks/use-move-focus';
import { useTitleFocus } from '@/components/hooks/use-title-focus';
import { useToday } from '@/components/hooks/use-today';
import { Spoken } from '@/components/common/spoken';
import { TitleText } from '@/components/common/title-text';
import { PrRow } from '@/components/queue/pr-row';
import { ShareButton } from '@/components/report/share-button';
import { ShareCard } from '@/components/report/share-card';
import { Main } from '@/components/shell/main';
import { SectionTitle } from '@/components/shell/page';
import { TopBar } from '@/components/review/top-bar';
import { Button } from '@/components/ui/button';
import { FOCUS_RING, FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { CASES, getCase } from '@/lib/game/cases';
import { linkedDay, shiftNumber } from '@/lib/game/daily';
import { isGood } from '@/lib/game/scoring';
import { formatUptime, shareText, shiftDays, stats, streakAfter, uptimeOf } from '@/lib/game/stats';
import { useGame } from '@/lib/game/store';
import { cn } from '@/lib/utils';
import { router, useLocalSearchParams } from 'expo-router';
import { ClipboardList } from 'lucide-react-native';
import * as React from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export { ScreenErrorBoundary as ErrorBoundary };

export default function ReportScreen() {
  const params = useLocalSearchParams<{ day?: string }>();
  const client = useIsClient();
  const today = useToday();
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const packs = useGame((s) => s.packs);
  const insets = useSafeAreaInsets();
  const { wide } = useLayout();
  const paired = usePairedButton();
  const titleRef = useTitleFocus();

  const days = React.useMemo(() => shiftDays(reviews, packs), [reviews, packs]);
  const day = linkedDay(params.day, today, days);
  const played = days.get(day);
  const list = played?.reviews ?? [];
  const st = React.useMemo(() => stats(reviews, today, CASES, { packs }), [reviews, today, packs]);
  const shift = useShift();
  const isToday = day === today;
  const unfinished = isToday && !shift.complete && shift.next >= 0;
  // Today's streak can still grow. That of another day stays as that day left it.
  const streak = isToday ? st.streak : streakAfter(days, day);
  const uptime = uptimeOf(list);
  const points = list.reduce((n, r) => n + r.points, 0);
  const shownPoints = useCountUp(points, { duration: 900, delay: 300 });
  const gotThrough = list.filter((r) => r.verdict === 'got-through');
  // A case removed by an update still counts, as in the shared text, but there is nothing left to show.
  const removed = list.filter((r) => !getCase(r.caseId)).length;

  let body: React.ReactNode;
  if (!hydrated) {
    body = (
      <View className="gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-48 w-full" />
      </View>
    );
  } else if (list.length === 0) {
    body = (
      <EmptyState
        icon={ClipboardList}
        title="No report for this day"
        body={isToday ? 'Review today’s pull requests and the report writes itself.' : 'You did not review anything in that shift.'}
        action={
          <Button onPress={() => router.dismissTo('/')}>
            <Text>Go to the queue</Text>
          </Button>
        }
      />
    );
  } else {
    body = (
      <View className="gap-10">
        <View className={cn('gap-6', wide && 'flex-row items-start')}>
          <View className={cn('gap-4', wide && 'flex-1 pt-2')}>
            <Text className="text-muted-foreground text-sm">
              {unfinished ? `${shift.done} of ${shift.total} reviewed so far` : played?.finished ? 'Shift complete' : 'Shift not finished'}
            </Text>
            {/* The number still counts up when a screen reader gets to it. */}
            <Spoken>{`${points} points this shift`}</Spoken>
            <Text className="font-mono-semibold text-5xl leading-14 tracking-tight" aria-hidden>
              {shownPoints.toLocaleString('en-US')}
            </Text>
            <Text className="text-muted-foreground -mt-3 text-sm" aria-hidden>
              points this shift
            </Text>
            <View className="flex-row flex-wrap gap-x-6 gap-y-2 pt-2">
              <Fact label="Went well" value={`${list.filter((r) => isGood(r.verdict)).length} of ${list.length}`} />
              <Fact label="Got through" value={String(gotThrough.length)} />
              <Fact label="Streak" value={plural(streak, 'day')} />
            </View>
          </View>
          <View className={cn('gap-3', wide ? 'w-[360px]' : 'w-full max-w-[440px]')}>
            <ShareCard shiftNo={shiftNumber(day)} date={formatDay(day, { weekday: true, year: true })} reviews={list} uptime={uptime === null ? 'No' : formatUptime(uptime)} />
            <ShareButton text={shareText(day, reviews, packs)} />
          </View>
        </View>

        <View>
          <SectionTitle>Pull requests</SectionTitle>
          <View className="border-border overflow-hidden rounded-lg border border-b-0">
            {list.map((r) => {
              const c = getCase(r.caseId);
              return c ? (
                <PrRow key={r.caseId} item={c} review={r} href={isToday ? reviewHref(c.id, 'shift') : reviewHref(c.id, 'practice', { day })} />
              ) : null;
            })}
          </View>
          {removed ? (
            <Text className="text-muted-foreground pt-2 text-xs">
              {`${plural(removed, 'pull request')} from this shift ${removed === 1 ? 'is' : 'are'} no longer in the game.`}
            </Text>
          ) : null}
        </View>

        {gotThrough.some((r) => getCase(r.caseId)) ? (
          <View>
            <SectionTitle>What got through</SectionTitle>
            <View className="gap-3">
              {gotThrough.map((r) => {
                const c = getCase(r.caseId);
                return c ? (
                  <View key={r.caseId} className="bg-bad-subtle gap-1 rounded-lg px-4 py-3">
                    <TitleText title={c.title} codeClassName="text-xs" className="font-sans-medium text-sm" numberOfLines={2} />
                    <Text className="text-[13px] leading-5">{c.lesson}</Text>
                  </View>
                ) : null;
              })}
            </View>
          </View>
        ) : null}

        <View className="flex-row flex-wrap gap-2">
          <Button variant="outline" className={cn('flex-1', paired)} onPress={() => router.dismissTo('/')}>
            <Text>Queue</Text>
          </Button>
          <Button
            className={cn('flex-1', paired)}
            onPress={() =>
              unfinished
                ? router.replace(reviewHref(shift.entries[shift.next].case.id, 'shift', { pos: shift.next + 1 }))
                : router.dismissTo('/practice')
            }>
            <Text>{unfinished ? 'Continue the shift' : 'Practice'}</Text>
          </Button>
        </View>
      </View>
    );
  }

  return (
    <View className="bg-background flex-1">
      <TopBar backLabel="Queue" backHref="/" title="" />
      <Main>
        <ScrollView className={FOCUS_RING_INSET} contentContainerStyle={{ paddingBottom: insets.bottom + 48 }}>
          <View className="w-full max-w-[880px] gap-8 self-center px-5 pt-8">
            <View className="gap-1">
              {/* The static page is built on another day: name the shift once the real date is known. */}
              <Text
                ref={titleRef}
                {...FOCUS_TARGET}
                role="heading"
                aria-level={1}
                className={cn('font-sans-semibold text-2xl tracking-tight', FOCUS_RING)}>
                {client ? `Shift ${shiftNumber(day)} report` : 'Shift report'}
              </Text>
              <Text className="text-muted-foreground text-sm">{client ? formatDay(day, { weekday: true, year: true }) : ' '}</Text>
            </View>
            {body}
          </View>
        </ScrollView>
      </Main>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View className="gap-0.5">
      <Text className="text-muted-foreground text-xs">{label}</Text>
      <Text className="font-mono-semibold text-base">{value}</Text>
    </View>
  );
}
