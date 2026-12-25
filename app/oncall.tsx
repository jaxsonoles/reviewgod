import { EmptyState } from '@/components/common/empty-state';
import { ScreenErrorBoundary } from '@/components/common/error-view';
import { plural } from '@/components/game/dates';
import { firstReviewMap, reviewHref } from '@/components/game/progress';
import { useCountUp } from '@/components/hooks/use-count-up';
import { ErrorBudget } from '@/components/oncall/error-budget';
import { continueRun, startRun } from '@/components/oncall/start-run';
import { PrRow } from '@/components/queue/pr-row';
import { ShareButton } from '@/components/report/share-button';
import { SectionTitle } from '@/components/shell/page';
import { SubPage } from '@/components/shell/sub-page';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { CASES, getCase } from '@/lib/game/cases';
import { ERROR_BUDGET, onCallShareText, onCallState, type OnCallState } from '@/lib/game/oncall';
import { useGame } from '@/lib/game/store';
import { cn } from '@/lib/utils';
import { router } from 'expo-router';
import { ArrowRight, Hourglass, Inbox, Radio, Shuffle, Siren, Trophy } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown, ReduceMotion, ZoomIn } from 'react-native-reanimated';

const RULES = [
  { icon: Shuffle, text: 'Pull requests keep coming in a fresh order, ones you have not seen first.' },
  { icon: Siren, text: `You have an error budget of ${ERROR_BUDGET}. Every review that goes wrong uses one. When it hits zero, the run ends.` },
  { icon: Hourglass, text: 'No timer. Take the time a real review needs.' },
  { icon: Trophy, text: 'Score is how many you handled well. Clear every case for the win.' },
];

export { ScreenErrorBoundary as ErrorBoundary };

export default function OnCallScreen() {
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const run = useGame((s) => s.onCall.run);
  const best = useGame((s) => s.onCall.best);
  const finishOnCall = useGame((s) => s.finishOnCall);
  const state = React.useMemo(() => (run ? onCallState(run, reviews) : null), [run, reviews]);
  const [fresh] = React.useState(() => state?.over ?? false);

  // A run that ended counts toward the best as soon as its summary is shown.
  React.useEffect(() => {
    if (state?.over) finishOnCall();
  }, [state?.over, finishOnCall]);

  const runReviews = React.useMemo(
    () => (run ? reviews.filter((r) => r.mode === 'oncall' && r.run === run.id) : []),
    [run, reviews]
  );

  const firsts = React.useMemo(() => firstReviewMap(reviews), [reviews]);
  // A case removed by an update still counts for the run, but there is nothing left to show in a row.
  const removed = runReviews.filter((r) => !getCase(r.caseId));
  const removedPoints = removed.reduce((n, r) => n + (firsts.get(r.caseId) === r ? r.points : 0), 0);

  let body: React.ReactNode;
  if (!hydrated) {
    body = <Skeleton className="h-64 w-full" />;
  } else if (CASES.length === 0) {
    body = <EmptyState icon={Inbox} title="Nothing to page you about" body="There are no pull requests yet. Check back after the next content update." />;
  } else if (state && state.handled > 0 && state.over) {
    const isBest = !!best && state.good > 0 && best.good === state.good && best.points === state.points;
    body = <Summary state={state} isBest={isBest} play={fresh} />;
  } else if (state && state.handled > 0) {
    body = <InProgress state={state} />;
  } else {
    body = <Lobby />;
  }

  return (
    <SubPage title="On call" backLabel="Queue" backHref="/">
      {body}
      {hydrated && best && best.good > 0 ? (
        <Text className="text-muted-foreground font-mono text-xs">
          Best run: {best.good} handled well, {best.points.toLocaleString('en-US')} pts
        </Text>
      ) : null}
      {runReviews.length ? (
        <View>
          <SectionTitle>{state?.over ? 'This run' : 'So far'}</SectionTitle>
          <View className="border-border overflow-hidden rounded-lg border border-b-0">
            {runReviews.map((r) => {
              const c = getCase(r.caseId);
              // A page earns points only on the first ever attempt, so the rows add up to the points of the run.
              const counted = firsts.get(r.caseId) === r;
              return c ? (
                <PrRow
                  key={r.caseId}
                  item={c}
                  review={counted ? r : { ...r, points: 0 }}
                  extra={counted ? undefined : <Text className="text-muted-foreground text-xs">Seen before</Text>}
                  onPress={() => router.push(reviewHref(c.id, 'oncall', { run: r.run }))}
                />
              ) : null;
            })}
          </View>
          {removed.length ? (
            <Text className="text-muted-foreground pt-2 text-xs">
              {`${plural(removed.length, 'pull request')} from this run ${removed.length === 1 ? 'is' : 'are'} no longer in the game. ${removed.length === 1 ? 'It' : 'They'} earned ${removedPoints.toLocaleString('en-US')} pts.`}
            </Text>
          ) : null}
        </View>
      ) : null}
    </SubPage>
  );
}

