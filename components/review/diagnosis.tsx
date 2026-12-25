import { FOCUS_TARGET, useMoveFocus } from '@/components/hooks/use-move-focus';
import { Main } from '@/components/shell/main';
import { Button } from '@/components/ui/button';
import { FOCUS_RING } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { GameCase } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import { ArrowRight, Check, X } from 'lucide-react-native';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';

type Diagnosis = NonNullable<GameCase['diagnosis']>;

/** One question after a hit: what actually breaks. Feedback is immediate, and the answer is final. */
export function DiagnosisStep({
  diagnosis,
  line,
  counted,
  onPick,
  onDone,
}: {
  diagnosis: Diagnosis;
  /** the line the player blocked, shown for context */
  line: { number: number; text: string } | null;
  /** whether this attempt earns points: the bonus is promised only then */
  counted: boolean;
  /** called once, as soon as an option is picked: the review is saved then */
  onPick: (correct: boolean) => void;
  onDone: () => void;
}) {
  // Shown above the question, and spoken by phones, as the focus skips it.
  const praise = counted ? 'Good spot. One more question for 50 bonus points.' : 'Good spot. One more question: what breaks?';
  const questionRef = useMoveFocus({ say: praise });
  const [picked, setPicked] = React.useState<number | null>(null);
  const pick = (i: number) => {
    if (picked !== null) return;
    setPicked(i);
    onPick(i === diagnosis.correct);
  };
  const answered = picked !== null;
  const correct = picked === diagnosis.correct;

  return (
    <Main className="gap-5">
      {line ? (
        <View className="bg-muted gap-1 rounded-lg px-3.5 py-3">
          <Text className="text-muted-foreground text-xs">You blocked line {line.number}</Text>
          <Text className="font-mono text-[13px] leading-5" numberOfLines={3}>
            {line.text.trim()}
          </Text>
        </View>
      ) : null}
      <View className="gap-1.5">
        <Text className="text-muted-foreground text-xs">{praise}</Text>
        <Text
          ref={questionRef}
          {...FOCUS_TARGET}
          role="heading"
          aria-level={1}
          className="web:outline-none font-sans-semibold text-lg leading-7">
          {diagnosis.question}
        </Text>
      </View>
      <View role="radiogroup" className="gap-2">
        {diagnosis.options.map((opt, i) => {
          const isPicked = picked === i;
          const isAnswer = answered && i === diagnosis.correct;
          const wrongPick = answered && isPicked && !correct;
          return (
            <Pressable
              key={opt}
              role="radio"
              aria-checked={isPicked}
              disabled={answered}
              onPress={() => pick(i)}
              className={cn(
                'min-h-14 flex-row items-center gap-3 rounded-lg border px-3.5 py-3',
                isAnswer ? 'border-good bg-good-subtle' : wrongPick ? 'border-bad bg-bad-subtle' : 'border-border',
                answered && !isAnswer && !wrongPick && 'opacity-60',
                Platform.select({ web: answered ? '' : 'hover:bg-muted' }),
                FOCUS_RING
              )}>
              <View
                className={cn(
                  'size-6 items-center justify-center rounded-full border',
                  isAnswer ? 'border-good bg-good-fill' : wrongPick ? 'border-bad bg-bad-fill' : 'border-input-strong'
                )}>
                {isAnswer ? (
                  <Icon as={Check} className="size-3.5 text-white" />
                ) : wrongPick ? (
                  <Icon as={X} className="size-3.5 text-white" />
                ) : (
                  <Text className="text-muted-foreground font-mono text-[11px]">{String.fromCharCode(65 + i)}</Text>
                )}
              </View>
              <Text className="flex-1 text-[15px] leading-[22px]">{opt}</Text>
            </Pressable>
          );
        })}
      </View>
      {answered ? (
        <View className="gap-4" aria-live="polite">
          <Text className={cn('font-sans-medium text-sm', correct ? 'text-good' : 'text-bad')}>
            {correct ? (counted ? 'Right. +50 points.' : 'Right.') : `Not quite. The right answer is “${diagnosis.options[diagnosis.correct]}”.`}
          </Text>
          <Button size="lg" onPress={onDone}>
            <Text>See what happened</Text>
            <Icon as={ArrowRight} className="text-primary-foreground size-4" />
          </Button>
        </View>
      ) : null}
    </Main>
  );
}
