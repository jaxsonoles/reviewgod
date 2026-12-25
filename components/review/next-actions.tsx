import { nextUnreviewed, pendingShiftIds } from '@/components/game/practice';
import { reviewHref, useShift, type ReviewMode } from '@/components/game/progress';
import { usePairedButton } from '@/components/hooks/use-large-text';
import { rememberRun } from '@/components/oncall/run-page';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { CASES } from '@/lib/game/cases';
import { onCallState } from '@/lib/game/oncall';
import { useGame } from '@/lib/game/store';
import type { GameCase } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import { router } from 'expo-router';
import { ArrowRight, RotateCcw } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';

interface NextActionsProps {
  item: GameCase;
  mode: ReviewMode;
  run: string | null;
  /** the day the review was filed under */
  day: string;
  resumed: boolean;
}

function NextButton({ label, onPress }: { label: string; onPress: () => void }) {
  const paired = usePairedButton();
  return (
    <Button className={cn('flex-[2]', paired)} onPress={onPress}>
      <Text>{label}</Text>
      <Icon as={ArrowRight} className="text-primary-foreground size-4" />
    </Button>
  );
}

function OnCallNext({ run, defer }: { run: string | null; defer: ReadonlySet<string> }) {
  const reviews = useGame((s) => s.reviews);
  const current = useGame((s) => s.onCall.run);
  const finishOnCall = useGame((s) => s.finishOnCall);
  const paired = usePairedButton();
  const state = current && current.id === run ? onCallState(current, reviews, CASES, defer) : null;
  const over = !state || state.over;
  const nextId = state && !over ? state.nextId : null;

  // Record the best run as soon as it ends, even if the player closes the app here.
  React.useEffect(() => {
    if (state?.over) finishOnCall();
  }, [state?.over, finishOnCall]);

  return (
    <View className="flex-row flex-wrap gap-2">
      <Button variant="outline" className={cn('flex-1', paired)} onPress={() => router.dismissTo('/oncall')}>
        <Text>{over ? 'On call' : 'Take a break'}</Text>
      </Button>
      {nextId && current ? (
        <NextButton
          label="Next page"
          onPress={() => {
            rememberRun(nextId, current.id);
            router.replace(reviewHref(nextId, 'oncall'));
          }}
        />
      ) : (
        <NextButton label={state?.cleared ? 'See the win' : 'See how the run went'} onPress={() => router.dismissTo('/oncall')} />
      )}
    </View>
  );
}

/** Where to go after reading the outcome. */
export function NextActions({ item, mode, run, day, resumed }: NextActionsProps) {
  const reviews = useGame((s) => s.reviews);
  const shift = useShift();
  const paired = usePairedButton();

  if (mode === 'oncall') return <OnCallNext run={run} defer={pendingShiftIds(shift)} />;

  if (mode === 'shift') {
    // If the date rolled over mid-shift, that shift is over: its report, not today's queue, comes next.
    const next = day === shift.day ? shift.next : -1;
    return (
      <View className="flex-row flex-wrap gap-2">
        <Button variant="outline" className={cn('flex-1', paired)} onPress={() => router.dismissTo('/')}>
          <Text>Queue</Text>
        </Button>
        {next >= 0 ? (
          <NextButton
            label="Next pull request"
            onPress={() => router.replace(reviewHref(shift.entries[next].case.id, 'shift', { pos: next + 1 }))}
          />
        ) : (
          <NextButton label="Read shift report" onPress={() => router.replace({ pathname: '/report', params: { day } })} />
        )}
      </View>
    );
  }

  const next = nextUnreviewed(reviews, shift, item.id);
  return (
    <View className="flex-row flex-wrap gap-2">
      {resumed ? (
        <Button variant="outline" className={cn('flex-1', paired)} onPress={() => router.replace(reviewHref(item.id, 'practice', { retry: true }))}>
          <Icon as={RotateCcw} className="size-4" />
          <Text>Retry</Text>
        </Button>
      ) : (
        <Button variant="outline" className={cn('flex-1', paired)} onPress={() => router.dismissTo('/practice')}>
          <Text>Practice</Text>
        </Button>
      )}
      {next ? (
        <NextButton label="Next unreviewed" onPress={() => router.replace(reviewHref(next.id, 'practice'))} />
      ) : (
        <Button className={cn('flex-[2]', paired)} onPress={() => router.dismissTo('/postmortems')}>
          <Text>Open post-mortems</Text>
        </Button>
      )}
    </View>
  );
}
