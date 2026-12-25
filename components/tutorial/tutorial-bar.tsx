import { useLayout } from '@/components/hooks/use-layout';
import { TopBar } from '@/components/review/top-bar';
import { Button } from '@/components/ui/button';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { Verdict } from '@/lib/game/scoring';
import { useGame } from '@/lib/game/store';
import { cn } from '@/lib/utils';
import { ArrowRight } from 'lucide-react-native';
import * as React from 'react';
import { AccessibilityInfo, Platform, ScrollView, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { COACH_STEPS, coachStep, coachText, hasNext, type CoachStep } from './coach';
import { leaveTutorial } from './leave-tutorial';

interface TutorialBarProps {
  phase: 'review' | 'diagnose' | 'outcome';
  selected: boolean;
  /** how many of the steps that are only read are done */
  read: number;
  onRead: (read: number) => void;
  /** how it went, once decided */
  verdict: Verdict | null;
  /** scrolls the diff into view, on layouts where it can be out of sight */
  onShowDiff?: () => void;
  /** the bar scrolls with the page */
  low: boolean;
  onLayout: (e: LayoutChangeEvent) => void;
}

/**
 * The top bar of the guided review with the current coach mark under it. The mark takes its own space above
 * the scroll area instead of floating over it, so it can never cover a line. It stays mounted from the
 * description to the outcome, so a screen reader hears each new step.
 */
export function TutorialBar({ phase, selected, read, onRead, verdict, onShowDiff, low, onLayout }: TutorialBarProps) {
  const { wide } = useLayout();
  const { height } = useWindowDimensions();
  const onboarded = useGame((s) => s.settings.onboarded);
  const step = coachStep(phase, read, selected);
  const keys = Platform.OS === 'web' && wide && step === 'pick' ? ' On a keyboard, j and k move between lines and c picks one.' : '';
  const text = coachText(step, verdict) + keys;

  // iOS has no live regions.
  const announced = React.useRef(text);
  React.useEffect(() => {
    if (announced.current === text) return;
    announced.current = text;
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);

  const next = () => {
    onRead(read + 1);
    // On a low screen that would scroll the next step away before it is read.
    if (!low) onShowDiff?.();
  };

  return (
    <View onLayout={onLayout}>
      <TopBar
        // Without onboarding done, the You screen sends the player to the introduction.
        backLabel={onboarded ? 'You' : 'Introduction'}
        backHref="/you"
        title="Tutorial"
        status={
          phase === 'outcome' ? undefined : (
            <Button variant="ghost" size="sm" onPress={leaveTutorial} accessibilityLabel="Skip the tutorial">
              <Text className="text-muted-foreground">Skip</Text>
            </Button>
          )
        }
      />
      {/* With very large text the mark scrolls, so it always leaves room for the review. */}
      <ScrollView scrollsToTop={false} className={cn('bg-accent border-border border-b', FOCUS_RING_INSET)} style={{ flexGrow: 0, maxHeight: low ? undefined : height * 0.4 }}>
        <View className="w-full max-w-[720px] gap-1 self-center px-4 py-3">
          <StepNumber step={step} />
          <View aria-live="polite">
            <Text className="text-sm leading-5">{text}</Text>
          </View>
          {hasNext(step) ? (
            <Button size="sm" className="mt-1 self-start" onPress={next}>
              <Text>Next</Text>
              <Icon as={ArrowRight} className="text-primary-foreground size-4" />
            </Button>
          ) : step === 'pick' && onShowDiff ? (
            <Button size="sm" variant="outline" className="mt-1 self-start" onPress={onShowDiff}>
              <Text>Show the code</Text>
            </Button>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

function StepNumber({ step }: { step: CoachStep }) {
  return (
    <Text className="text-accent-foreground font-mono text-xs">
      Step {COACH_STEPS.indexOf(step) + 1} of {COACH_STEPS.length}
    </Text>
  );
}

/**
 * The step that says which button to press, once more right above the buttons. For a low screen, where the bar at the
 * top is out of sight by then. Not a live region: the one at the top has already said it.
 */
export function DecideStep() {
  return (
    <View className="bg-accent border-border gap-1 border-t px-4 py-3">
      <StepNumber step="decide" />
      <Text className="text-sm leading-5">{coachText('decide', null)}</Text>
    </View>
  );
}

/** What comes after the tutorial's outcome. */
export function TutorialActions() {
  const onboarded = useGame((s) => s.settings.onboarded);
  return (
    <Button size="lg" onPress={leaveTutorial}>
      <Text>{onboarded ? 'Done' : 'Open the queue'}</Text>
      {onboarded ? null : <Icon as={ArrowRight} className="text-primary-foreground size-4" />}
    </Button>
  );
}
