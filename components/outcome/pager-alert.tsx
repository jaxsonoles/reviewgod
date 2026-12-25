import { plural } from '@/components/game/dates';
import { LogoMark } from '@/components/shell/logo-mark';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { X } from 'lucide-react-native';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { NOTICE_IN } from './notice';

/**
 * The game's own pager. It pages you, inside the game, never the real project. It comes after the verdict and stays
 * until it is dismissed. A status and not an alert, which would cut a screen reader off in the middle of the verdict.
 */
export function PagerAlert({ repo, days, onDismiss }: { repo: string; days: number; onDismiss: () => void }) {
  return (
    <Animated.View entering={NOTICE_IN} role="status" aria-live="polite">
      <View className="bg-popover border-border gap-1.5 rounded-xl border py-3 pl-3.5 pr-1.5">
        <View className="flex-row items-center gap-2">
          {/* With large text these go on in a new line, and the button stays beside them. */}
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2 gap-y-1">
            <LogoMark size={18} />
            <Text className="font-sans-medium shrink text-xs">Got Through on-call</Text>
            <Text className="text-muted-foreground text-xs">· now</Text>
            <View className="bg-bad-fill rounded px-1.5 py-0.5">
              <Text className="font-mono-semibold text-[10px] text-white">SEV 2</Text>
            </View>
          </View>
          <Button variant="ghost" size="icon" className="-my-3" onPress={onDismiss} accessibilityLabel="Dismiss the page">
            <Icon as={X} className="text-muted-foreground size-4" />
          </Button>
        </View>
        <Text className="font-sans-semibold pr-2 text-[15px]">Your pager just went off</Text>
        <Text className="text-muted-foreground pr-2 text-[13px] leading-5">
          The change you approved is failing in your production. In the real {repo} history it went unfixed for{' '}
          {days < 1 ? 'under a day' : plural(days, 'day')}.
        </Text>
      </View>
    </Animated.View>
  );
}
