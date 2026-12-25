import { ReviewErrorBoundary } from '@/components/common/error-view';
import { NotFoundView } from '@/components/common/not-found-view';
import { firstReview, shiftReview, useShift, type ReviewMode } from '@/components/game/progress';
import { ReviewFlow } from '@/components/review/review-flow';
import { Main } from '@/components/shell/main';
import { Skeleton } from '@/components/ui/skeleton';
import { CASES, getCase } from '@/lib/game/cases';
import { onCallState } from '@/lib/game/oncall';
import type { Review } from '@/lib/game/stats';
import { useGame } from '@/lib/game/store';
import { useLocalSearchParams } from 'expo-router';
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
  const params = useLocalSearchParams<{ id: string; mode?: string; pos?: string; retry?: string; run?: string }>();
  const hydrated = useGame((s) => s.hydrated);
  const reviews = useGame((s) => s.reviews);
  const run = useGame((s) => s.onCall.run);
  const shift = useShift();
  const item = getCase(String(params.id ?? ''));
  const asked = params.retry === '1';

  // Decide the mode once per link. A shift link only stays a shift if the case is in today's shift;
  // an on-call link only if it belongs to the current run. Anything else is practice. A first attempt earns
  // points whatever the link says, so a retry link is a retry only for a case that was reviewed before.
  const key = `${params.id}|${params.mode}|${asked}|${params.run ?? ''}`;
  const [resolved, setResolved] = React.useState<Resolved | null>(null);

  React.useEffect(() => {
    if (!hydrated || !item || resolved?.key === key) return;
    const first = firstReview(reviews, item.id);
    const retry = asked && first !== null;
    const idx = shift.entries.findIndex((e) => e.case.id === item.id);

    if (params.mode === 'oncall' && run && params.run === run.id && !retry) {
      const runReviews = reviews.filter((r) => r.mode === 'oncall' && r.run === run.id);
      const doneAt = runReviews.findIndex((r) => r.caseId === item.id);
      const state = onCallState(run, reviews);
      if (doneAt >= 0 || (!state.over && run.order.includes(item.id))) {
        const pos = doneAt >= 0 ? doneAt + 1 : state.handled + 1;
        setResolved({ key, mode: 'oncall', pos, total: 0, shiftDay: null, run: run.id, retry, existing: doneAt >= 0 ? runReviews[doneAt] : null });
        return;
      }
    }

    if (params.mode === 'shift' && idx >= 0 && !retry) {
      setResolved({ key, mode: 'shift', pos: idx + 1, total: shift.total, shiftDay: shift.day, run: null, retry, existing: shiftReview(reviews, item.id, shift.day) });
      return;
    }

    setResolved({ key, mode: 'practice', pos: null, total: 0, shiftDay: null, run: null, retry, existing: retry ? null : first });
  }, [hydrated, item, reviews, resolved, params.mode, params.run, asked, key, shift, run]);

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
