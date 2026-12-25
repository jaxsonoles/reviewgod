import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import type { Rank } from '@/lib/game/stats';
import { BadgeCheck } from 'lucide-react-native';
import * as React from 'react';
import { Platform, View } from 'react-native';
import Animated, { ReduceMotion, ZoomIn } from 'react-native-reanimated';

const DELAY_MS = 1400;

/** The promotion: shown once, on the review that crossed the line, after the verdict has landed. */
export function RankUpDialog({ rank, onClosed }: { rank: Rank; onClosed?: () => void }) {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    const t = setTimeout(() => setOpen(true), DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  const change = (next: boolean) => {
    setOpen(next);
    if (!next) onClosed?.();
  };
  return (
    <Dialog open={open} onOpenChange={change}>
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
