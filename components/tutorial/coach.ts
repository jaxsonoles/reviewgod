import type { Verdict } from '@/lib/game/scoring';

/** The coach marks of the guided first review, in order. */
export const COACH_STEPS = ['description', 'colours', 'pick', 'decide', 'diagnose', 'outcome'] as const;
export type CoachStep = (typeof COACH_STEPS)[number];

/** Steps the player reads and moves on from with Next. The others wait for something in the review itself. */
const READ_STEPS = 2;

/**
 * Which coach mark to show. The first two are always read, even by a player who taps a line early, since
 * they say what can be tapped. A review that is already decided is past all of them.
 */
export function coachStep(phase: 'review' | 'diagnose' | 'outcome', read: number, selected: boolean): CoachStep {
  if (phase !== 'review') return phase;
  if (read < READ_STEPS) return COACH_STEPS[read];
  return selected ? 'decide' : 'pick';
}

export function hasNext(step: CoachStep): boolean {
  return COACH_STEPS.indexOf(step) < READ_STEPS;
}

const TEXT: Record<Exclude<CoachStep, 'outcome'>, string> = {
  description: 'Start with the description. It says what the change is meant to do. Your job is to check that the code does it.',
  colours:
    'Green lines with a plus (+) were added. Red lines with a minus (-) were removed, and you can pick those too: taking a line out can break things. This change has no removed lines.',
  pick: 'Pick the line you think is wrong. If nothing is wrong, Approve is the right answer. In a counted review, asking a teammate costs 30% of the points.',
  decide:
    'Press Request changes to block the change on this line, or pick another line. If you now think nothing is wrong, press Approve.',
  diagnose:
    'Blocking the right line, or one close to it, leads to one more question. In a counted review the right answer adds 50 points.',
};

/** The tutorial case is a bug, so the two clean verdicts cannot come up. */
const RESULT: Partial<Record<Verdict, string>> = {
  caught: 'You blocked the exact line, which earns the most points.',
  close: 'Close means you blocked a line right by the mistake. It earns less than the exact line.',
  'wrong-line': 'You blocked the change, but on another line. That earns a few points.',
  'got-through': 'You approved it and the bug got in. In a counted review that lowers your uptime.',
};

export function coachText(step: CoachStep, verdict: Verdict | null): string {
  if (step !== 'outcome') return TEXT[step];
  const result = verdict ? RESULT[verdict] : undefined;
  return [result, 'Below is what really happened, with the real dates and the real fix. Nothing in this tutorial was saved.']
    .filter(Boolean)
    .join(' ');
}
