import { EmptyState } from '@/components/common/empty-state';
import { reviewHref, type Shift } from '@/components/game/progress';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { isGood } from '@/lib/game/scoring';
import { router } from 'expo-router';
import { ArrowRight, Inbox } from 'lucide-react-native';
import { View } from 'react-native';

/** The one obvious next step for today's shift. */
export function ShiftActions({ shift }: { shift: Shift }) {
  if (shift.total === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title="Nothing in the queue"
        body="There are no pull requests to review yet. Check back after the next content update."
      />
    );
  }

  if (shift.complete) {
    const good = shift.entries.filter((e) => e.review && isGood(e.review.verdict)).length;
    return (
      <View className="bg-muted gap-3 rounded-lg px-4 py-4 sm:flex-row sm:items-center">
        <View className="flex-1 gap-0.5">
          <Text className="font-sans-semibold text-[15px]">Shift done. {good} of {shift.total} went well.</Text>
          <Text className="text-muted-foreground text-sm leading-5">
            A new queue lands tomorrow. On call and practice are open in the meantime.
          </Text>
        </View>
        <Button variant="outline" onPress={() => router.push({ pathname: '/report', params: { day: shift.day } })}>
          <Text>Read shift report</Text>
        </Button>
      </View>
    );
  }

  const next = shift.next;
  const started = shift.done > 0;
  return (
    <View className="gap-3 sm:flex-row sm:items-center">
      <Text className="text-muted-foreground flex-1 text-sm leading-5">
        {started
          ? `${shift.total - shift.done} left. Pick up where you stopped.`
          : `${shift.total} real changes from open-source projects. Each one either broke something later or was fine.`}
      </Text>
      <Button
        size="lg"
        onPress={() => router.push(reviewHref(shift.entries[next].case.id, 'shift', { pos: next + 1 }))}>
        <Text>{started ? `Continue with ${next + 1} of ${shift.total}` : 'Start review'}</Text>
        <Icon as={ArrowRight} className="text-primary-foreground size-4" />
      </Button>
    </View>
  );
}
