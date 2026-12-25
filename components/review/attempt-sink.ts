import { NO_MOMENTS, recordReview, type Recorded } from '@/components/game/moments';
import type { FlowMode } from '@/components/game/progress';
import type { Review } from '@/lib/game/stats';
import { forgetAttempt, NEW_ATTEMPT, recallAttempt, rememberAttempt, type Attempt } from './attempt-memory';

/** Everything a review keeps: the clock and hint while it is open, and the review itself once it is decided. */
export interface AttemptSink {
  recall: (key: string) => Attempt;
  remember: (key: string, patch: Partial<Attempt>) => void;
  forget: (key: string) => void;
  record: (review: Review) => Recorded;
}

const KEEP: AttemptSink = {
  recall: recallAttempt,
  remember: rememberAttempt,
  forget: forgetAttempt,
  record: recordReview,
};

const DISCARD: AttemptSink = {
  recall: () => NEW_ATTEMPT,
  remember: () => {},
  forget: () => {},
  record: (review) => ({ review, moments: NO_MOMENTS, added: true }),
};

/** The tutorial keeps nothing, so its case is still a first attempt when the player meets it in Practice. */
export function attemptSink(mode: FlowMode): AttemptSink {
  return mode === 'tutorial' ? DISCARD : KEEP;
}
