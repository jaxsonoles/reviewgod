import { ReviewErrorBoundary } from '@/components/common/error-view';
import { NotFoundView } from '@/components/common/not-found-view';
import { ReviewFlow } from '@/components/review/review-flow';
import { Skeleton } from '@/components/ui/skeleton';
import { getCase, TUTORIAL_CASE_ID } from '@/lib/game/cases';
import { useGame } from '@/lib/game/store';
import { View } from 'react-native';

export { ReviewErrorBoundary as ErrorBoundary };

/** One guided review that saves nothing. Opened from the introduction, from the You screen or by its address. */
export default function TutorialScreen() {
  // Leaving depends on whether the player is new, which is only known once the save has loaded.
  const hydrated = useGame((s) => s.hydrated);
  const item = getCase(TUTORIAL_CASE_ID);

  if (!item) return <NotFoundView title="No tutorial here" body="The tutorial is missing from this version of the game." />;
  if (!hydrated) {
    return (
      <View className="bg-background flex-1 gap-4 p-6" accessibilityLabel="Loading" aria-busy>
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-6 w-3/4" />
        <Skeleton className="mt-6 h-64 w-full" />
      </View>
    );
  }
  return <ReviewFlow item={item} mode="tutorial" pos={null} total={0} shiftDay={null} run={null} retry={false} existing={null} />;
}