function Lobby() {
  return (
    <View className="gap-6">
      <Text className="text-muted-foreground text-[15px] leading-6">
        You have the pager. Same reviews as the shift, no end until you run out of budget.
      </Text>
      <View className="border-border overflow-hidden rounded-lg border">
        {RULES.map((r, i) => (
          <View key={r.text} className={cn('flex-row items-start gap-3 px-4 py-3', i > 0 && 'border-border border-t')}>
            <Icon as={r.icon} className="text-muted-foreground mt-0.5 size-4" />
            <Text className="flex-1 text-sm leading-5">{r.text}</Text>
          </View>
        ))}
      </View>
      <Text className="text-muted-foreground text-[13px] leading-5">
        Cases you reviewed before can come up again. They earn no points the second time, but they still count for the run.
      </Text>
      <Button size="lg" onPress={startRun}>
        <Icon as={Radio} className="text-primary-foreground size-4" />
        <Text>Take the pager</Text>
      </Button>
    </View>
  );
}

function InProgress({ state }: { state: OnCallState }) {
  return (
    <View className="gap-6">
      <View className="border-border gap-4 rounded-lg border px-4 py-4">
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <Text className="font-sans-semibold text-[15px]">Run in progress</Text>
          <ErrorBudget left={state.budgetLeft} size="lg" />
        </View>
        <Text className="text-muted-foreground text-sm leading-5">
          {plural(state.handled, 'page')} handled, {state.good} went well, {state.points.toLocaleString('en-US')} points from first attempts.
        </Text>
      </View>
      <View className="gap-2 sm:flex-row">
        <Button size="lg" className="sm:flex-1" onPress={continueRun}>
          <Text>Continue the run</Text>
          <Icon as={ArrowRight} className="text-primary-foreground size-4" />
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="lg" variant="outline">
              <Text>Start over</Text>
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Start a new run?</AlertDialogTitle>
              <AlertDialogDescription>
                This run ends here with {state.good} handled well. It still counts toward your best run.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                <Text>Keep this run</Text>
              </AlertDialogCancel>
              <AlertDialogAction onPress={startRun}>
                <Text>Start a new run</Text>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </View>
    </View>
  );
}

function Summary({ state, isBest, play }: { state: OnCallState; isBest: boolean; play: boolean }) {
  const good = useCountUp(state.good, { play, duration: 800, delay: 300 });
  const points = useCountUp(state.points, { play, duration: 900, delay: 450 });
  const won = state.cleared;
  return (
    <View className="gap-6">
      <View className="items-start gap-4">
        <Animated.View
          entering={ZoomIn.springify().damping(9).reduceMotion(ReduceMotion.System)}
          className={cn('size-14 items-center justify-center rounded-2xl', won ? 'bg-good-subtle' : 'bg-bad-subtle')}>
          <Icon as={won ? Trophy : Siren} className={cn('size-7', won ? 'text-good' : 'text-bad')} />
        </Animated.View>
        <Animated.View entering={FadeInDown.delay(120).duration(280).reduceMotion(ReduceMotion.System)} className="gap-1.5">
          <Text role="heading" aria-level={2} className="font-sans-semibold text-[26px] leading-8 tracking-tight">
            {won ? 'Queue cleared' : 'Out of error budget'}
          </Text>
          <Text className="text-muted-foreground text-[15px] leading-6">
            {won
              ? `You handled every on-call pull request with ${plural(state.budgetLeft, 'error')} to spare. The pager is quiet.`
              : `Three reviews went wrong, so the pager goes to the next person. You handled ${plural(state.handled, 'page')} first.`}
          </Text>
        </Animated.View>
      </View>
      <View className="border-border flex-row overflow-hidden rounded-lg border">
        <Figure label="Handled well" value={String(good)} note={`of ${state.handled}`} />
        <View className="bg-border w-px" />
        <Figure label="Points" value={points.toLocaleString('en-US')} note={isBest ? undefined : 'this run'} badge={isBest ? 'Best run' : undefined} />
      </View>
      <Text className="text-muted-foreground -mt-3 text-[13px] leading-5">
        Points only come from pull requests you had never reviewed before. Repeats still count toward handled well.
      </Text>
      <View className="gap-2">
        <Button size="lg" onPress={startRun}>
          <Icon as={Radio} className="text-primary-foreground size-4" />
          <Text>Take the pager again</Text>
        </Button>
        <ShareButton text={onCallShareText(state)} variant="outline" />
      </View>
    </View>
  );
}

function Figure({ label, value, note, badge }: { label: string; value: string; note?: string; badge?: string }) {
  return (
    <View className="min-w-0 flex-1 gap-0.5 px-4 py-3.5">
      <Text className="text-muted-foreground text-xs">{label}</Text>
      <Text className="font-mono-semibold text-3xl leading-10">{value}</Text>
      {badge ? (
        <Badge variant="good" className="self-start">
          <Text>{badge}</Text>
        </Badge>
      ) : note ? (
        <Text className="text-muted-foreground text-xs">{note}</Text>
      ) : null}
    </View>
  );
}
