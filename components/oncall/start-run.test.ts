/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { CASES } from '@/lib/game/cases';
import { LAUNCH_DAY } from '@/lib/game/daily';
import { ERROR_BUDGET, onCallState } from '@/lib/game/oncall';
import type { Review } from '@/lib/game/stats';
import { createSafePersistStorage, useGame } from '@/lib/game/store';
import { mockExpoRouter, mockReactNative, resetRouterCalls, routerCalls } from '../test-mocks';

mockReactNative();
mockExpoRouter();
const { continueRun, startRun } = await import('./start-run');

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

  beforeEach(() => {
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

  it('starts a new run and pushes the first page route with the run id', () => {
    startRun();

    const run = useGame.getState().onCall.run;
    expect(run).not.toBeNull();
    expect(routerCalls).toEqual([
      {
        method: 'push',
        target: {
          pathname: '/review/[id]',
          params: { id: run!.order[0], mode: 'oncall', run: run!.id },
        },
      },
    ]);
  });

  it('finishes an active run into best before starting a replacement run', () => {
    startRun();
    const firstRun = useGame.getState().onCall.run!;
    useGame.getState().addReview(makeOnCallReview(firstRun.order[0], firstRun.id, 'caught', 150));
    useGame.getState().addReview(makeOnCallReview(firstRun.order[1], firstRun.id, 'clean-approve', 100));
    resetRouterCalls();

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
          params: { id: secondRun!.order[0], mode: 'oncall', run: secondRun!.id },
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

    continueRun();

    const expectedNext = onCallState(run, useGame.getState().reviews).nextId;
    expect(expectedNext).toBe(run.order[1]);
    expect(routerCalls).toEqual([
      {
        method: 'push',
        target: {
          pathname: '/review/[id]',
          params: { id: run.order[1], mode: 'oncall', run: run.id },
        },
      },
    ]);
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

    continueRun();
    expect(routerCalls).toEqual([]);
  });
});
