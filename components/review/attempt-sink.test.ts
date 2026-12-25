/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { NO_MOMENTS } from '@/components/game/moments';
import type { ReviewMode } from '@/components/game/progress';
import { CASES } from '@/lib/game/cases';
import { LAUNCH_DAY } from '@/lib/game/daily';
import type { Review } from '@/lib/game/stats';
import { createSafePersistStorage, useGame } from '@/lib/game/store';
import { mockReactNative, resetPlatformMock } from '../test-mocks';

mockReactNative();
const { forgetAttempt, NEW_ATTEMPT, recallAttempt, rememberAttempt } = await import('./attempt-memory');
const { attemptSink } = await import('./attempt-sink');

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function makeStorage() {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    key: (i) => Array.from(data.keys())[i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
  return { data, storage };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    caseId: CASES[0].id,
    day: LAUNCH_DAY,
    mode: 'practice',
    at: 1000,
    seconds: 15,
    decision: { type: 'approve' },
    verdict: 'clean-approve',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 500,
    ...overrides,
  };
}

let keySeq = 0;
const usedKeys: string[] = [];
function freshKey(tag = 's'): string {
  const key = `attempt-sink-test:${tag}:${++keySeq}`;
  usedKeys.push(key);
  return key;
}

describe('attemptSink', () => {
  const persisted = new Map<string, string>();
  const stateStorage: StateStorage = {
    getItem: (name) => persisted.get(name) ?? null,
    setItem: (name, value) => void persisted.set(name, value),
    removeItem: (name) => void persisted.delete(name),
  };

  beforeEach(() => {
    resetPlatformMock();
    persisted.clear();
    useGame.persist.setOptions({ storage: createSafePersistStorage(stateStorage) });
    useGame.setState({
      reviews: [],
      packs: [],
      shift: null,
      earned: {},
      onCall: { run: null, best: null },
    });
    const { storage } = makeStorage();
    Object.assign(globalThis, { window: { sessionStorage: storage } });
  });

  afterEach(async () => {
    for (const k of usedKeys.splice(0)) forgetAttempt(k);
    useGame.setState({
      reviews: [],
      packs: [],
      shift: null,
      earned: {},
      onCall: { run: null, best: null },
    });
    await settle();
    Reflect.deleteProperty(globalThis, 'window');
    resetPlatformMock();
    useGame.persist.setOptions({ storage: createSafePersistStorage() });
  });

  it('discards attempts and reviews in tutorial mode without touching real attempts or the store', () => {
    const key = freshKey('tutorial');
    rememberAttempt(key, { ms: 9000, hintUsed: true });

    const sink = attemptSink('tutorial');
    // Recall ignores the real attempt and returns NEW_ATTEMPT.
    expect(sink.recall(key)).toEqual(NEW_ATTEMPT);
    // Remember and forget are no-ops and do not overwrite or delete the real attempt.
    sink.remember(key, { ms: 123, hintUsed: false });
    sink.forget(key);
    expect(recallAttempt(key)).toEqual({ ms: 9000, hintUsed: true });

    const review = makeReview({ points: 600 });
    const recorded = sink.record(review);
    expect(recorded).toEqual({ review, moments: NO_MOMENTS, added: true });
    expect(useGame.getState().reviews).toEqual([]);
  });

  it.each<ReviewMode>(['shift', 'practice', 'oncall'])(
    'persists attempts, clears them on forget, and records reviews with moments in %s mode',
    (mode) => {
      const key = freshKey(mode);
      const sink = attemptSink(mode);

      expect(sink.recall(key)).toEqual(NEW_ATTEMPT);
      sink.remember(key, { hintUsed: true });
      sink.remember(key, { ms: 3200 });
      expect(sink.recall(key)).toEqual({ ms: 3200, hintUsed: true });

      sink.forget(key);
      expect(sink.recall(key)).toEqual(NEW_ATTEMPT);

      const review = makeReview({
        mode,
        run: mode === 'oncall' ? 'run-1' : undefined,
        points: 500,
      });
      const recorded = sink.record(review);
      expect(useGame.getState().reviews).toEqual([recorded.review]);
      expect(recorded.moments.rankUp?.id).toBe('junior');
    },
  );
});
