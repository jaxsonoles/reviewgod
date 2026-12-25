/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { CASES } from '@/lib/game/cases';
import { LAUNCH_DAY } from '@/lib/game/daily';
import type { Review } from '@/lib/game/stats';
import { reportSaveProblem } from '@/lib/game/save-status';
import {
  createGameStore,
  createSafePersistStorage,
  exportSave,
  readExport,
  saveOnLeave,
  syncTabs,
  useGame,
  type GameStore,
  type KeyedStorage,
  type PersistedGameState,
} from '@/lib/game/store';
import { mockPlatform, mockReactNative, resetPlatformMock } from '../test-mocks';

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

  it('stay for every other change of the save', () => {
    const { count } = useFreshStarts.getState();
    useGame.getState().addReview(review(useGame.getState().replacedAt + 1));
    useGame.getState().setSetting('theme', 'dark');
    expect(notes()).toEqual(KEPT);
    expect(useFreshStarts.getState().count).toBe(count);
  });

  it('stay when a new save takes the place of a damaged one, even before the first review', () => {
    const { replacedAt } = useGame.getState();
    useGame.getState().startNewSave();
    expect(useGame.getState().replacedAt).toBeGreaterThan(replacedAt);
    expect(notes()).toEqual(KEPT);
  });

  describe('with a storage that tabs share', () => {
    const NOON = new Date(2026, 11, 16, 12, 0, 0).getTime();
    const files = new Map<string, string>();
    const writes: string[] = [];
    let listeners: EventTarget[] = [];
    let broken = false;

    const shared: KeyedStorage = {
      getItem: async (name) => {
        if (broken) throw new Error('blocked');
        return files.get(name) ?? null;
      },
      setItem: async (name, value) => {
        files.set(name, value);
        writes.push(name);
        for (const target of listeners) target.dispatchEvent(Object.assign(new Event('storage'), { key: name }));
      },
      removeItem: async (name) => void files.delete(name),
      keys: () => [...files.keys()],
    };

    /** A tab that hears of what others store, unless it is `away`. */
    function openTab({ raw = shared, away = false } = {}) {
      const store = createGameStore(raw);
      const target = new EventTarget();
      syncTabs(store, target);
      if (!away) listeners.push(target);
      return store;
    }

    /** The tab whose notes these tests look at, with some notes. All the others only play. */
    async function openWatchedTab(options?: Parameters<typeof openTab>[0]) {
      const store = openTab(options);
      clearNotesOnReset(store);
      await settle();
      makeNotes();
      return store;
    }

    /** A tab with its notes watched that hears of nothing, and whose writes take longer than its first load. */
    function openSlowTab() {
      let finishLoad = () => {};
      const firstLoad = new Promise<void>((resolve) => (finishLoad = resolve));
      const setItem: KeyedStorage['setItem'] = (name, value) => firstLoad.then(() => shared.setItem(name, value));
      const store = openTab({ raw: { ...shared, setItem }, away: true });
      store.persist.onFinishHydration(finishLoad);
      clearNotesOnReset(store);
      return store;
    }

    /** What an export of these reviews gives when it is read back. */
    function exported(reviews: Review[]): PersistedGameState {
      const file = readExport(exportSave({ ...useGame.getState(), reviews }));
      if (typeof file === 'string') throw new Error(file);
      return file;
    }

    beforeEach(() => {
      data.clear();
      files.clear();
      listeners = [];
      broken = false;
      // The clock stands still: nothing here may depend on time passing.
      setSystemTime(new Date(NOON));
    });

    afterEach(async () => {
      await settle();
      reportSaveProblem(null);
      setSystemTime();
    });

    it('go when another tab resets, and only once', async () => {
      await openWatchedTab();
      const { count } = useFreshStarts.getState();
      const other = openTab();
      await settle();
      other.getState().reset();
      await settle();
      expect(notes()).toEqual(NONE);
      expect(useFreshStarts.getState().count).toBe(count + 1);
    });

    it('go once with a reset in the tab itself, and new ones stay', async () => {
      const tab = await openWatchedTab();
      const { count } = useFreshStarts.getState();
      tab.getState().reset();
      expect(notes()).toEqual(NONE);
      makeNotes();
      await settle();
      await tab.persist.rehydrate();
      expect(notes()).toEqual(KEPT);
      expect(useFreshStarts.getState().count).toBe(count + 1);
    });

    it('go on a phone, where there is only one app and no storage of a tab', async () => {
      mockPlatform.OS = 'ios';
      Reflect.deleteProperty(globalThis, 'window');
      const app = await openWatchedTab({ away: true });
      app.getState().importSave(exported([]));
      await settle();
      expect(notes()).toEqual({ ...KEPT, stored: 0 });
      app.getState().reset();
      expect(notes()).toEqual(NONE);
    });

    // An import of a device whose clock is ahead has no review from before the import, and neither has an empty one.
    for (const [what, reviews] of [
      ['of a device whose clock is ahead', [review(NOON + 5000)]],
      ['without reviews', []],
      ['of older reviews', [review(NOON - 5000)]],
    ] as const) {
      for (const where of ['this tab', 'another tab'] as const) {
        it(`stay when an export ${what} is imported in ${where}`, async () => {
          const tab = await openWatchedTab();
          tab.getState().addReview({ ...review(NOON - 1000), caseId: CASES[1].id });
          const other = openTab();
          await settle();
          const { count } = useFreshStarts.getState();
          (where === 'this tab' ? tab : other).getState().importSave(exported([...reviews]));
          await settle();
          expect(tab.getState().reviews).toEqual([...reviews]);
          expect(notes()).toEqual(KEPT);
          expect(useFreshStarts.getState().count).toBe(count);
        });
      }
    }

    // The reset is then later than all it replaces, and so later than the clock.
    for (const [what, ahead, away] of [
      ['in the future', 60_000, false],
      ['in the future', 60_000, true],
      ['of this very millisecond', 0, false],
    ] as const) {
      it(`go when another tab resets a save ${what} and plays at once${away ? ', while this one is away' : ''}`, async () => {
        const other = openTab();
        await settle();
        other.getState().addReview(review(NOON + ahead));
        await settle();
        const tab = await openWatchedTab({ away });
        other.getState().reset();
        other.getState().addReview({ ...review(NOON), caseId: CASES[1].id });
        await settle();
        if (away) await tab.persist.rehydrate();
        expect(tab.getState().reviews.map((r) => r.caseId)).toEqual([CASES[1].id]);
        expect(tab.getState().replacedAt).toBeGreaterThanOrEqual(NOON);
        expect(notes()).toEqual(NONE);
      });
    }

    it('go with a reset before the save has loaded, when the clock was set back since the last one', async () => {
      setSystemTime(new Date(NOON + 60_000));
      const first = await openWatchedTab({ away: true });
      first.getState().reset();
      await settle();
      makeNotes();

      setSystemTime(new Date(NOON));
      const reloaded = openTab({ away: true });
      clearNotesOnReset(reloaded);
      expect(reloaded.getState().hydrated).toBe(false);
      reloaded.getState().reset();
      await settle();
      expect(reloaded.getState().hydrated).toBe(true);
      expect(notes()).toEqual(NONE);
    });

    it('go only once with a reset before the save has loaded, when an earlier reset is still what is stored', async () => {
      openTab().getState().reset();
      await settle();
      const tab = openSlowTab();
      const { count } = useFreshStarts.getState();
      tab.getState().reset();
      makeNotes();
      await settle();
      await tab.persist.rehydrate();
      expect(notes()).toEqual(KEPT);
      expect(useFreshStarts.getState().count).toBe(count + 1);
    });

    it('go together with the save, never before it, when a tab reads in the middle of a reset', async () => {
      const other = openTab();
      await settle();
      other.getState().addReview(review(NOON));
      await settle();
      const played = new Map(files);
      writes.length = 0;
      other.getState().reset();
      await settle();
      const reset = new Map(files);
      // The writes of a reset one by one, and every way in which the reads of a load can fall between them.
      const [save, mark] = writes;
      expect(writes).toEqual(['got-through-game', 'got-through-game.reset']);
      const steps = [played, new Map([...played, [save, reset.get(save)!]]), reset];
      expect(reset).toEqual(new Map([...steps[1], [mark, reset.get(mark)!]]));
      for (const [first, second] of [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]]) {
        data.clear();
        const order = [steps[first], steps[second]];
        let reads = 0;
        const raw: KeyedStorage = {
          getItem: async (name) => (reads < 0 ? played : (order[reads++] ?? reset)).get(name) ?? null,
          setItem: async () => {},
          removeItem: async () => {},
        };
        reads = -1;
        const tab = await openWatchedTab({ raw, away: true });
        const seen: string[] = [];
        tab.subscribe((s) => seen.push(`${s.reviews.length} ${notes().run}`));
        reads = 0;
        await tab.persist.rehydrate();
        // The other tab has stored the mark by now, and this one hears of it.
        await tab.persist.rehydrate();
        expect(seen, `reads at ${first} and ${second}`).not.toContain('1 null');
        expect(notes()).toEqual(NONE);
      }
    });

    it('go when a page comes back that the browser had frozen during the reset', async () => {
      const page = new EventTarget();
      const tab = await openWatchedTab({ away: true });
      saveOnLeave(tab, page, new EventTarget());
      const other = openTab();
      await settle();
      page.dispatchEvent(new Event('pagehide'));
      other.getState().reset();
      await settle();
      expect(notes()).toEqual(KEPT);
      page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      await settle();
      expect(notes()).toEqual(NONE);
    });

    it('wait with a reset until the save can be read, or the pages would start over on the old progress', async () => {
      openTab().getState().reset();
      await settle();
      const tab = await openWatchedTab({ away: true });
      tab.getState().addReview(review(NOON + 1000));
      await settle();
      const other = openTab();
      await settle();
      other.getState().reset();
      await settle();
      const reset = files.get('got-through-game')!;
      files.set('got-through-game', '{ damaged');
      await tab.persist.rehydrate();
      expect(tab.getState().reviews.length).toBe(1);
      expect(notes()).toEqual(KEPT);
      files.set('got-through-game', reset);
      await tab.persist.rehydrate();
      expect(tab.getState().reviews).toEqual([]);
      expect(notes()).toEqual(NONE);
    });

    // Loads and writes of one tab can overlap where storage is slow. Each read of the save waits here until it is let go.
    describe('when a load has read the old mark and is still waiting for the save', () => {
      async function openHeldTab() {
        openTab().getState().reset();
        await settle();
        const held: (() => void)[] = [];
        let hold = false;
        const getItem: KeyedStorage['getItem'] = async (name) => {
          const value = await shared.getItem(name);
          if (hold && name === 'got-through-game') await new Promise<void>((resolve) => held.push(resolve));
          return value;
        };
        const tab = await openWatchedTab({ raw: { ...shared, getItem }, away: true });
        hold = true;
        void tab.persist.rehydrate();
        await settle();
        expect(held.length).toBe(1);
        return { tab, held };
      }

      it('go with a reset in another tab that a later load has seen', async () => {
        const { tab, held } = await openHeldTab();
        openTab().getState().reset();
        await settle();
        void tab.persist.rehydrate();
        await settle();
        expect(held.length).toBe(2);
        // The older load ends right after the later one.
        held[1]();
        held[0]();
        await settle();
        expect(notes()).toEqual(NONE);
      });

      it('go only once with a reset in the tab itself', async () => {
        const { tab, held } = await openHeldTab();
        tab.getState().reset();
        makeNotes();
        await settle();
        expect(held.length).toBe(2);
        // The reset is stored before the load ends.
        held[1]();
        await settle();
        held[0]();
        await settle();
        expect(notes()).toEqual(KEPT);
      });
    });

    it('go only once with a reset whose mark cannot be stored, also after a reload', async () => {
      openTab().getState().reset();
      await settle();
      const setItem: KeyedStorage['setItem'] = async (name, value) => {
        if (name === 'got-through-game.reset') throw new Error('full');
        await shared.setItem(name, value);
      };
      const tab = await openWatchedTab({ raw: { ...shared, setItem }, away: true });
      tab.getState().reset();
      expect(notes()).toEqual(NONE);
      makeNotes();
      await settle();
      await tab.persist.rehydrate();
      expect(notes()).toEqual(KEPT);
      const reloaded = openTab();
      clearNotesOnReset(reloaded);
      await settle();
      expect(notes()).toEqual(KEPT);

      openTab().getState().reset();
      await settle();
      expect(notes()).toEqual(NONE);
    });

    it('stay if made since the reset, when Back leads to a page of this tab that was frozen before it', async () => {
      openTab().getState().reset();
      await settle();
      const older = await openWatchedTab({ away: true });
      const newer = openTab({ away: true });
      clearNotesOnReset(newer);
      await settle();
      newer.getState().reset();
      await settle();
      // The older page has its own memory. What the newer one noted is only in the storage of the tab.
      makeNotes();
      data.set('got-through-attempt:attempt-a', JSON.stringify({ ms: 12_000, hintUsed: true }));
      data.set('got-through-oncall:case-a', 'run-2');
      const { count } = useFreshStarts.getState();
      await older.persist.rehydrate();
      expect(notes()).toEqual({
        attempts: [{ ms: 12_000, hintUsed: true }, KEPT.attempts[1]],
        run: 'run-2',
        celebrated: false,
        stored: 3,
      });
      expect(useFreshStarts.getState().count).toBe(count + 1);
    });

    it('stay when the save can be read only later on and was reset long ago', async () => {
      openTab().getState().reset();
      await settle();
      broken = true;
      const tab = await openWatchedTab();
      expect(tab.getState()).toMatchObject({ hydrated: true, replacedAt: 0 });
      broken = false;
      await tab.persist.rehydrate();
      expect(tab.getState().replacedAt).toBeGreaterThan(0);
      expect(notes()).toEqual(KEPT);

      // From here on the tab knows the save, and a reset is a reset.
      tab.getState().reset();
      expect(notes()).toEqual(NONE);
    });

    it('go with a reset in a tab that could not read the save', async () => {
      files.set('got-through-game', '{ damaged');
      const tab = await openWatchedTab();
      tab.getState().reset();
      expect(notes()).toEqual(NONE);
    });

    // Neither tab has loaded a save by then, but it has to know of the reset before. It hears of the next one only once
    // that is stored in full, or it would still find the mark of the one before.
    for (const [what, start] of [
      ['imported before its save had loaded', (tab: GameStore) => tab.getState().importSave(exported([review(NOON)]))],
      ['took a new save in place of a damaged one', (tab: GameStore) => tab.getState().startNewSave()],
    ] as const) {
      it(`go when another tab resets after this one ${what}`, async () => {
        openTab().getState().reset();
        await settle();
        const damaged = what.includes('damaged');
        if (damaged) files.set('got-through-game', '{ damaged');
        const tab = openSlowTab();
        if (damaged) await settle();
        start(tab);
        await settle();
        makeNotes();
        const other = openTab();
        await settle();
        other.getState().reset();
        await settle();
        expect(notes()).toEqual(KEPT);
        await tab.persist.rehydrate();
        expect(notes()).toEqual(NONE);
      });
    }

    it('stay when the browser forgets the save and its mark, which is no reset', async () => {
      const tab = await openWatchedTab();
      tab.getState().reset();
      await settle();
      makeNotes();
      files.clear();
      await tab.persist.rehydrate();
      expect(notes()).toEqual(KEPT);
      openTab().getState().reset();
      await settle();
      expect(notes()).toEqual(NONE);
    });
  });
});
