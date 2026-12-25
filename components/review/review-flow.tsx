import { DiffView } from '@/components/diff/diff-view';
import { momentsOf, type Moments } from '@/components/game/moments';
import { firstReview, type ReviewMode } from '@/components/game/progress';
import { toSeconds, useActiveMs } from '@/components/hooks/use-active-time';
import { useHaptics } from '@/components/hooks/use-haptics';
import { useLayout } from '@/components/hooks/use-layout';
import { ErrorBudget } from '@/components/oncall/error-budget';
import { OutcomeView } from '@/components/outcome/outcome-view';
import { Text } from '@/components/ui/text';
import { dayKey } from '@/lib/game/daily';
import { onCallState } from '@/lib/game/oncall';
import { judge, points, type Decision, type Verdict } from '@/lib/game/scoring';
import type { Review } from '@/lib/game/stats';
import { useGame } from '@/lib/game/store';
import type { GameCase, LineRef } from '@/lib/game/types';
import * as React from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionBar } from './action-bar';
import { forgetAttempt, recallAttempt, rememberAttempt } from './attempt-memory';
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
  mode: ReviewMode;
  pos: number | null;
  total: number;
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

interface Saved {
  review: Review;
  moments: Moments;
}

type Phase =
  | { name: 'review' }
  /** `saved` is set the moment an option is picked, so leaving the page cannot undo the answer */
  | { name: 'diagnose'; decision: Decision; verdict: Verdict; took: number; saved: Saved | null }
  | { name: 'outcome'; review: Review; fresh: boolean; moments: Moments | null };

const BACK = {
  shift: { label: 'Queue', href: '/' },
  practice: { label: 'Practice', href: '/practice' },
  oncall: { label: 'On call', href: '/oncall' },
} as const;

