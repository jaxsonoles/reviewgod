import { clearSession, session } from '@/components/review/attempt-memory';
import { CASES } from '@/lib/game/cases';
import { onCallState, runReviewsFor, type OnCallRun } from '@/lib/game/oncall';
import type { Review } from '@/lib/game/stats';

// The number of a run is the moment it started, so it must not be in an address: the host sees those. The address of
// an on-call page only says "on call", and the run comes from the save. A new run can start while a page of the last
// one is still open, in another tab or further back in the history. So each tab remembers which run it opened a case
// in, or the old page would turn into one of the new run on its next reload.

const PREFIX = 'got-through-oncall:';
const memory = new Map<string, string>();

/** The run this tab last opened the case in, or null. Lasts as long as the tab on web, and as the app on a phone. */
export function openedRun(caseId: string): string | null {
  const hit = memory.get(caseId);
  if (hit !== undefined) return hit;
  try {
    return session()?.getItem(PREFIX + caseId) ?? null;
  } catch {
    return null;
  }
}

/** Call before going to a page of a run. */
export function rememberRun(caseId: string, runId: string): void {
  memory.set(caseId, runId);
  try {
    session()?.setItem(PREFIX + caseId, runId);
  } catch {
    // Storage full or blocked. After a reload the page is found if it is the next one of the run.
  }
}

/** `keepStored` forgets only what this page has in memory, and leaves what the tab has stored. */
export function clearRuns({ keepStored = false } = {}): void {
  memory.clear();
  if (!keepStored) clearSession(PREFIX);
}

export interface RunPage {
  /** its place in the run, from 1 */
  pos: number;
  /** the answer given in this run, if there is one */
  existing: Review | null;
}

/**
 * The page of the current run that an on-call address stands for, or null if it is not one. `opened` is the run this
 * tab opened the case in. Without it, as in a new tab or from a bookmark, only the page the run is waiting at counts:
 * every case is somewhere in the order of a run, so an old address would open a page of any run.
 */
export function runPage(
  caseId: string,
  run: OnCallRun,
  reviews: Review[],
  opened: string | null,
  defer?: ReadonlySet<string>
): RunPage | null {
  const answered = runReviewsFor(run.id, reviews);
  const at = answered.findIndex((r) => r.caseId === caseId);
  if (at >= 0) return { pos: at + 1, existing: answered[at] };

  const state = onCallState(run, reviews, CASES, defer);
  if (state.over || !run.order.includes(caseId)) return null;
  // The next page is not the same while today's shift is open, and the address may come from before or after.
  const mine = opened === null ? caseId === state.nextId || caseId === onCallState(run, reviews).nextId : opened === run.id;
  return mine ? { pos: state.handled + 1, existing: null } : null;
}
