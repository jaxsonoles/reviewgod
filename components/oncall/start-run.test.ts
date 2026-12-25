/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { CASES, TUTORIAL_CASE_ID } from '@/lib/game/cases';
import { LAUNCH_DAY } from '@/lib/game/daily';
import { ERROR_BUDGET, onCallState, unplayedShiftIds } from '@/lib/game/oncall';
import type { Review } from '@/lib/game/stats';
import { createSafePersistStorage, useGame } from '@/lib/game/store';
import { failNextPush, mockExpoRouter, mockReactNative, resetRouterCalls, routerCalls } from '../test-mocks';

mockReactNative();
mockExpoRouter();
const { continueRun, startRun, useReadyToOpen } = await import('./start-run');
const { openedRun } = await import('./run-page');

/** The player is back on a screen with a button for on call. */
const comeBack = () => useReadyToOpen();

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function makeOnCallReview(caseId: string, run: string, verdict: Review['verdict'], points: number): Review {
  return {
    caseId,
    day: LAUNCH_DAY,
    mode: 'oncall',
    run,
    at: 1000,
    seconds: 20,
    decision: { type: 'approve' },
    verdict,
    hintUsed: false,
    diagnosisCorrect: null,
    points,
  };
}

describe('startRun and continueRun', () => {
  const saved = new Map<string, string>();
  const storage: StateStorage = {
    getItem: (name) => saved.get(name) ?? null,
    setItem: (name, value) => void saved.set(name, value),
    removeItem: (name) => void saved.delete(name),
  };

  const NOON = new Date(2026, 11, 16, 12, 0, 0).getTime();

  beforeEach(() => {
    // The clock stands still: nothing here may depend on time passing.
    setSystemTime(new Date(NOON));
    comeBack();
    saved.clear();
    resetRouterCalls();
    useGame.persist.setOptions({ storage: createSafePersistStorage(storage) });
    useGame.setState({
      reviews: [],
      packs: [],
      shift: null,
      earned: {},
      onCall: { run: null, best: null },
    });
  });

  afterEach(async () => {
    setSystemTime();
    resetRouterCalls();
    useGame.setState({
      reviews: [],
      packs: [],
      shift: null,
      earned: {},
      onCall: { run: null, best: null },
    });
    await settle();
    useGame.persist.setOptions({ storage: createSafePersistStorage() });
  });

  it('starts a new run and pushes the first page, which this tab remembers as one of the run', () => {
    startRun();

    const run = useGame.getState().onCall.run;
    expect(run).not.toBeNull();
    expect(routerCalls).toEqual([
      {
        method: 'push',
        target: {
          pathname: '/review/[id]',
          params: { id: run!.order[0], mode: 'oncall' },
        },
      },
    ]);
    expect(openedRun(run!.order[0])).toBe(run!.id);
  });

  it('finishes an active run into best before starting a replacement run', () => {
    startRun();
    const firstRun = useGame.getState().onCall.run!;
    useGame.getState().addReview(makeOnCallReview(firstRun.order[0], firstRun.id, 'caught', 150));
    useGame.getState().addReview(makeOnCallReview(firstRun.order[1], firstRun.id, 'clean-approve', 100));
    resetRouterCalls();
    comeBack();

    startRun();

    const { run: secondRun, best } = useGame.getState().onCall;
    expect(best).toEqual({ good: 2, points: 250 });
    expect(secondRun).not.toBeNull();
    expect(secondRun!.id).not.toBe(firstRun.id);
    expect(routerCalls).toEqual([
      {
        method: 'push',
        target: {
          pathname: '/review/[id]',
          params: { id: secondRun!.order[0], mode: 'oncall' },
        },
      },
    ]);
  });

  it('keeps an existing best intact when replacing a run that handled zero pages', () => {
    useGame.setState({
      onCall: {
        run: { id: 'empty-run', startedAt: 1000, order: CASES.slice(0, 5).map((c) => c.id) },
        best: { good: 4, points: 500 },
      },
    });

    startRun();

    expect(useGame.getState().onCall.best).toEqual({ good: 4, points: 500 });
    expect(useGame.getState().onCall.run!.id).not.toBe('empty-run');
  });

  it('continueRun navigates to the next unhandled page of the current run', () => {
    startRun();
    const run = useGame.getState().onCall.run!;
    useGame.getState().addReview(makeOnCallReview(run.order[0], run.id, 'caught', 100));
    resetRouterCalls();
    comeBack();

    continueRun();

    const expectedNext = onCallState(run, useGame.getState().reviews).nextId;
    expect(expectedNext).toBe(run.order[1]);
    expect(routerCalls).toEqual([
      {
        method: 'push',
        target: {
          pathname: '/review/[id]',
          params: { id: run.order[1], mode: 'oncall' },
        },
      },
    ]);
    expect(openedRun(run.order[1])).toBe(run.id);
  });

  it('continueRun does nothing when there is no active run or when the run has already ended', () => {
    // No active run
    continueRun();
    expect(routerCalls).toEqual([]);

    // Active run whose error budget is spent (nextId === null)
    startRun();
    const run = useGame.getState().onCall.run!;
    for (let i = 0; i < ERROR_BUDGET; i += 1) {
      useGame.getState().addReview(makeOnCallReview(run.order[i], run.id, 'got-through', 0));
    }
    resetRouterCalls();
    comeBack();

    continueRun();
    expect(routerCalls).toEqual([]);
  });

  it('startRun puts today’s unplayed shift cases at the end and never opens one first', () => {
    const today = LAUNCH_DAY;
    const shiftCaseIds = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID).slice(0, 5).map((c) => c.id);
    useGame.setState({ shift: { day: today, ids: shiftCaseIds }, packs: [{ day: today, ids: shiftCaseIds }] });

    startRun();

    const run = useGame.getState().onCall.run!;
    const pending = new Set(shiftCaseIds);
    expect(new Set(run.order.slice(-pending.size))).toEqual(pending);
    expect(routerCalls).toEqual([
      {
        method: 'push',
        target: {
          pathname: '/review/[id]',
          params: { id: run.order[0], mode: 'oncall' },
        },
      },
    ]);
    expect(pending.has(run.order[0])).toBe(false);
  });

  it('continueRun skips today’s unplayed shift cases on a carried-over run until today’s shift finishes', () => {
    const today = LAUNCH_DAY;
    const pool = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID).slice(0, 8).map((c) => c.id);
    const shiftCaseIds = pool.slice(0, 5);
    const nonShiftFirst = pool[5];
    // Simulate a run started yesterday whose order puts today's shift cases first
    useGame.setState({
      shift: { day: today, ids: shiftCaseIds },
      packs: [{ day: today, ids: shiftCaseIds }],
      onCall: { run: { id: 'run-yesterday', startedAt: 1000, order: pool }, best: null },
    });

    continueRun();
    expect(routerCalls).toEqual([
      {
        method: 'push',
        target: {
          pathname: '/review/[id]',
          params: { id: nonShiftFirst, mode: 'oncall' },
        },
      },
    ]);

    // Once today's shift is finished, continueRun resumes at pool[0]
    for (const caseId of shiftCaseIds) {
      useGame.getState().addReview({
        caseId,
        day: today,
        mode: 'shift',
        at: 2000,
        seconds: 15,
        decision: { type: 'approve' },
        verdict: 'clean-approve',
        hintUsed: false,
        diagnosisCorrect: null,
        points: 100,
      });
    }
    expect(unplayedShiftIds(today, useGame.getState().reviews, useGame.getState().shift, useGame.getState().packs).size).toBe(0);
    resetRouterCalls();
    comeBack();

    continueRun();
    expect(routerCalls).toEqual([
      {
        method: 'push',
        target: {
          pathname: '/review/[id]',
          params: { id: pool[0], mode: 'oncall' },
        },
      },
    ]);
  });

  it('ignores every further call while the first page is still opening, however late it is handled', () => {
    startRun();
    const firstRun = useGame.getState().onCall.run!;
    expect(routerCalls).toHaveLength(1);

    // At once, long after, and with the clock set back.
    for (const later of [0, 799, 800, 60_000, -5000]) {
      setSystemTime(new Date(NOON + later));
      startRun();
      continueRun();
    }
    expect(useGame.getState().onCall.run).toEqual(firstRun);
    expect(routerCalls).toHaveLength(1);
  });

  it('starts and continues again as soon as the player is back, even in the same moment', () => {
    startRun();
    const firstRun = useGame.getState().onCall.run!;

    comeBack();
    continueRun();
    expect(useGame.getState().onCall.run).toEqual(firstRun);
    expect(routerCalls).toHaveLength(2);

    comeBack();
    startRun();
    expect(useGame.getState().onCall.run!.id).not.toBe(firstRun.id);
    expect(routerCalls).toHaveLength(3);

    // Coming back allows one page, not two.
    startRun();
    continueRun();
    expect(routerCalls).toHaveLength(3);
  });

  it('can be tried again when the page could not be opened', () => {
    failNextPush(new Error('no navigator'));
    expect(() => startRun()).toThrow('no navigator');
    expect(routerCalls).toEqual([]);

    continueRun();
    expect(routerCalls).toHaveLength(1);
  });

  it('is not held up by a call that had no page to open', () => {
    continueRun();
    expect(routerCalls).toEqual([]);

    startRun();
    expect(routerCalls).toHaveLength(1);
  });
});