/** Review, then (on a hit) diagnosis, then what actually happened. */
export function ReviewFlow({ item, mode, pos, total, run, retry, existing }: ReviewFlowProps) {
  const { wide } = useLayout();
  const insets = useSafeAreaInsets();
  const haptic = useHaptics();
  const addReview = useGame((s) => s.addReview);
  const reviews = useGame((s) => s.reviews);
  const onCallRun = useGame((s) => s.onCall.run);

  // Whether this attempt counts: shifts always do; practice and on call only on a first attempt.
  const [counted] = React.useState(() => {
    if (mode === 'shift') return true;
    const first = firstReview(reviews, item.id);
    return existing ? first === existing : !first;
  });
  const [phase, setPhase] = React.useState<Phase>(() =>
    existing ? { name: 'outcome', review: existing, fresh: false, moments: null } : { name: 'review' }
  );
  // One undecided attempt at this case. Leaving and coming back keeps its clock and its hint.
  const [attemptKey] = React.useState(() => `${mode}|${item.id}|${run ?? ''}|${retry ? 'retry' : ''}|${dayKey()}`);
  const [carried] = React.useState(() => recallAttempt(attemptKey));
  // Time on the diff, from first sight to the decision, paused while the app or tab is hidden.
  const readMs = useActiveMs(phase.name === 'review', carried.ms);
  const [selected, setSelected] = React.useState<LineRef | null>(null);
  const [hintUsed, setHintUsed] = React.useState(carried.hintUsed);
  const [comment, setComment] = React.useState('');
  const [wrap, setWrap] = React.useState(!wide);
  // Guards against a double tap firing a decision twice before the next render.
  const decided = React.useRef(false);
  const recorded = React.useRef<Saved | null>(null);

  // Leaving mid-review keeps the clock. Leaving at the diagnosis question keeps the decision, without the bonus,
  // so the question cannot be read, skipped and answered later.
  const commitOnLeave = React.useRef<() => void>(() => {});
  commitOnLeave.current = () => {
    if (recorded.current) return;
    if (phase.name === 'diagnose') record(phase.decision, phase.verdict, null, phase.took);
    else rememberAttempt(attemptKey, { ms: readMs() });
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

  const selectLine = React.useCallback(
    (ref: LineRef | null) => {
      setSelected(ref);
      if (ref) haptic('select');
    },
    [haptic]
  );

  const askTeammate = () => {
    setHintUsed(true);
    rememberAttempt(attemptKey, { hintUsed: true });
  };

  const record = (decision: Decision, verdict: Verdict, diagnosisCorrect: boolean | null, took: number): Saved => {
    if (recorded.current) return recorded.current;
    const review: Review = {
      caseId: item.id,
      day: dayKey(),
      mode,
      at: Date.now(),
      seconds: took,
      ...(mode === 'oncall' && run ? { run } : {}),
      decision,
      verdict,
      hintUsed,
      diagnosisCorrect,
      points: points(item, verdict, { hintUsed, diagnosisCorrect }),
    };
    const moments = momentsOf(reviews, review);
    addReview(review);
    forgetAttempt(attemptKey);
    // The store may file it differently (a shift page submitted after midnight belongs to the pack's day),
    // so show what was actually saved.
    const saved = [...useGame.getState().reviews].reverse().find((r) => r.caseId === review.caseId && r.mode === mode && r.at === review.at);
    recorded.current = { review: saved ?? review, moments };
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
      setPhase({ name: 'outcome', review: s.review, fresh: true, moments: s.moments });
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
  const back = BACK[mode];
  const budget =
    mode === 'oncall' && onCallRun && onCallRun.id === run ? <ErrorBudget left={onCallState(onCallRun, reviews).budgetLeft} /> : null;
  const keysHint =
    wide && phase.name === 'review' ? (
      <Text className="text-muted-foreground px-3 font-mono text-xs">j k move · c comment · esc clear</Text>
    ) : null;

  const topBar = <TopBar backLabel={back.label} backHref={back.href} title={title} aside={keysHint} status={budget} />;

  if (phase.name === 'outcome') {
    return (
      <View className="bg-background flex-1">
        {topBar}
        <OutcomeView
          item={item}
          review={phase.review}
          mode={mode}
          fresh={phase.fresh}
          moments={phase.moments}
          counted={counted}
          comment={phase.fresh ? comment.trim() : undefined}
          bottomInset={insets.bottom}
          actions={<NextActions item={item} mode={mode} run={run} day={phase.review.day} resumed={!phase.fresh} />}
        />
      </View>
    );
  }

  if (phase.name === 'diagnose' && item.diagnosis) {
    return (
      <View className="bg-background flex-1">
        {topBar}
        <ScrollView contentContainerClassName="w-full max-w-[640px] self-center px-4 pb-10 pt-8 wide:pt-14">
          <DiagnosisStep
            diagnosis={item.diagnosis}
            line={blockedLine(item, phase.decision)}
            onPick={(correct) => {
              const s = record(phase.decision, phase.verdict, correct, phase.took);
              setPhase({ ...phase, saved: s });
            }}
            onDone={() => {
              if (phase.saved) setPhase({ name: 'outcome', review: phase.saved.review, fresh: true, moments: phase.saved.moments });
            }}
          />
        </ScrollView>
      </View>
    );
  }

  const info = (
    <View className="gap-6">
      <PrHeader item={item} />
      <Description text={item.prompt} />
      <TeammateHint caseId={item.id} hint={item.hint} used={hintUsed} onAsk={askTeammate} />
    </View>
  );

  const diff = (
    <View className="gap-3">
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
      <View className="bg-background flex-1">
        {topBar}
        <View className="flex-1 flex-row">
          <View className="border-border w-[400px] border-r px-6 pb-5">
            <ScrollView className="flex-1" contentContainerClassName="pb-6 pt-6">
              {info}
            </ScrollView>
            {actions('panel')}
          </View>
          <ScrollView className="flex-1" contentContainerClassName="px-6 pb-10 pt-6">
            {diff}
          </ScrollView>
        </View>
      </View>
    );
  }

  return (
    <View className="bg-background flex-1">
      {topBar}
      {/* iOS: lets the inline comment box scroll clear of the keyboard instead of hiding under it. */}
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-8 pb-8 pt-5"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets>
        <View className="px-4">{info}</View>
        {diff}
      </ScrollView>
      {actions('bar')}
    </View>
  );
}
