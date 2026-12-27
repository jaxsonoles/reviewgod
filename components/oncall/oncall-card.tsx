import { plural } from '@/components/game/dates';
import { usePairedButton } from '@/components/hooks/use-large-text';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { onCallState } from '@/lib/game/oncall';
import { useGame } from '@/lib/game/store';
import { cn } from '@/lib/utils';
import { router } from 'expo-router';
import { ArrowRight, Radio } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';
import { ErrorBudget } from './error-budget';
import { continueRun, startRun, useReadyToOpen } from './start-run';

/** One line with a button, for pages where on call is a side door (Practice). */
export function OnCallRow() {
  useReadyToOpen();
  const reviews = useGame((s) => s.reviews);
  const run = useGame((s) => s.onCall.run);
  const state = React.useMemo(() => (run ? onCallState(run, reviews) : null), [run, reviews]);
  const live = state !== null && !state.over && state.handled > 0;
  return (
    <View className="border-border flex-row flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3">
      <Icon as={Radio} className="text-muted-foreground size-[18px]" />
      <Text className="min-w-48 flex-1 text-sm leading-5">
        <Text className="font-sans-semibold text-sm">On call. </Text>
        <Text className="text-muted-foreground text-sm">
          {live ? `Your run is waiting, ${state.budgetLeft} of the budget left.` : 'Endless reviews until three go wrong.'}
        </Text>
      </Text>
      <Button variant="outline" size="sm" onPress={() => (live ? continueRun() : startRun())}>
        <Text>{live ? 'Continue the run' : 'Take the pager'}</Text>
      </Button>
    </View>
  );
}

/** The way into on call. Quiet while today's shift is open, inviting once it is done. */
export function OnCallCard({ inviting }: { inviting: boolean }) {
  useReadyToOpen();
  const reviews = useGame((s) => s.reviews);
  const run = useGame((s) => s.onCall.run);
  const best = useGame((s) => s.onCall.best);
  const paired = usePairedButton();
  const state = React.useMemo(() => (run ? onCallState(run, reviews) : null), [run, reviews]);
  const live = state !== null && !state.over && state.handled > 0;

  const line = live
    ? `Run in progress: ${plural(state.handled, 'page')} handled, ${state.good} went well.`
    : inviting
      ? 'Shift done. Keep going: pull requests keep coming until three reviews go wrong.'
      : 'Pull requests keep coming until three reviews go wrong. No timer.';

  return (
    <View className={cn('gap-3 rounded-lg border px-4 py-4', inviting ? 'border-primary/40 bg-accent/40' : 'border-border')}>
      <View className="flex-row items-start gap-3">
        <View className={cn('size-9 items-center justify-center rounded-lg', inviting ? 'bg-primary' : 'bg-muted')}>
          <Icon as={Radio} className={cn('size-[18px]', inviting ? 'text-primary-foreground' : 'text-foreground')} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <Text role="heading" aria-level={2} className="font-sans-semibold text-[15px]">
              On call
            </Text>
            {live ? <ErrorBudget left={state.budgetLeft} /> : null}
          </View>
          <Text className="text-muted-foreground text-sm leading-5">{line}</Text>
          {best && best.good > 0 ? (
            <Text className="text-muted-foreground pt-1 font-mono text-xs">
              Best run: {best.good} handled well, {best.points.toLocaleString('en-US')} pts
            </Text>
          ) : null}
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Button
          variant={inviting || live ? 'default' : 'outline'}
          className={cn('flex-1', paired)}
          onPress={() => (live ? continueRun() : startRun())}>
          <Text>{live ? 'Continue the run' : 'Take the pager'}</Text>
          <Icon as={ArrowRight} className={cn('size-4', inviting || live ? 'text-primary-foreground' : '')} />
        </Button>
        <Button variant="ghost" onPress={() => router.push('/oncall')}>
          <Text>{state && state.over && state.handled > 0 ? 'Last run' : 'How it works'}</Text>
        </Button>
      </View>
    </View>
  );
}
