import type { Difficulty, GameCase, LineRef } from './types';

export type Verdict =
  | 'caught'
  | 'close'
  | 'wrong-line'
  | 'got-through'
  | 'clean-approve'
  | 'false-alarm';

export type Decision =
  | { type: 'approve' }
  | { type: 'request-changes'; at: LineRef };

const BASE_POINTS: Record<Verdict, number> = {
  caught: 100,
  close: 60,
  'wrong-line': 20,
  'got-through': 0,
  'clean-approve': 100,
  'false-alarm': 0,
};

const DIFFICULTY_MULTIPLIER: Record<Difficulty, number> = {
  1: 1,
  2: 1.5,
  3: 2,
};

const HINT_MULTIPLIER = 0.7;
const DIAGNOSIS_BONUS = 50;

function sameLine(a: LineRef, b: LineRef): boolean {
  return a.path === b.path && a.side === b.side && a.line === b.line;
}

export function judge(c: GameCase, d: Decision): Verdict {
  if (c.kind === 'clean') {
    return d.type === 'approve' ? 'clean-approve' : 'false-alarm';
  }
  if (d.type === 'approve') {
    return 'got-through';
  }
  if (c.answer.some((ref) => sameLine(ref, d.at))) {
    return 'caught';
  }
  if (c.near.some((ref) => sameLine(ref, d.at))) {
    return 'close';
  }
  return 'wrong-line';
}

/** The diagnosis question is only asked after a hit, so its bonus counts for no other verdict. */
export function points(
  c: GameCase,
  v: Verdict,
  o: { hintUsed: boolean; diagnosisCorrect: boolean | null },
): number {
  const base = BASE_POINTS[v] * DIFFICULTY_MULTIPLIER[c.difficulty];
  const afterHint = o.hintUsed ? base * HINT_MULTIPLIER : base;
  const asked = v === 'caught' || v === 'close';
  const bonus = asked && o.diagnosisCorrect === true ? DIAGNOSIS_BONUS : 0;
  return Math.round(afterHint + bonus);
}

export function isGood(v: Verdict): boolean {
  return v === 'caught' || v === 'close' || v === 'clean-approve';
}
