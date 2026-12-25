import { ScreenLink } from '@/components/common/screen-link';
import { Button } from '@/components/ui/button';
import { FOCUS_RING } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { Commendation } from '@/lib/game/commendations';
import { cn } from '@/lib/utils';
import { Medal, X } from 'lucide-react-native';
import { Platform, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { NOTICE_IN, NOTICE_WORDS } from './notice';

/** A small notice when a review earns a commendation. It stays until it is dismissed: there is a link in it. */
export function CommendationNotice({ items, onDismiss }: { items: Commendation[]; onDismiss: () => void }) {
  const first = items[0];
  const more = items.length - 1;
  return (
    <Animated.View entering={NOTICE_IN} role="status" aria-live="polite">
      <View className="bg-popover border-border flex-row flex-wrap items-center gap-3 rounded-xl border py-2.5 pl-3 pr-1.5">
        <ScreenLink
          href="/you"
          push
          accessibilityLabel={`Commendation earned: ${first.title}. ${first.description} Open your performance review.`}
          className={cn(
            'min-h-11 flex-1 flex-row flex-wrap content-center items-center gap-3 rounded-md',
            // With large text on a narrow screen the button goes below, or the words would have no room.
            Platform.select({ web: 'min-w-[min(9rem,100%)]' }),
            FOCUS_RING
          )}>
          <View className="bg-accent size-9 items-center justify-center rounded-lg">
            <Icon as={Medal} className="text-accent-foreground size-5" />
          </View>
          <View className={NOTICE_WORDS}>
            <Text className="text-muted-foreground text-xs">Commendation earned{more > 0 ? `, and ${more} more` : ''}</Text>
            <Text className="font-sans-semibold text-sm">{first.title}</Text>
          </View>
        </ScreenLink>
        <Button variant="ghost" size="icon" className="ml-auto" onPress={onDismiss} accessibilityLabel="Dismiss the commendation">
          <Icon as={X} className="text-muted-foreground size-4" />
        </Button>
      </View>
    </Animated.View>
  );
}
