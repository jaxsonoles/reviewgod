/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { CASES } from '@/lib/game/cases';
import { LAUNCH_DAY } from '@/lib/game/daily';
import type { Review } from '@/lib/game/stats';
import { reportSaveProblem } from '@/lib/game/save-status';
import { createGameStore, createSafePersistStorage, exportSave, readExport, useGame, type PersistedGameState } from '@/lib/game/store';
import { mockReactNative, resetPlatformMock } from '../test-mocks';

mockReactNative();
const { clearNotesOnReset, useFreshStarts } = await import('./fresh-start');
const { openedRun, rememberRun } = await import('../oncall/run-page');
const { NEW_ATTEMPT, recallAttempt, rememberAttempt } = await import('../review/attempt-memory');
const { noteCelebrated, wasCelebrated } = await import('../status/celebrate');

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const review = (at: number): Review => ({
  caseId: CASES[0].id,
  day: LAUNCH_DAY,
  mode: 'practice',
  at,
  seconds: 20,
  decision: { type: 'approve' },
  verdict: 'clean-approve',
  hintUsed: false,
  diagnosisCorrect: null,
  points: 100,
});

describe('the notes a tab keeps outside the save', () => {
  const saved = new Map<string, string>();
  const storage: StateStorage = {
    getItem: (name) => saved.get(name) ?? null,
    setItem: (name, value) => void saved.set(name, value),
    removeItem: (name) => void saved.delete(name),
  };
  const data = new Map<string, string>();
  const sessionStorage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };

  const makeNotes = () => {
    rememberAttempt('attempt-a', { ms: 9000, hintUsed: true });
    rememberAttempt('attempt-b', { ms: 4000 });
    rememberRun('case-a', 'run-1');
    noteCelebrated(LAUNCH_DAY);
  };
  const notes = () => ({
    attempts: [recallAttempt('attempt-a'), recallAttempt('attempt-b')],
    run: openedRun('case-a'),
    celebrated: wasCelebrated(LAUNCH_DAY),
    stored: [...data.keys()].filter((k) => /^got-through-(attempt|oncall):/.test(k)).length,
  });
  const NONE = { attempts: [NEW_ATTEMPT, NEW_ATTEMPT], run: null, celebrated: false, stored: 0 };
  const KEPT = {
    attempts: [
      { ms: 9000, hintUsed: true },
      { ms: 4000, hintUsed: false },
    ],
    run: 'run-1',
    celebrated: true,
    stored: 3,
  };

  /** Later than all that these tests have done before, as a reset would be. */
  const later = () => useGame.getState().replacedAt + 1_000_000;
  /** What the store does when it loads a save that another tab wrote. */
  const load = (save: Partial<PersistedGameState>) => useGame.setState(save);

  beforeEach(() => {
    resetPlatformMock();
    Object.assign(globalThis, { window: { sessionStorage } });
    saved.clear();
    useGame.persist.setOptions({ storage: createSafePersistStorage(storage) });
    useGame.setState({ hydrated: true, reviews: [], replacedAt: later() });
    data.set('someone-elses', 'key');
    makeNotes();
  });

  afterEach(async () => {
    useGame.getState().reset();
    await settle();
    data.clear();
    Reflect.deleteProperty(globalThis, 'window');
    useGame.persist.setOptions({ storage: createSafePersistStorage() });
  });

  it('go with a reset, and nothing else does', () => {
    const { count } = useFreshStarts.getState();
    expect(notes()).toEqual(KEPT);
    useGame.getState().reset();
    expect(notes()).toEqual(NONE);
    expect(data.get('someone-elses')).toBe('key');
    expect(useFreshStarts.getState().count).toBe(count + 1);
  });

  it('go with a reset that is asked for before the save has loaded', () => {
    useGame.setState({ hydrated: false });
    useGame.getState().reset();
    expect(notes()).toEqual(NONE);
  });

  it('go when another tab resets, also when that tab has played since', () => {
    load({ reviews: [], replacedAt: later() });
    expect(notes()).toEqual(NONE);

    makeNotes();
    const replacedAt = later();
    load({ reviews: [review(replacedAt + 1)], replacedAt });
    expect(notes()).toEqual(NONE);
  });

  it('stay for every other change of the save', () => {
    const { count } = useFreshStarts.getState();
    useGame.getState().addReview(review(useGame.getState().replacedAt + 1));
    useGame.getState().setSetting('theme', 'dark');
    load({ reviews: [], replacedAt: useGame.getState().replacedAt });
    expect(notes()).toEqual(KEPT);
    expect(useFreshStarts.getState().count).toBe(count);
  });

  it('stay when progress is imported, here or in another tab', () => {
    const { replacedAt } = useGame.getState();
    const file = readExport(exportSave({ ...useGame.getState(), reviews: [review(1000)] }));
    if (typeof file === 'string') throw new Error(file);
    useGame.getState().importSave(file);
    expect(useGame.getState().replacedAt).toBeGreaterThan(replacedAt);
    expect(notes()).toEqual(KEPT);

    load({ reviews: [review(1000)], replacedAt: later() });
    expect(notes()).toEqual(KEPT);
  });

  it('stay when a new save takes the place of a damaged one, even before the first review', () => {
    const { replacedAt } = useGame.getState();
    useGame.getState().startNewSave();
    expect(useGame.getState().replacedAt).toBeGreaterThan(replacedAt);
    expect(notes()).toEqual(KEPT);
  });

  describe('in a tab that cannot read the save at first', () => {
    const old = JSON.stringify({ state: { reviews: [], replacedAt: 5000 }, version: 3 });
    let text: string;
    let broken: boolean;

    /** A new tab, with a store of its own, whose first read has failed. */
    async function openTab() {
      data.clear();
      const store = createGameStore({
        getItem: () => {
          if (broken) throw new Error('blocked');
          return text;
        },
        setItem: (_, value) => void (text = value),
        removeItem: () => {},
      });
      clearNotesOnReset(store);
      await settle();
      expect(store.getState()).toMatchObject({ hydrated: true, replacedAt: 0 });
      makeNotes();
      return store;
    }

    afterEach(() => reportSaveProblem(null));

    it('stay when it can be read later and was reset long ago', async () => {
      [text, broken] = [old, true];
      const store = await openTab();
      broken = false;
      await store.persist.rehydrate();
      expect(store.getState().replacedAt).toBe(5000);
      expect(notes()).toEqual(KEPT);

      // From here on the tab knows the save, and a reset is a reset.
      store.getState().reset();
      expect(notes()).toEqual(NONE);
    });

    it('go with a reset in that tab', async () => {
      [text, broken] = ['{ damaged', false];
      const store = await openTab();
      store.getState().reset();
      expect(notes()).toEqual(NONE);
      await settle();
    });
  });
});
