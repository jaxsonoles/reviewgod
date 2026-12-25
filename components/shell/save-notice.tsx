import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { dismissSaveProblem, useSaveStatus, type SaveProblem } from '@/lib/game/save-status';
import { useGame } from '@/lib/game/store';
import { TriangleAlert, X } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

const MESSAGE: Record<SaveProblem, string> = {
  unreadable: 'We could not read your saved progress, so new reviews are not being saved. Close the game and open it again to retry.',
  corrupt:
    'Your saved progress is damaged and could not be loaded, so new reviews are not being saved. You can start a new save from here. If there is room, the damaged one is kept as a copy.',
  outdated: 'Your progress was saved by a newer version of the game. New reviews here are not being saved until you reload.',
  write: 'Your progress could not be saved. If you leave now, your latest reviews may be lost. To keep a copy, export it under You, Settings.',
};

/**
 * The app under a bar that shows while progress is not being saved. Closing the bar hides it until the problem
 * changes or comes back.
 */
export function SaveNotice({ children }: { children: React.ReactNode }) {
  const problem = useSaveStatus((s) => (s.dismissed ? null : s.problem));
  const startNewSave = useGame((s) => s.startNewSave);
  const insets = useSafeAreaInsets();
  // The bar fills the space around the notch, so the screens under it must not leave it free again.
  const below = React.useMemo(() => (problem ? { ...insets, top: 0 } : insets), [insets, problem]);

  return (
    <>
      {/* Always there, so that screen readers know the live region before it has something to say. */}
      <View role="alert" aria-live="assertive">
        {problem ? (
          <View className="bg-warn-subtle border-border border-b" style={{ paddingTop: insets.top }}>
            <View className="w-full max-w-[920px] flex-row flex-wrap items-center gap-x-3 gap-y-2 self-center px-4 py-2">
              <Icon as={TriangleAlert} className="text-warn size-[18px]" />
              <Text className="min-w-48 flex-1 text-sm leading-5">{MESSAGE[problem]}</Text>
              {problem === 'corrupt' ? (
                <Button variant="outline" size="sm" onPress={startNewSave}>
                  <Text>Start a new save</Text>
                </Button>
              ) : null}
              <Button variant="ghost" size="icon" accessibilityLabel="Dismiss" onPress={dismissSaveProblem}>
                <Icon as={X} className="size-4" />
              </Button>
            </View>
          </View>
        ) : null}
      </View>
      <SafeAreaInsetsContext.Provider value={below}>{children}</SafeAreaInsetsContext.Provider>
    </>
  );
}
