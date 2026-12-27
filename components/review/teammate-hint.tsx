import { FOCUS_TARGET, useMoveFocus } from '@/components/hooks/use-move-focus';
import { hintGiver, TEAM, TEAM_ORDER } from '@/components/team/team';
import { TeammateAvatar } from '@/components/team/teammate-avatar';
import { TypingDots } from '@/components/team/typing-dots';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { LineRef } from '@/lib/game/types';
import { MessagesSquare } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';
import Animated, { FadeIn, FadeInDown, ReduceMotion, useReducedMotion } from 'react-native-reanimated';

const TYPING_MS = 1100;
const ENTRANCE_MS = 220;

interface TeammateHintProps {
  caseId: string;
  hint: string;
  used: boolean;
  /** the line the player has picked */
  selected: LineRef | null;
  onAsk: () => void;
}

/** "Ask a teammate": one hint per review, for 30% of the points, delivered as a chat message. */
export function TeammateHint({ caseId, hint, used, selected, onAsk }: TeammateHintProps) {
  const reduced = useReducedMotion();
  const who = hintGiver(caseId);
  const [typing, setTyping] = React.useState(false);
  // Whether the player has asked and is still waiting. Not for a hint from an earlier visit, which is already there.
  // Picking or dropping a line means they have gone on. The focus does not show that, on web either.
  const waiting = React.useRef(false);
  React.useEffect(() => {
    waiting.current = false;
  }, [selected]);
  const hintRef = useMoveFocus({
    when: used && !typing,
    polite: () => !waiting.current,
    entrance: reduced ? 0 : ENTRANCE_MS,
  });

  React.useEffect(() => {
    if (!typing) return;
    const t = setTimeout(() => setTyping(false), TYPING_MS);
    return () => clearTimeout(t);
  }, [typing]);

  if (!used) {
    return (
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          variant="outline"
          size="sm"
          onPress={() => {
            if (!reduced) setTyping(true);
            waiting.current = true;
            onAsk();
          }}>
          <Icon as={MessagesSquare} className="size-4" />
          <Text>Ask a teammate</Text>
        </Button>
        <View className="max-w-full flex-row items-center gap-2">
          <View className="flex-row" aria-hidden>
            {TEAM_ORDER.map((id, i) => (
              <View key={id} className={i > 0 ? '-ml-2' : ''}>
                <View className="border-background rounded-full border-2">
                  <TeammateAvatar who={TEAM[id]} size="sm" />
                </View>
              </View>
            ))}
          </View>
          <Text className="text-muted-foreground shrink text-xs">Costs 30% of this review’s points</Text>
        </View>
      </View>
    );
  }

  return (
    <View className="flex-row gap-2.5">
      <TeammateAvatar who={who} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row flex-wrap items-baseline gap-x-2">
          <Text className="font-sans-semibold text-[13px]">{who.name}</Text>
          <Text className="text-muted-foreground text-xs">{typing ? 'is typing' : 'hint used, 30% off'}</Text>
        </View>
        {typing ? (
          <Animated.View entering={FadeIn.duration(150)} className="bg-muted self-start rounded-2xl rounded-tl-sm px-3.5 py-2.5">
            <TypingDots />
          </Animated.View>
        ) : (
          <Animated.View
            entering={FadeInDown.duration(ENTRANCE_MS).reduceMotion(ReduceMotion.System)}
            className="bg-muted self-start rounded-2xl rounded-tl-sm px-3.5 py-2.5"
            aria-live="polite">
            <Text ref={hintRef} {...FOCUS_TARGET} className="web:outline-none text-[14px] leading-[21px]">
              {hint}
            </Text>
          </Animated.View>
        )}
      </View>
    </View>
  );
}
