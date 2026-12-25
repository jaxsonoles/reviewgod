import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import type { Rank } from '@/lib/game/stats';
import { BadgeCheck } from 'lucide-react-native';
import { Platform, View } from 'react-native';
import Animated, { ReduceMotion, ZoomIn } from 'react-native-reanimated';
import { NOTICE_IN, NOTICE_WORDS } from './notice';

interface RankUpProps {
  rank: Rank;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The promotion: shown once, on the review that crossed the line. The dialog opens only when the player asks for it. */
export function RankUp({ rank, open, onOpenChange }: RankUpProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <Animated.View
        entering={NOTICE_IN}
        role="status"
        aria-live="polite"
        className="bg-popover border-border flex-row flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5">
        {/* In pixels: with large text, 10rem would be wider than the card. */}
        <View className="min-w-[160px] flex-1 flex-row flex-wrap items-center gap-3">
          <View className="bg-accent size-9 items-center justify-center rounded-lg">
            <Icon as={BadgeCheck} className="text-accent-foreground size-5" />
          </View>
          <View className={NOTICE_WORDS}>
            <Text className="text-muted-foreground text-xs">Promotion</Text>
            <Text className="font-sans-semibold text-sm">{rank.title}</Text>
          </View>
        </View>
        <DialogTrigger asChild>
          <Button variant="outline" className="h-auto min-h-11 max-w-full">
            <Text className="shrink text-center">See your new rank</Text>
          </Button>
        </DialogTrigger>
      </Animated.View>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="items-center gap-3 sm:items-start">
          <Animated.View
            entering={ZoomIn.delay(120).springify().damping(10).reduceMotion(ReduceMotion.System)}
            className={cn(
              'bg-accent size-14 items-center justify-center rounded-2xl',
              // On a very low screen the words need its room.
              Platform.select({ web: '[@media(max-height:20rem)]:hidden' })
            )}>
            <Icon as={BadgeCheck} className="text-accent-foreground size-8" />
          </Animated.View>
          <View className="items-center gap-1 sm:items-start">
            <Text className="text-muted-foreground text-sm">Promotion</Text>
            <DialogTitle className="text-2xl leading-8 tracking-tight">{rank.title}</DialogTitle>
          </View>
          <DialogDescription className="text-center text-[15px] leading-6 sm:text-left">{rank.blurb}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button>
              <Text>Back to work</Text>
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
