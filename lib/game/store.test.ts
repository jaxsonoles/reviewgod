/// <reference types="bun" />
import { afterEach, describe, expect, it } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { CASES } from './cases';
import { dailyCases } from './daily';
import { stats, type Review } from './stats';
import { createSafePersistStorage, useGame } from './store';

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    caseId: 'case-1',
    day: '2026-12-16',
    mode: 'shift',
    at: 1000,
    seconds: null,
    decision: { type: 'approve' },
    verdict: 'clean-approve',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 100,
    ...overrides,
  };
}

function makeMemoryStorage(initial: Record<string, string> = {}): {
  map: Map<string, string>;
  raw: StateStorage;
} {
  const map = new Map<string, string>(Object.entries(initial));
  const raw: StateStorage = {
    getItem: async (name) => map.get(name) ?? null,
    setItem: async (name, value) => {
      map.set(name, value);
    },
    removeItem: async (name) => {
      map.delete(name);
    },
  };
  return { map, raw };
}

afterEach(() => {
  useGame.persist.setOptions({ storage: createSafePersistStorage() });
  useGame.setState({
    hydrated: true,
    reviews: [],
    settings: { haptics: true, theme: 'system', onboarded: false },
    shift: null,
    onCall: { run: null, best: null },
  });
});

describe('useGame store', () => {
  it('hydrates safely when window is undefined (SSR)', async () => {
    expect(typeof window).toBe('undefined');
    useGame.setState({ hydrated: false });
    await useGame.persist.rehydrate();
    expect(useGame.getState().hydrated).toBe(true);
    expect(useGame.getState().reviews).toEqual([]);
    expect(useGame.getState().shift).toBeNull();
    expect(useGame.getState().onCall).toEqual({ run: null, best: null });
    expect(useGame.getState().settings).toEqual({
      haptics: true,
      theme: 'system',
      onboarded: false,
    });
  });

  it('deduplicates reviews by caseId + mode + day, plus run for on-call reviews', () => {
    const r1 = makeReview({ caseId: 'c1', mode: 'shift', day: '2026-12-16', points: 100 });
    const dup = makeReview({ caseId: 'c1', mode: 'shift', day: '2026-12-16', points: 250 });
    const retryPractice = makeReview({ caseId: 'c1', mode: 'practice', day: '2026-12-16', points: 150 });
    const nextDayShift = makeReview({ caseId: 'c1', mode: 'shift', day: '2026-12-17', points: 150 });
    const onCall1 = makeReview({ caseId: 'c1', mode: 'oncall', day: '2026-12-16', run: 'run-1', points: 100 });
    const onCall1Dup = makeReview({ caseId: 'c1', mode: 'oncall', day: '2026-12-16', run: 'run-1', points: 200 });
    const onCall2 = makeReview({ caseId: 'c1', mode: 'oncall', day: '2026-12-16', run: 'run-2', points: 150 });

    useGame.getState().addReview(r1);
    useGame.getState().addReview(dup);
    useGame.getState().addReview(retryPractice);
    useGame.getState().addReview(nextDayShift);
    useGame.getState().addReview(onCall1);
    useGame.getState().addReview(onCall1Dup);
    useGame.getState().addReview(onCall2);

    const reviews = useGame.getState().reviews;
    expect(reviews).toHaveLength(5);
    expect(reviews[0].points).toBe(100);
    expect(reviews.filter((r) => r.mode === 'oncall').map((r) => r.run)).toEqual(['run-1', 'run-2']);
  });

  it('normalizes seconds and updates settings, shift, onCall, and reset', () => {
    useGame.getState().addReview(makeReview({ seconds: 42.6 }));
    expect(useGame.getState().reviews[0].seconds).toBe(43);

    useGame.getState().setSetting('haptics', false);
    useGame.getState().setSetting('theme', 'dark');
    useGame.getState().setSetting('onboarded', true);
    useGame.getState().openShift('2026-12-16');
    useGame.getState().startOnCall();

    expect(useGame.getState().settings).toEqual({
      haptics: false,
      theme: 'dark',
      onboarded: true,
    });
    expect(useGame.getState().shift?.day).toBe('2026-12-16');
    expect(useGame.getState().onCall.run).not.toBeNull();

    useGame.getState().reset();
    expect(useGame.getState().hydrated).toBe(true);
    expect(useGame.getState().reviews).toEqual([]);
    expect(useGame.getState().shift).toBeNull();
    expect(useGame.getState().onCall).toEqual({ run: null, best: null });
    expect(useGame.getState().settings).toEqual({
      haptics: true,
      theme: 'system',
      onboarded: false,
    });
  });

  it('saves today pack once with openShift and updates on a new day', () => {
    const customIds = CASES.slice(0, 5).map((c) => c.id);
    useGame.setState({ shift: { day: '2026-12-16', ids: customIds } });

    // Calling openShift again for the same day must not overwrite a valid saved pack
    useGame.getState().openShift('2026-12-16');
    expect(useGame.getState().shift).toEqual({ day: '2026-12-16', ids: customIds });

    // Opening a new day replaces it with that day's pack
    useGame.getState().openShift('2026-12-17');
    expect(useGame.getState().shift).toEqual({
      day: '2026-12-17',
      ids: dailyCases('2026-12-17').map((c) => c.id),
    });
  });

  it('files a shift page submitted after midnight under the day of its pack', () => {
    const ids = CASES.slice(0, 5).map((c) => c.id);
    useGame.setState({ shift: { day: '2026-12-16', ids } });
    for (const [i, id] of ids.entries()) {
      // the last page is opened at 23:59 and submitted at 00:01 the next day
      const day = i < 4 ? '2026-12-16' : '2026-12-17';
      useGame.getState().addReview(makeReview({ caseId: id, day, at: 1000 + i }));
    }
    // a shift review for a case outside the saved pack keeps its own day
    useGame.getState().addReview(makeReview({ caseId: 'not-in-pack', day: '2026-12-17', at: 2000 }));

    const days = useGame.getState().reviews.map((r) => [r.caseId, r.day]);
    expect(days).toEqual([
      ...ids.map((id) => [id, '2026-12-16']),
      ['not-in-pack', '2026-12-17'],
    ]);
    const today = stats(useGame.getState().reviews, '2026-12-17', CASES);
    expect(today.streak).toBe(1);
  });

  it('tracks on-call runs and best scores while keeping the finished run for summary', () => {
    useGame.getState().startOnCall();
    const run1 = useGame.getState().onCall.run!;
    expect(run1).not.toBeNull();
    expect(run1.order).toHaveLength(CASES.length);

    // Finishing with zero reviews leaves best null
    useGame.getState().finishOnCall();
    expect(useGame.getState().onCall.best).toBeNull();

    // Add 2 good reviews in run1
    useGame.getState().addReview(
      makeReview({ caseId: run1.order[0], mode: 'oncall', run: run1.id, verdict: 'caught', points: 100 }),
    );
    useGame.getState().addReview(
      makeReview({ caseId: run1.order[1], mode: 'oncall', run: run1.id, verdict: 'caught', points: 150 }),
    );
    useGame.getState().finishOnCall();

    expect(useGame.getState().onCall.best).toEqual({ good: 2, points: 250 });
    expect(useGame.getState().onCall.run?.id).toBe(run1.id);

    // Start run2: new run id, best preserved
    useGame.getState().startOnCall();
    const run2 = useGame.getState().onCall.run!;
    expect(run2.id).not.toBe(run1.id);
    expect(useGame.getState().onCall.best).toEqual({ good: 2, points: 250 });

    // Lower score does not overwrite best
    useGame.getState().addReview(
      makeReview({ caseId: run2.order[0], mode: 'oncall', run: run2.id, verdict: 'caught', points: 200 }),
    );
    useGame.getState().finishOnCall();
    expect(useGame.getState().onCall.best).toEqual({ good: 2, points: 250 });

    // Tie on good, higher points beats previous best
    useGame.getState().addReview(
      makeReview({ caseId: run2.order[1], mode: 'oncall', run: run2.id, verdict: 'caught', points: 150 }),
    );
    useGame.getState().finishOnCall();
    expect(useGame.getState().onCall.best).toEqual({ good: 2, points: 350 });
    expect(useGame.getState().onCall.run?.id).toBe(run2.id);
  });

  it('persists and rehydrates reviews, settings, shift, and onCall', async () => {
    const { raw, map } = makeMemoryStorage();
    useGame.persist.setOptions({ storage: createSafePersistStorage(raw) });

    useGame.getState().openShift('2026-12-16');
    useGame.getState().startOnCall();
    const run = useGame.getState().onCall.run!;
    useGame.getState().addReview(
      makeReview({ caseId: run.order[0], mode: 'oncall', run: run.id, seconds: 19, verdict: 'caught', points: 100 }),
    );
    useGame.getState().finishOnCall();
    useGame.getState().setSetting('theme', 'light');
    await Promise.resolve();
    const snapshot = map.get('got-through-game');
    expect(snapshot).toBeDefined();

    useGame.persist.setOptions({ storage: createSafePersistStorage() });
    useGame.setState({
      hydrated: false,
      reviews: [],
      settings: { haptics: true, theme: 'system', onboarded: false },
      shift: null,
      onCall: { run: null, best: null },
    });

    const reader = makeMemoryStorage({ 'got-through-game': snapshot! });
    useGame.persist.setOptions({ storage: createSafePersistStorage(reader.raw) });
    await useGame.persist.rehydrate();

    expect(useGame.getState().hydrated).toBe(true);
    expect(useGame.getState().reviews[0].seconds).toBe(19);
    expect(useGame.getState().reviews[0].run).toBe(run.id);
    expect(useGame.getState().settings.theme).toBe('light');
    expect(useGame.getState().shift?.day).toBe('2026-12-16');
    expect(useGame.getState().onCall).toEqual({
      run,
      best: { good: 1, points: 100 },
    });
  });

  it('migrates version 1 saves cleanly, treating missing seconds as null', async () => {
    const legacyReview: Omit<Review, 'seconds'> = {
      caseId: 'legacy-v1',
      day: '2026-12-16',
      mode: 'shift',
      at: 1000,
      decision: { type: 'approve' },
      verdict: 'clean-approve',
      hintUsed: false,
      diagnosisCorrect: null,
      points: 100,
    };
    const v1 = makeMemoryStorage({
      'got-through-game': JSON.stringify({
        version: 1,
        state: {
          reviews: [legacyReview],
          settings: { onboarded: true },
        },
      }),
    });

    useGame.setState({ hydrated: false });
    useGame.persist.setOptions({ storage: createSafePersistStorage(v1.raw) });
    await useGame.persist.rehydrate();

    expect(useGame.getState().hydrated).toBe(true);
    expect(useGame.getState().reviews).toEqual([{ ...legacyReview, seconds: null }]);
    expect(useGame.getState().shift).toBeNull();
    expect(useGame.getState().onCall).toEqual({ run: null, best: null });
    expect(useGame.getState().settings).toEqual({
      haptics: true,
      theme: 'system',
      onboarded: true,
    });
  });

  it('tolerates corrupt JSON and validates seconds, run, shift, and onCall fields', async () => {
    const corrupt = makeMemoryStorage({ 'got-through-game': '{not valid json' });
    useGame.setState({ hydrated: false });
    useGame.persist.setOptions({ storage: createSafePersistStorage(corrupt.raw) });
    await useGame.persist.rehydrate();
    expect(useGame.getState().hydrated).toBe(true);
    expect(useGame.getState().reviews).toEqual([]);

    const partial = makeMemoryStorage({
      'got-through-game': JSON.stringify({
        version: 2,
        state: {
          reviews: [
            makeReview({ caseId: 'ok-1', seconds: 14.8 }),
            makeReview({ caseId: 'neg-sec', seconds: -5 }),
            { ...makeReview({ caseId: 'bad-sec' }), seconds: 'fast' },
            { ...makeReview({ caseId: 'shift-stray-run' }), run: 'stray' },
            { ...makeReview({ caseId: 'oc-valid', mode: 'oncall' }), run: 'run-9', seconds: 0 },
            { ...makeReview({ caseId: 'oc-bad-run', mode: 'oncall' }), run: 123 },
            null,
            { caseId: '' },
            { caseId: 'bad', verdict: 'nope' },
          ],
          settings: { haptics: false, theme: 'invalid-theme' },
          shift: { day: 'not-a-day', ids: ['a'] },
          onCall: {
            run: { id: '', startedAt: 1, order: [] },
            best: { good: 3.4, points: 420.6 },
          },
        },
      }),
    });
    useGame.persist.setOptions({ storage: createSafePersistStorage() });
    useGame.setState({ hydrated: false });
    useGame.persist.setOptions({ storage: createSafePersistStorage(partial.raw) });
    await useGame.persist.rehydrate();

    expect(useGame.getState().hydrated).toBe(true);
    const reviews = useGame.getState().reviews;
    expect(reviews.map((r) => [r.caseId, r.seconds, r.run])).toEqual([
      ['ok-1', 15, undefined],
      ['neg-sec', null, undefined],
      ['bad-sec', null, undefined],
      ['shift-stray-run', null, undefined],
      ['oc-valid', 0, 'run-9'],
      ['oc-bad-run', null, undefined],
    ]);
    expect(useGame.getState().shift).toBeNull();
    expect(useGame.getState().onCall).toEqual({
      run: null,
      best: { good: 3, points: 421 },
    });
    expect(useGame.getState().settings).toEqual({
      haptics: false,
      theme: 'system',
      onboarded: false,
    });
  });

  it('still sets hydrated when storage throws or rejects', async () => {
    const failingRaw: StateStorage = {
      getItem: async () => {
        throw new Error('disk full');
      },
      setItem: async () => {
        throw new Error('disk full');
      },
      removeItem: async () => {
        throw new Error('disk full');
      },
    };
    useGame.setState({ hydrated: false });
    useGame.persist.setOptions({ storage: createSafePersistStorage(failingRaw) });
    await useGame.persist.rehydrate();
    expect(useGame.getState().hydrated).toBe(true);

    useGame.persist.setOptions({ storage: createSafePersistStorage() });
    useGame.setState({ hydrated: false });
    useGame.persist.setOptions({
      storage: {
        getItem: () => Promise.reject(new Error('storage offline')),
        setItem: () => Promise.reject(new Error('storage offline')),
        removeItem: () => Promise.reject(new Error('storage offline')),
      },
    });
    await useGame.persist.rehydrate();
    expect(useGame.getState().hydrated).toBe(true);
  });
});
