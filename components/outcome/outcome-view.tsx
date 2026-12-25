import { DiffView } from '@/components/diff/diff-view';
import type { LineNote } from '@/components/diff/line-note';
import { formatDay } from '@/components/game/dates';
import type { Moments } from '@/components/game/moments';
import type { FlowMode } from '@/components/game/progress';
import { VERDICT } from '@/components/game/verdict-meta';
import { useHaptics } from '@/components/hooks/use-haptics';
import { useLayout } from '@/components/hooks/use-layout';
import { moveFocusTo, useMoveFocus } from '@/components/hooks/use-move-focus';
import { useOnTop } from '@/components/hooks/use-title-focus';
import { Main } from '@/components/shell/main';
import { aroundBars, BetweenBars } from '@/components/review/bars-screen';
import { TeammateReaction } from '@/components/team/teammate-reaction';
import { Badge } from '@/components/ui/badge';
import { FOCUS_RING_INSET } from '@/components/ui/focus-ring';
import { Text } from '@/components/ui/text';
import { CATEGORY_LABELS } from '@/lib/game/cases';
import type { Review } from '@/lib/game/stats';
import type { GameCase } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import * as React from 'react';
import { ScrollView, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { CommendationNotice } from './commendation-notice';
import { caseLinks, caseTimeline } from './history';
import { PagerAlert } from './pager-alert';
import { PointsBreakdown } from './points-breakdown';
import { RankUp } from './rank-up';
import { FixQuote, Lesson, LinkList, Prose, Section } from './sections';
import { historyDays, TimeVsHistory } from './time-vs-history';
import { Timeline } from './timeline';
import { TITLE_ENTRANCE_MS, VerdictHero } from './verdict-hero';

interface OutcomeViewProps {
  item: GameCase;
  review: Review;
  mode: FlowMode;
  /** just decided: play the moment (haptics, pager). False when resuming. */
  fresh: boolean;
  /** rank-up and commendations this review earned; null when resuming */
  moments: Moments | null;
  /** false for repeat attempts, which earn nothing */
  counted: boolean;
  /** the page was answered somewhere else, such as another tab, while it was open here */
  elsewhere?: boolean;
  /** the bar at the bottom scrolls with the page */
  low: boolean;
  comment?: string;
  actions: React.ReactNode;
  bottomInset: number;
}

const YOURS_LABEL: Record<Review['verdict'], string> = {
  caught: 'You blocked here',
  close: 'You blocked here, close',
  'wrong-line': 'You blocked here',
  'got-through': '',
  'clean-approve': '',
  'false-alarm': 'You blocked here',
};

/** One label per run of adjacent fault lines, under the last one; the rest stay pinned but unlabelled. Each says it. */
function faultNotes(answer: GameCase['answer']): LineNote[] {
  const sorted = [...answer].sort((a, b) => a.path.localeCompare(b.path) || a.side.localeCompare(b.side) || a.line - b.line);
  return sorted.map((ref, i) => {
    const next = sorted[i + 1];
    const prev = sorted[i - 1];
    const continues = !!next && next.path === ref.path && next.side === ref.side && next.line === ref.line + 1;
    const inRun = continues || (!!prev && prev.path === ref.path && prev.side === ref.side && prev.line === ref.line - 1);
    return {
      ref,
      tone: 'fault',
      label: continues ? '' : inRun ? 'The lines that broke' : 'The line that broke',
      spoken: inRun ? 'one of the lines that broke' : 'the line that broke',
    };
  });
}

/** "What actually happened": verdict first, then the real history, the fix and the lesson. */
export function OutcomeView({ item, review, mode, fresh, moments, counted, elsewhere, low, comment, actions, bottomInset }: OutcomeViewProps) {
  const { wide } = useLayout();
  const haptic = useHaptics();
  const meta = VERDICT[review.verdict];
  // Called here and not in the hero, which is drawn anew when a window gets wide or narrow.
  const reduced = useReducedMotion();
  const onTop = useOnTop();
  const titleRef = useMoveFocus({
    // Again when the player comes back from the You page, which a medal opens over this one.
    when: onTop,
    entrance: reduced ? 0 : TITLE_ENTRANCE_MS,
    say: fresh ? `${meta.title}. ${meta.line}` : undefined,
  });

  React.useEffect(() => {
    if (!fresh) return;
    haptic(meta.tone === 'good' ? 'success' : meta.tone === 'warn' ? 'warning' : 'error');
  }, [fresh, haptic, meta.tone]);

  const notes = React.useMemo((): LineNote[] => {
    const list = faultNotes(item.answer);
    if (review.decision.type === 'request-changes') {
      list.push({ ref: review.decision.at, tone: 'yours', label: YOURS_LABEL[review.verdict] });
    }
    return list;
  }, [item, review]);

  const out = item.outcome;
  const uncountedLabel =
    mode === 'tutorial' ? 'Tutorial, no points' : mode === 'practice' ? 'Practice retry, no points' : 'Seen before, no points';
  const days = historyDays(item, review);
  const paged = fresh && review.verdict === 'got-through' && out.type !== 'held';
  // Kept here, as the notices are drawn anew when a window gets wide or narrow.
  const [dismissed, setDismissed] = React.useState({ page: false, commendation: false });
  const [promotionOpen, setPromotionOpen] = React.useState(false);
  const dismiss = (notice: keyof typeof dismissed) => {
    setDismissed((d) => ({ ...d, [notice]: true }));
    moveFocusTo(titleRef);
  };
  const story = (
    <View className="gap-8">
      <View className="gap-5">
        <VerdictHero
          verdict={review.verdict}
          points={review.points}
          counted={counted}
          uncountedLabel={uncountedLabel}
          fresh={fresh}
          titleRef={titleRef}
        />
        {paged && !dismissed.page ? <PagerAlert repo={item.repo} days={out.daysLive} onDismiss={() => dismiss('page')} /> : null}
        {moments?.rankUp ? <RankUp rank={moments.rankUp} open={promotionOpen} onOpenChange={setPromotionOpen} /> : null}
        {moments?.earned.length && !dismissed.commendation ? (
          <CommendationNotice items={moments.earned} onDismiss={() => dismiss('commendation')} />
        ) : null}
        {elsewhere ? (
          <Text className="text-muted-foreground text-sm leading-5">
            You had already answered this case elsewhere. Only the first answer is saved, and this is it.
          </Text>
        ) : null}
        {days !== null && review.seconds !== null ? (
          <TimeVsHistory seconds={review.seconds} days={days} play={fresh} />
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          <Badge variant="outline">
            <Text>
              {out.type === 'held'
                ? `Not reverted as of ${formatDay(out.checked, { year: true })}`
                : out.type === 'revert'
                  ? 'Reverted'
                  : 'Hotfixed'}
            </Text>
          </Badge>
          {item.category ? (
            <Badge variant="muted">
              <Text>{CATEGORY_LABELS[item.category]}</Text>
            </Badge>
          ) : null}
        </View>
        {comment ? (
          <Text className="text-muted-foreground text-sm leading-5">
            Your comment: <Text className="text-foreground text-sm">“{comment}”</Text>
          </Text>
        ) : null}
        <TeammateReaction verdict={review.verdict} seed={`${review.caseId}:${review.at}`} delay={fresh ? 700 : 0} />
      </View>

      <Section title="Timeline">
        <Timeline items={caseTimeline(item)} />
      </Section>

      {out.type !== 'held' ? (
        <FixQuote quote={out.quote} source={`From the ${out.type === 'revert' ? 'revert' : 'fix'} commit message, ${out.fix.sha.slice(0, 7)}`} />
      ) : null}

      <Section title="What happened">
        <Prose>{item.happened}</Prose>
      </Section>
      <Section title={item.kind === 'bug' ? 'Why it broke' : 'Why it was fine'}>
        <Prose>{item.why}</Prose>
      </Section>
      <Lesson text={item.lesson} />
    </View>
  );

  const diffs = (
    <View className="gap-8">
      <Section title={item.kind === 'bug' ? 'Where it was' : 'The change'}>
        <View className={wide ? '' : '-mx-4'}>
          <DiffView files={item.files} idPrefix="o" wrap={!wide} bothGutters={wide} notes={notes} bleed={!wide} />
        </View>
      </Section>
      {out.type !== 'held' ? (
        <Section title={out.type === 'revert' ? 'The revert' : 'The fix'}>
          <Text className="text-muted-foreground -mt-1 font-mono text-xs leading-[18px]">{out.fix.subject}</Text>
          <View className={wide ? '' : '-mx-4'}>
          <DiffView files={out.files} idPrefix="f" wrap={!wide} bothGutters={wide} bleed={!wide} />
        </View>
        </Section>
      ) : null}
    </View>
  );

  const tail = (
    <View className="gap-8">
      <Section title="Points">
        <PointsBreakdown item={item} review={review} counted={counted} uncountedLabel={uncountedLabel} />
      </Section>
      <Section title="Sources">
        <LinkList links={caseLinks(item)} />
      </Section>
    </View>
  );

  if (wide) {
    return (
      <Main className="flex-1 flex-row">
        <View className="border-border w-[440px] border-r">
          <ScrollView className={cn('flex-1', FOCUS_RING_INSET)} contentContainerClassName="gap-8 px-8 pb-10 pt-8">
            {story}
            {tail}
          </ScrollView>
          <View className="border-border border-t px-8 py-4">{actions}</View>
        </View>
        <ScrollView className={cn('flex-1', FOCUS_RING_INSET)} contentContainerClassName="px-8 pb-10 pt-8">
          {diffs}
        </ScrollView>
      </Main>
    );
  }

  return (
    <Main className={aroundBars(low)}>
      <BetweenBars className="flex-1" contentContainerClassName="gap-8 px-4 pb-10 pt-6">
        {story}
        {diffs}
        {tail}
      </BetweenBars>
      <View className="border-border bg-background border-t px-4 pt-3" style={{ paddingBottom: bottomInset + 12 }}>
        {actions}
      </View>
    </Main>
  );
}
