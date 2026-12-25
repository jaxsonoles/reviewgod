import { ScreenErrorBoundary } from '@/components/common/error-view';
import { usePairedButton } from '@/components/hooks/use-large-text';
import { useLayout } from '@/components/hooks/use-layout';
import { Main } from '@/components/shell/main';
import { LogoMark } from '@/components/shell/logo-mark';
import { DayBar } from '@/components/status/day-bar';
import { DAY_STATE } from '@/components/status/day-state';
import { markOnboarded } from '@/components/tutorial/leave-tutorial';
import { Button } from '@/components/ui/button';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { router, type ErrorBoundaryProps } from 'expo-router';
import { ArrowRight, GitPullRequest, GraduationCap, MessageSquare, ShieldCheck, type LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface Beat {
  icon: LucideIcon;
  title: string;
  body: string[];
}

const BEATS: Beat[] = [
  {
    icon: GitPullRequest,
    title: 'First day on the team',
    body: [
      'A pull request is someone asking to add a change to a project. Before it goes in, a reviewer reads it. Today the reviewer is you.',
      'Every one here is a real change that was merged into a real open-source Python project.',
    ],
  },
  {
    icon: ShieldCheck,
    title: 'Some of them broke things',
    body: [
      'Some of these changes broke something, and the project later had to undo them (a revert) or patch them (a hotfix). Others were fine.',
      'You decide first. Then you see what really happened, with the real fix and the real dates.',
    ],
  },
  {
    icon: MessageSquare,
    title: 'Block the line, or approve',
    body: [
      'The diff shows what changed: green lines with a plus (+) were added, red lines with a minus (-) were removed. You can pick either kind.',
      'Spot a bug? Pick that line, then Request changes. Looks fine? Approve. Blocking good changes costs you too.',
    ],
  },
  {
    icon: GraduationCap,
    title: 'Try one together',
    body: [
      'Next is one short, real pull request, with tips along the way.',
      'It is only for learning: no points, and nothing is saved. You can skip it at any time.',
    ],
  },
];

/** Leaving counts as done with the introduction, or the queue would send a new player back to the broken screen. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ScreenErrorBoundary {...props} onLeave={markOnboarded} />;
}

export default function WelcomeScreen() {
  const [step, setStep] = React.useState(0);
  // The first screen is in the page as it loads and must not wait for an animation: with reduced motion on,
  // the fade never ran and the text stayed hidden. Only a change of step fades in.
  const [moved, setMoved] = React.useState(false);
  const go = (to: number) => {
    setMoved(true);
    setStep(to);
  };
  const insets = useSafeAreaInsets();
  const { wide } = useLayout();
  const paired = usePairedButton();
  const beat = BEATS[step];
  const last = step === BEATS.length - 1;

  const finish = () => {
    markOnboarded();
    router.replace('/');
  };
  // Leaving the tutorial marks the player as onboarded. Until then, opening the game leads back here.
  const startTutorial = () => router.replace('/tutorial');

  return (
    <Main className="bg-background flex-1" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <ScrollView className={FOCUS_RING_INSET} contentContainerClassName="flex-grow">
        <View className={cn('w-full max-w-[560px] flex-1 self-center px-6', wide ? 'pt-16' : 'pt-6')}>
          <View className="mb-14 min-h-11 flex-row items-center justify-between">
            <View className="flex-row items-center gap-2.5">
              <LogoMark size={26} />
              <Text className="font-sans-semibold text-[15px]">Got Through</Text>
            </View>
            <Button variant="ghost" size="sm" onPress={finish}>
              <Text className="text-muted-foreground">Skip</Text>
            </Button>
          </View>

          <Animated.View
            key={step}
            entering={moved ? FadeIn.duration(220).reduceMotion(ReduceMotion.System) : undefined}
            className="gap-6">
            <View className="bg-accent size-12 items-center justify-center rounded-xl">
              <Icon as={beat.icon} className="text-accent-foreground size-6" />
            </View>
            <View className="gap-4">
              <Text className="text-muted-foreground font-mono text-xs">
                {step + 1} of {BEATS.length}
              </Text>
              <Text role="heading" aria-level={1} className="font-sans-semibold text-[28px] leading-9 tracking-tight">
                {beat.title}
              </Text>
              {beat.body.map((p) => (
                <Text key={p} className="text-muted-foreground text-base leading-6">
                  {p}
                </Text>
              ))}
            </View>
            {step === 0 ? <PrSample /> : step === 1 ? <StripSample /> : step === 2 ? <LineSample /> : null}
          </Animated.View>

          <View className="min-h-10 flex-1" />

          <View className="gap-5 pb-6">
            <View role="img" className="flex-row gap-1.5" accessibilityLabel={`Step ${step + 1} of ${BEATS.length}`}>
              {BEATS.map((b, i) => (
                <View key={b.title} className={cn('h-1 flex-1 rounded-full', i <= step ? 'bg-primary' : 'bg-idle')} />
              ))}
            </View>
            <View className="flex-row flex-wrap gap-3">
              {step > 0 ? (
                <Button variant="outline" size="lg" className={cn('flex-1', paired)} onPress={() => go(step - 1)}>
                  <Text>Back</Text>
                </Button>
              ) : null}
              <Button size="lg" className={cn('flex-[2]', paired)} onPress={last ? startTutorial : () => go(step + 1)}>
                <Text>{last ? 'Start' : 'Next'}</Text>
                <Icon as={ArrowRight} className="text-primary-foreground size-4" />
              </Button>
            </View>
          </View>
        </View>
      </ScrollView>
    </Main>
  );
}

const SAMPLE = 'ggggwgggggbgggggggwggggggggggg';
const SAMPLE_STATE = { g: 'ok', w: 'degraded', b: 'down' } as const;

/** A static taste of the uptime strip the player builds on the home screen. */
function StripSample() {
  return (
    <View className="border-border gap-2.5 rounded-lg border p-4" aria-hidden>
      <View className="h-7 flex-row gap-[3px]">
        {SAMPLE.split('').map((c, i) => (
          <View key={i} className="flex-1">
            <DayBar shape={DAY_STATE[SAMPLE_STATE[c as keyof typeof SAMPLE_STATE]].bar} />
          </View>
        ))}
      </View>
      <Text className="text-muted-foreground text-xs leading-4">
        Your uptime. A bug you approve is an incident in your production.
      </Text>
    </View>
  );
}

/** An example list row. Illustrative only, not a real case. */
function PrSample() {
  return (
    <View className="border-border flex-row gap-3 rounded-lg border px-4 py-3.5" aria-hidden>
      <Icon as={GitPullRequest} className="text-muted-foreground mt-0.5 size-[18px]" />
      <View className="flex-1 gap-1">
        <Text className="text-muted-foreground font-mono text-xs">example/project #1024</Text>
        <Text className="font-sans-medium text-[15px] leading-5">Cache the parsed config between requests</Text>
        <Text className="font-mono text-xs">
          <Text className="text-diff-add-sign font-mono text-xs">+12</Text>{' '}
          <Text className="text-diff-del-sign font-mono text-xs">-4</Text>
          <Text className="text-muted-foreground text-xs">{'   1 file   Medium'}</Text>
        </Text>
      </View>
    </View>
  );
}

/** A tiny diff with one line picked, as the review screen shows it. */
function LineSample() {
  return (
    <View className="border-border overflow-hidden rounded-lg border" aria-hidden>
      <View className="bg-diff-del flex-row py-1">
        <Text className="text-diff-gutter w-10 pr-2 text-right font-mono text-xs leading-5">41</Text>
        <Text className="text-diff-del-sign w-5 text-center font-mono text-[13px] leading-5">-</Text>
        <Text className="font-mono text-[13px] leading-5">
          <Text className="text-syn-keyword font-mono text-[13px]">if</Text> user <Text className="text-syn-keyword font-mono text-[13px]">is not</Text>{' '}
          <Text className="text-syn-number font-mono text-[13px]">None</Text>:
        </Text>
      </View>
      <View className="bg-diff-select border-primary flex-row rounded-[3px] border-2 py-0.5">
        <Text className="text-diff-gutter w-10 pr-2 text-right font-mono text-xs leading-5">41</Text>
        <Text className="text-diff-add-sign w-5 text-center font-mono text-[13px] leading-5">+</Text>
        <Text className="font-mono text-[13px] leading-5">
          <Text className="text-syn-keyword font-mono text-[13px]">if</Text> user:
        </Text>
      </View>
      <View className="bg-diff-add flex-row py-1">
        <Text className="text-diff-gutter w-10 pr-2 text-right font-mono text-xs leading-5">42</Text>
        <Text className="text-diff-add-sign w-5 text-center font-mono text-[13px] leading-5">+</Text>
        <Text className="font-mono text-[13px] leading-5">
          {'    cache['}
          <Text className="text-syn-string font-mono text-[13px]">'user'</Text>
          {'] = user'}
        </Text>
      </View>
      <View className="border-border flex-row items-center gap-2 border-t px-3 py-2.5">
        <Icon as={MessageSquare} className="text-primary size-3.5" />
        <Text className="text-xs">Picked line: your blocking comment goes here</Text>
      </View>
    </View>
  );
}
