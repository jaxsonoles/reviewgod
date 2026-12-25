/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import type { Verdict } from '@/lib/game/scoring';
import { COACH_STEPS, coachStep, coachText, hasNext, type CoachStep } from './coach';

describe('coachStep and hasNext (edge cases)', () => {
  it('returns diagnose or outcome directly regardless of read count or line selection', () => {
    for (const read of [0, 1, 2, 10]) {
      for (const selected of [false, true]) {
        expect(coachStep('diagnose', read, selected)).toBe('diagnose');
        expect(coachStep('outcome', read, selected)).toBe('outcome');
      }
    }
  });

  it('stays on pick or decide for any read count at or above 2', () => {
    for (const read of [2, 3, 50]) {
      expect(coachStep('review', read, false)).toBe('pick');
      expect(coachStep('review', read, true)).toBe('decide');
    }
  });

  it('marks only the first two reading steps as having a Next button', () => {
    expect(COACH_STEPS.filter(hasNext)).toEqual(['description', 'colours']);
    expect(COACH_STEPS.filter((s) => !hasNext(s))).toEqual(['pick', 'decide', 'diagnose', 'outcome']);
  });
});

describe('coachText', () => {
  it('returns distinct non-empty guidance for every pre-outcome step independent of verdict', () => {
    const preOutcome: Exclude<CoachStep, 'outcome'>[] = ['description', 'colours', 'pick', 'decide', 'diagnose'];
    const texts = preOutcome.map((step) => coachText(step, null));
    expect(new Set(texts).size).toBe(preOutcome.length);
    for (const step of preOutcome) {
      expect(coachText(step, null).trim().length).toBeGreaterThan(0);
      expect(coachText(step, 'caught')).toBe(coachText(step, null));
    }
  });

  it('gives distinct verdict-specific outcome copy for each bug verdict and always states nothing was saved', () => {
    const bugVerdicts: Verdict[] = ['caught', 'close', 'wrong-line', 'got-through'];
    const outputs = bugVerdicts.map((v) => coachText('outcome', v));
    expect(new Set(outputs).size).toBe(bugVerdicts.length);
    for (const text of outputs) {
      expect(text).toContain('Nothing in this tutorial was saved.');
      expect(text).not.toContain('undefined');
      expect(text.startsWith(' ')).toBe(false);
    }
  });

  it('falls back cleanly to the closing sentence when outcome verdict is null or a clean verdict', () => {
    const fallback = 'Below is what really happened, with the real dates and the real fix. Nothing in this tutorial was saved.';
    expect(coachText('outcome', null)).toBe(fallback);
    expect(coachText('outcome', 'clean-approve')).toBe(fallback);
    expect(coachText('outcome', 'false-alarm')).toBe(fallback);
  });
});
