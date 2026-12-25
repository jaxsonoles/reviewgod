import { DiffView } from '@/components/diff/diff-view';
import { useFreshStarts } from '@/components/game/fresh-start';
import { NO_MOMENTS, type Moments, type Recorded } from '@/components/game/moments';
import { firstReview, savedAnswer, type FlowMode } from '@/components/game/progress';
import { toSeconds, useActiveMs } from '@/components/hooks/use-active-time';
import { useHaptics } from '@/components/hooks/use-haptics';
import { useLayout } from '@/components/hooks/use-layout';
import { useLowScreen } from '@/components/hooks/use-low-screen';
import { useMoveFocus } from '@/components/hooks/use-move-focus';
import { ErrorBudget } from '@/components/oncall/error-budget';
import { OutcomeView } from '@/components/outcome/outcome-view';
import { Main } from '@/components/shell/main';
import { coachStep } from '@/components/tutorial/coach';
import { DecideStep, TutorialActions, TutorialBar } from '@/components/tutorial/tutorial-bar';
import { useShowDiff } from '@/components/tutorial/use-show-diff';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Text } from '@/components/ui/text';
import { dayKey } from '@/lib/game/daily';
import { onCallState } from '@/lib/game/oncall';
import { judge, points, type Decision, type Verdict } from '@/lib/game/scoring';
import type { Review } from '@/lib/game/stats';
import { sameReview, useGame } from '@/lib/game/store';
import type { GameCase, LineRef } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import { useIsFocused } from 'expo-router';
import * as React from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionBar } from './action-bar';
import { attemptKeyFor } from './attempt-memory';
import { attemptSink } from './attempt-sink';
import { aroundBars, BarsScreen, BetweenBars } from './bars-screen';
import { CommentBox } from './comment-box';
import { Description } from './description';
import { DiagnosisStep } from './diagnosis';
import { DiffToolbar } from './diff-toolbar';
import { NextActions } from './next-actions';
import { PrHeader } from './pr-header';
import { TeammateHint } from './teammate-hint';
import { TopBar } from './top-bar';

interface ReviewFlowProps {
  item: GameCase;
  mode: FlowMode;
  pos: number | null;
  total: number;
  /** the day of the shift this page belongs to, null outside a shift */
  shiftDay: string | null;
  /** the on-call run this review belongs to */
  run: string | null;
  retry: boolean;
  /** a saved review to resume at the outcome */
  existing: Review | null;
}

function blockedLine(item: GameCase, d: Decision): { number: number; text: string } | null {
  if (d.type !== 'request-changes') return null;
  const file = item.files.find((f) => f.path === d.at.path);
  for (const h of file?.hunks ?? []) {
    const l = h.lines.find((x) => (d.at.side === 'old' ? x.t === 'del' && x.o === d.at.line : x.t !== 'del' && x.n === d.at.line));
    if (l) return { number: d.at.line, text: l.s };
  }
  return null;
}

type Phase =
  | { name: 'review' }
  /** `saved` is set the moment an option is picked, so leaving the page cannot undo the answer */
  | { name: 'diagnose'; decision: Decision; verdict: Verdict; took: number; saved: Recorded | null }
  /** `elsewhere`: the page was answered somewhere else, such as another tab, while it was open here */
  | { name: 'outcome'; review: Review; fresh: boolean; moments: Moments | null; elsewhere?: boolean };

const outcomeOf = ({ review, moments, added }: Recorded): Phase =>
  added ? { name: 'outcome', review, fresh: true, moments } : { name: 'outcome', review, fresh: false, moments: null, elsewhere: true };

const BACK = {
  shift: { label: 'Queue', href: '/' },
  practice: { label: 'Practice', href: '/practice' },
  oncall: { label: 'On call', href: '/oncall' },
} as const;

