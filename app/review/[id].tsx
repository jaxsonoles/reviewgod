import { ReviewErrorBoundary } from '@/components/common/error-view';
import { NotFoundView } from '@/components/common/not-found-view';
import { useFreshStarts } from '@/components/game/fresh-start';
import { pendingShiftIds } from '@/components/game/practice';
import { firstReview, shiftReview, useShift, type ReviewMode } from '@/components/game/progress';
import { openedRun, rememberRun, runPage } from '@/components/oncall/run-page';
import { ReviewFlow } from '@/components/review/review-flow';
import { Main } from '@/components/shell/main';
import { Skeleton } from '@/components/ui/skeleton';
import { CASES, getCase } from '@/lib/game/cases';
import type { Review } from '@/lib/game/stats';
import { useGame } from '@/lib/game/store';
import { useIsFocused, useLocalSearchParams, useNavigation } from 'expo-router';
import * as React from 'react';

export { ReviewErrorBoundary as ErrorBoundary };

export function generateStaticParams(): { id: string }[] {
  return CASES.map((c) => ({ id: c.id }));
}

interface Resolved {
  key: string;
  mode: ReviewMode;
  pos: number | null;
  total: number;
  shiftDay: string | null;
  run: string | null;
  retry: boolean;
  existing: Review | null;
}

export default function ReviewScreen() {
  const params = useLocalSearchParams<{ id: string; mode?: string; pos?: string; retry?: string; run?: string; day?: string }>();
  const navigation = useNavigation();
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const run = useGame((s) => s.onCall.run);
  const shift = useShift();
  // Taken over only while this screen is on top. Under another one it waits until the player comes back to it.
  const onTop = useIsFocused();
  const latest = useFreshStarts((s) => s.count);
  const [freshStarts, setFreshStarts] = React.useState(latest);
  if (onTop && freshStarts !== latest) setFreshStarts(latest);
  const item = getCase(String(params.id ?? ''));
  const asked = params.retry === '1';
  const asOf = params.day === undefined ? null : String(params.day);

  // Decide the mode once per link. A shift link only stays a shift if the case is in today's shift;
  // an on-call link only if it is a page of the current run. Anything else is practice. A first attempt earns
  // points whatever the link says, so a retry link is a retry only for a case that was reviewed before.
  // A reset, which can come from another tab, takes away what that was decided on, so the page starts over.
  const key = `${params.id}|${params.mode}|${asked}|${asOf}|${freshStarts}`;
  const [resolved, setResolved] = React.useState<Resolved | null>(null);

  // Older versions put the number of the run in the address, and it is still in histories and bookmarks. The entry in
  // the history is replaced by one without it. A page of the current run stays one, because the tab remembers it. Any
  // other is practice, and its new address says so: what the tab remembers belongs to the page of the current run,
  // which may be one step back.
  const oldRun = params.run === undefined ? null : String(params.run);
  React.useEffect(() => {
    if (!hydrated || oldRun === null) return;
    const current = oldRun === run?.id;
    if (item && current && params.mode === 'oncall') rememberRun(item.id, oldRun);
    const mode = params.mode === 'oncall' && !current ? 'practice' : params.mode;
    navigation.setParams({ mode, run: undefined } as never);
  }, [hydrated, item, params.mode, oldRun, run, navigation]);

  React.useEffect(() => {
    // An old address is decided once it has been replaced.
    if (!hydrated || !item || oldRun !== null || resolved?.key === key) return;
    const first = firstReview(reviews, item.id);
    const retry = asked && first !== null;
    const idx = shift.entries.findIndex((e) => e.case.id === item.id);

    if (params.mode === 'oncall' && run && !retry) {
      const page = runPage(item.id, run, reviews, openedRun(item.id), pendingShiftIds(shift));
      if (page) {
        rememberRun(item.id, run.id);
        setResolved({ key, mode: 'oncall', pos: page.pos, total: 0, shiftDay: null, run: run.id, retry, existing: page.existing });
        return;
      }
    }

    if (params.mode === 'shift' && idx >= 0 && !retry) {
      setResolved({ key, mode: 'shift', pos: idx + 1, total: shift.total, shiftDay: shift.day, run: null, retry, existing: shiftReview(reviews, item.id, shift.day) });
      return;
    }

    // A row of an older shift report opens the review made in that shift, which need not be the first one.
    const made = asOf === null ? first : (shiftReview(reviews, item.id, asOf) ?? first);
    setResolved({ key, mode: 'practice', pos: null, total: 0, shiftDay: null, run: null, retry, existing: retry ? null : made });
  }, [hydrated, item, reviews, resolved, params.mode, oldRun, asked, asOf, key, shift, run]);

  if (!item) {
    return (
      <NotFoundView
        title="No pull request here"
        body="We could not find that pull request. It may have been removed in a content update."
      />
    );
  }

  if (!resolved || resolved.key !== key) {
    return (
      <Main className="bg-background flex-1 gap-4 p-6" accessibilityLabel="Loading" aria-busy>
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-6 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="mt-6 h-64 w-full" />
      </Main>
    );
  }

  return (
    <ReviewFlow
      key={key}
      item={item}
      mode={resolved.mode}
      pos={resolved.pos}
      total={resolved.total}
      shiftDay={resolved.shiftDay}
      run={resolved.run}
      retry={resolved.retry}
      existing={resolved.existing}
    />
  );
}
