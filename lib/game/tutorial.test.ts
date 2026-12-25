/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import type { FlowMode } from '@/components/game/progress';
import { COACH_STEPS, coachStep, coachText, hasNext } from '@/components/tutorial/coach';
import { CASES, getCase, TUTORIAL_CASE_ID } from './cases';
import { addDays, dailyCases, LAUNCH_DAY } from './daily';
import { newRun } from './oncall';
import { judge, points, type Decision, type Verdict } from './scoring';
import { stats, type Review } from './stats';
import { createSafePersistStorage, useGame } from './store';

mock.module('react-native', () => ({ Platform: { OS: 'web' } }));
const { attemptSink } = await import('@/components/review/attempt-sink');

const item = getCase(TUTORIAL_CASE_ID)!;

describe('the tutorial case', () => {
  it('is an Easy bug that fits what the coach marks say about it', () => {
    expect(item.kind).toBe('bug');
    expect(item.difficulty).toBe(1);
    expect(item.diagnosis).not.toBeNull();
    // "This change has no removed lines."
    expect(item.files.reduce((n, f) => n + f.del, 0)).toBe(0);
  });

  it('is never in a daily pack, for two years from launch', () => {
    for (let d = 0; d < 730; d++) {
      expect(dailyCases(addDays(LAUNCH_DAY, d)).map((c) => c.id)).not.toContain(TUTORIAL_CASE_ID);
    }
  });

  it('is never in an on-call run, which still has every other case', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const { order } = newRun(seed, []);
      expect(order).not.toContain(TUTORIAL_CASE_ID);
      expect(new Set(order).size).toBe(CASES.length - 1);
    }
  });
});

describe('a tutorial attempt', () => {
  const saved = new Map<string, string>();
  const storage: StateStorage = {
    getItem: (name) => saved.get(name) ?? null,
    setItem: (name, value) => void saved.set(name, value),
    removeItem: (name) => void saved.delete(name),
  };
  const session = new Map<string, string>();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  const DECISIONS: [Verdict, Decision][] = [
    ['caught', { type: 'request-changes', at: item.answer[0] }],
    ['close', { type: 'request-changes', at: item.near[0] }],
    ['wrong-line', { type: 'request-changes', at: { ...item.answer[0], line: 316 } }],
    ['got-through', { type: 'approve' }],
  ];

  /** What the review screen does in `mode`, from opening the case to its outcome. */
  function play(mode: FlowMode, decision: Decision): Review {
    const sink = attemptSink(mode);
    const key = `${mode}|${item.id}`;
    sink.recall(key);
    sink.remember(key, { hintUsed: true });
    sink.remember(key, { ms: 5000 });
    expect(sink.recall(key).ms).toBe(mode === 'tutorial' ? 0 : 5000);
    const verdict = judge(item, decision);
    const hit = verdict === 'caught' || verdict === 'close';
    const outcome = { hintUsed: true, diagnosisCorrect: hit ? true : null };
    const { review, moments } = sink.record({
      caseId: item.id,
      day: LAUNCH_DAY,
      mode: 'practice',
      at: 1000,
      seconds: 5,
      decision,
      verdict,
      ...outcome,
      points: points(item, verdict, outcome),
    });
    if (mode === 'tutorial') expect(moments).toEqual({ rankUp: null, earned: [] });
    return review;
  }

  beforeEach(() => {
    saved.clear();
    session.clear();
    const sessionStorage = {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => session.set(key, value),
      removeItem: (key: string) => session.delete(key),
    };
    Object.assign(globalThis, { window: { sessionStorage } });
    useGame.persist.setOptions({ storage: createSafePersistStorage(storage) });
  });
  afterEach(async () => {
    useGame.setState({ reviews: [], earned: {} });
    await settle();
    Reflect.deleteProperty(globalThis, 'window');
    useGame.persist.setOptions({ storage: createSafePersistStorage() });
  });

  it.each(DECISIONS)('saves nothing when it ends as %s', async (verdict, decision) => {
    const before = JSON.stringify(useGame.getState());
    expect(play('tutorial', decision).verdict).toBe(verdict);
    await settle();
    expect(JSON.stringify(useGame.getState())).toBe(before);
    expect(saved.size).toBe(0);
    expect(session.size).toBe(0);
  });

  it('leaves the case as a first attempt for Practice', () => {
    play('tutorial', DECISIONS[3][1]);
    const real = play('practice', DECISIONS[0][1]);
    const { reviews } = useGame.getState();
    expect(reviews).toEqual([real]);
    const st = stats(reviews, LAUNCH_DAY);
    expect(st).toMatchObject({ reviewed: 1, caught: 1, uptime: 1, catchRate: 1, totalPoints: real.points });
    expect(real.points).toBeGreaterThan(0);
  });
});

describe('coachStep', () => {
  it('goes through every coach mark in order on a hit', () => {
    const seen = [
      coachStep('review', 0, false),
      coachStep('review', 1, false),
      coachStep('review', 2, false),
      coachStep('review', 2, true),
      coachStep('diagnose', 2, true),
      coachStep('outcome', 2, true),
    ];
    expect(seen).toEqual([...COACH_STEPS]);
    expect(seen.map(hasNext)).toEqual([true, true, false, false, false, false]);
  });

  it('still says what can be tapped to a player who taps a line first', () => {
    expect(coachStep('review', 1, true)).toBe('colours');
    expect(coachStep('review', 2, true)).toBe('decide');
  });

  it('follows a player who decides early or takes the comment back', () => {
    expect(coachStep('outcome', 0, false)).toBe('outcome');
    expect(coachStep('review', 2, false)).toBe('pick');
  });

  it('does not say before the decision that the case is a bug', () => {
    for (const step of COACH_STEPS.slice(0, 4)) expect(coachText(step, null)).not.toMatch(/\bbug\b|broke|mistake/i);
  });
});