/** Review, then (on a hit) diagnosis, then what actually happened. */
export function ReviewFlow({ item, mode, pos, total, shiftDay, run, retry, existing }: ReviewFlowProps) {
  const { wide } = useLayout();
  // Two panes side by side leave room between the bars also on a low screen.
  const low = useLowScreen() && !wide;
  const insets = useSafeAreaInsets();
  const haptic = useHaptics();
  const reviews = useGame((s) => s.reviews);
  const onCallRun = useGame((s) => s.onCall.run);

  const sink = attemptSink(mode);
  const { page, scroller, onPageLayout, onBarLayout, onViewLayout, onDiffLayout, showDiff, showActions } = useShowDiff(low);

  // Whether this attempt counts: shifts always do, also one read again from an old report; practice and on call only
  // on a first attempt.
  const ofShift = mode === 'shift' || existing?.mode === 'shift';
  const [counted, setCounted] = React.useState(() => {
    if (ofShift) return true;
    if (mode === 'tutorial') return false;
    const first = firstReview(reviews, item.id);
    return existing ? first === existing : !first;
  });
  const [phase, setPhase] = React.useState<Phase>(() =>
    existing ? { name: 'outcome', review: existing, fresh: false, moments: null } : { name: 'review' }
  );
  // One undecided attempt at this case. Leaving and coming back keeps its clock and its hint.
  const [attemptKey] = React.useState(() => attemptKeyFor({ mode, caseId: item.id, run, retry, shiftDay }));
  const [carried] = React.useState(() => sink.recall(attemptKey));
  // Time on the diff, from first sight to the decision, paused while the app or tab is hidden or another screen is on top.
  const onTop = useIsFocused();
  const readMs = useActiveMs(phase.name === 'review' && onTop, carried.ms);
  const [selected, setSelected] = React.useState<LineRef | null>(null);
  const [hintUsed, setHintUsed] = React.useState(carried.hintUsed);
  const [comment, setComment] = React.useState('');
  const [coachRead, setCoachRead] = React.useState(0);
  const [wrap, setWrap] = React.useState(!wide);
  // Called here and not in the header, which is drawn anew when a window gets wide or narrow. The tutorial starts
  // with its first step, above the title.
  const titleRef = useMoveFocus({ when: !existing && mode !== 'tutorial' });
  // Guards against a double tap firing a decision twice before the next render.
  const decided = React.useRef(false);
  const recorded = React.useRef<Recorded | null>(null);

  // Leaving mid-review keeps the clock. Leaving at the diagnosis question keeps the decision, without the bonus,
  // so the question cannot be read, skipped and answered later.
  // After a reset, in this tab or another, there is nothing to keep: what was done here belongs to the old progress.
  const [freshStarts] = React.useState(() => useFreshStarts.getState().count);
  const commitOnLeave = React.useRef<() => void>(() => {});
  commitOnLeave.current = () => {
    if (recorded.current || useFreshStarts.getState().count !== freshStarts) return;
    if (phase.name === 'diagnose') record(phase.decision, phase.verdict, null, phase.took);
    else sink.remember(attemptKey, { ms: readMs() });
  };
  React.useEffect(() => {
    // A refresh or a closed tab on web never unmounts the screen.
    const onHide = () => commitOnLeave.current();
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('pagehide', onHide);
    return () => {
      if (Platform.OS === 'web' && typeof window !== 'undefined') window.removeEventListener('pagehide', onHide);
      commitOnLeave.current();
    };
  }, []);

  // The same page can be open in another tab, and the first answer is the one that is saved. An undecided page moves
  // on to it. So does one that was answered before it heard of the other. A retry is a new attempt every time.
  React.useEffect(() => {
    if (mode === 'tutorial' || retry) return;
    const shown = phase.name === 'outcome' ? phase.review : (recorded.current?.review ?? null);
    const saved = savedAnswer(reviews, { caseId: item.id, mode, shiftDay, run }, shown);
    const first = firstReview(reviews, item.id);
    if (saved && (!shown || JSON.stringify(saved) !== JSON.stringify(shown))) {
      recorded.current = { review: saved, moments: NO_MOMENTS, added: false };
      sink.forget(attemptKey);
      setCounted(ofShift || (first !== null && sameReview(first, saved)));
      setPhase({ name: 'outcome', review: saved, fresh: false, moments: null, elsewhere: true });
    } else if (!ofShift && first && !(shown && sameReview(first, shown))) {
      // Answered first somewhere else in the game, so this attempt earns nothing. If it counted until now, its
      // promotion and commendations were worked out before the other answer was known, and are not shown.
      if (counted && phase.name === 'outcome' && phase.moments) setPhase({ ...phase, moments: null });
      setCounted(false);
    }
  }, [reviews, phase, counted, item.id, mode, ofShift, shiftDay, run, retry, sink, attemptKey]);

  // The tutorial says which button to press once a line is picked. On a low screen both would be out of sight.
  const decideStep = low && mode === 'tutorial' && coachStep(phase.name, coachRead, selected !== null) === 'decide';
  const latestShow = React.useRef(showActions);
  latestShow.current = showActions;
  React.useEffect(() => {
    if (decideStep) latestShow.current();
  }, [decideStep, selected]);

  const selectLine = React.useCallback(
    (ref: LineRef | null) => {
      setSelected(ref);
      if (ref) haptic('select');
    },
    [haptic]
  );

  const askTeammate = () => {
    setHintUsed(true);
    sink.remember(attemptKey, { hintUsed: true });
  };

  const record = (decision: Decision, verdict: Verdict, diagnosisCorrect: boolean | null, took: number): Recorded => {
    if (recorded.current) return recorded.current;
    const review: Review = {
      caseId: item.id,
      // A shift page counts for its own shift, even when it is submitted after midnight.
      day: shiftDay ?? dayKey(),
      mode: mode === 'tutorial' ? 'practice' : mode,
      at: Date.now(),
      seconds: took,
      ...(mode === 'oncall' && run ? { run } : {}),
      decision,
      verdict,
      hintUsed,
      diagnosisCorrect,
      points: points(item, verdict, { hintUsed, diagnosisCorrect }),
    };
    const made = sink.record(review);
    // Only one retry a day is saved. The others still end with their own answer.
    recorded.current = retry ? { ...made, review: made.added ? made.review : review, added: true } : made;
    sink.forget(attemptKey);
    return recorded.current;
  };

  const submit = (decision: Decision) => {
    if (decided.current) return;
    decided.current = true;
    const took = toSeconds(readMs());
    const verdict = judge(item, decision);
    if ((verdict === 'caught' || verdict === 'close') && item.diagnosis) {
      haptic('success');
      setPhase({ name: 'diagnose', decision, verdict, took, saved: null });
    } else {
      const s = record(decision, verdict, null, took);
      setPhase(outcomeOf(s));
    }
  };

  const title =
    mode === 'shift' && pos
      ? `Pull request ${pos} of ${total}`
      : mode === 'oncall'
        ? pos
          ? `Page ${pos}`
          : 'On call'
        : retry
          ? 'Retry, no points'
          : 'From the library';
  const budget =
    mode === 'oncall' && onCallRun && onCallRun.id === run ? <ErrorBudget left={onCallState(onCallRun, reviews).budgetLeft} /> : null;
  const keysHint =
    wide && phase.name === 'review' ? (
      <Text className="text-muted-foreground px-3 font-mono text-xs">j k move · c comment · esc clear</Text>
    ) : null;

  const topBar =
    mode === 'tutorial' ? (
      <TutorialBar
        phase={phase.name}
        selected={selected !== null}
        read={coachRead}
        onRead={setCoachRead}
        verdict={phase.name === 'outcome' ? phase.review.verdict : null}
        onShowDiff={wide ? undefined : showDiff}
        low={low}
        onLayout={onBarLayout}
      />
    ) : (
      <TopBar backLabel={BACK[mode].label} backHref={BACK[mode].href} title={title} aside={keysHint} status={budget} />
    );

  const screen = { low, step: phase.name, scroller: page, onLayout: onPageLayout };

  if (phase.name === 'outcome') {
    return (
      <BarsScreen {...screen}>
        {topBar}
        <OutcomeView
          item={item}
          review={phase.review}
          mode={mode}
          fresh={phase.fresh}
          moments={phase.moments}
          counted={counted}
          elsewhere={phase.elsewhere}
          low={low}
          // A comment drafted on a line and then left behind by approving was never sent.
          comment={phase.fresh && phase.review.decision.type === 'request-changes' ? comment.trim() : undefined}
          bottomInset={insets.bottom}
          actions={
            mode === 'tutorial' ? (
              <TutorialActions />
            ) : (
              <NextActions item={item} mode={mode} run={run} day={phase.review.day} resumed={!phase.fresh} />
            )
          }
        />
      </BarsScreen>
    );
  }

  if (phase.name === 'diagnose' && item.diagnosis) {
    return (
      <BarsScreen {...screen}>
        {topBar}
        {/* Its own key: without one React reuses the review's scroll view here, scrolled as far down as it was. */}
        <BetweenBars key="diagnose" contentContainerClassName="w-full max-w-[640px] self-center px-4 pb-10 pt-8 wide:pt-14">
          <DiagnosisStep
            diagnosis={item.diagnosis}
            line={blockedLine(item, phase.decision)}
            counted={counted}
            onPick={(correct) => {
              const s = record(phase.decision, phase.verdict, correct, phase.took);
              setPhase(s.added ? { ...phase, saved: s } : outcomeOf(s));
            }}
            onDone={() => {
              if (phase.saved) setPhase(outcomeOf(phase.saved));
            }}
          />
        </BetweenBars>
      </BarsScreen>
    );
  }

  const info = (
    <View className="gap-6">
      <PrHeader item={item} titleRef={titleRef} />
      <Description text={item.prompt} />
      <TeammateHint caseId={item.id} hint={item.hint} used={hintUsed} selected={selected} onAsk={askTeammate} />
    </View>
  );

  const diff = (
    <View className="gap-3" onLayout={onDiffLayout}>
      <View className={wide ? '' : 'px-4'}>
        <DiffToolbar item={item} wrap={wrap} onWrapChange={setWrap} />
      </View>
      <DiffView
        files={item.files}
        idPrefix="r"
        wrap={wrap}
        bothGutters={wide}
        selected={selected}
        onSelectLine={selectLine}
        keyboard
        bleed={!wide}
        renderComment={() =>
          selected ? (
            <CommentBox
              at={selected}
              value={comment}
              onChange={setComment}
              onCancel={() => setSelected(null)}
            />
          ) : null
        }
      />
    </View>
  );

  const actions = (layout: 'bar' | 'panel') => (
    <ActionBar
      layout={layout}
      selected={selected}
      bottomInset={insets.bottom}
      onApprove={() => submit({ type: 'approve' })}
      onRequestChanges={() => selected && submit({ type: 'request-changes', at: selected })}
    />
  );

  if (wide) {
    return (
      <BarsScreen {...screen}>
        {topBar}
        <Main className="flex-1 flex-row">
          <View className="border-border w-[400px] border-r px-6 pb-5">
            {/* A scroll view cuts off what sticks out. This leaves room for the focus ring at the sides. */}
            <ScrollView className={cn('-mx-1 flex-1', FOCUS_RING_INSET)} contentContainerClassName="px-1 pb-6 pt-6">
              {info}
            </ScrollView>
            {actions('panel')}
          </View>
          <ScrollView className={cn('flex-1', FOCUS_RING_INSET)} contentContainerClassName="px-6 pb-10 pt-6">
            {diff}
          </ScrollView>
        </Main>
      </BarsScreen>
    );
  }

  return (
    <BarsScreen {...screen}>
      {topBar}
      <Main className={aroundBars(low)}>
        {/* iOS: lets the inline comment box scroll clear of the keyboard instead of hiding under it. */}
        <BetweenBars
          key="review"
          scroller={scroller}
          onLayout={onViewLayout}
          className="flex-1"
          contentContainerClassName="gap-8 pb-8 pt-5"
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={!low}>
          <View className="px-4">{info}</View>
          {diff}
        </BetweenBars>
        {decideStep ? <DecideStep /> : null}
        {actions('bar')}
      </Main>
    </BarsScreen>
  );
}
