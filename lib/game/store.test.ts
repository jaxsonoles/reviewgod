/// <reference types="bun" />
import { afterEach, describe, expect, it } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { recordReview } from '@/components/game/moments';
import { CASES } from './cases';
import { addDays, dailyCases, SCHEDULE_VERSION } from './daily';
import saveV2 from './fixtures/save-v2.json';
import { onCallState } from './oncall';
import { mulberry32 } from './rng';
import { dismissSaveProblem, useSaveStatus } from './save-status';
import { shareText, stats, uptimeStrip, type Review } from './stats';
import {
  checkStorage,
  createGameStore,
  createSafePersistStorage,
  exportSave,
  mergeSaves,
  readExport,
  saveOnLeave,
  syncTabs,
  useGame,
  type GameStore,
  type PersistedGameState,
  type TabLock,
} from './store';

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
    packs: [],
    earned: {},
    onCall: { run: null, best: null },
    replacedAt: 0,
    editedAt: {},
  });
  useSaveStatus.setState({ problem: null, dismissed: false });
});

const SAVE_KEY = 'got-through-game';

/** Lets pending storage reads and writes finish. */
const settle = () => sleep(5);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Another tab: its own store on the same storage, loaded and ready. */
async function openTab(raw: StateStorage): Promise<GameStore> {
  const tab = createGameStore(raw);
  await settle();
  return tab;
}

function savedState(map: Map<string, string>) {
  return JSON.parse(map.get(SAVE_KEY)!).state;
}

/** A catch on a removed line earns "Read the red" at once, whatever the case is. */
const removedLine: Review['decision'] = { type: 'request-changes', at: { path: 'a.py', side: 'old', line: 1 } };

const caseIds = (reviews: Review[]) => reviews.map((r) => r.caseId);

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
    const onCall1NextDay = makeReview({ caseId: 'c1', mode: 'oncall', day: '2026-12-17', run: 'run-1', points: 250 });
    const onCall2 = makeReview({ caseId: 'c1', mode: 'oncall', day: '2026-12-16', run: 'run-2', points: 150 });

    useGame.getState().addReview(r1);
    useGame.getState().addReview(dup);
    useGame.getState().addReview(retryPractice);
    useGame.getState().addReview(nextDayShift);
    useGame.getState().addReview(onCall1);
    useGame.getState().addReview(onCall1Dup);
    useGame.getState().addReview(onCall1NextDay);
    useGame.getState().addReview(onCall2);

    const reviews = useGame.getState().reviews;
    expect(reviews).toHaveLength(5);
    expect(reviews[0].points).toBe(100);
    expect(reviews.filter((r) => r.mode === 'oncall').map((r) => [r.run, r.day, r.points])).toEqual([
      ['run-1', '2026-12-16', 100],
      ['run-2', '2026-12-16', 150],
    ]);
  });

  it('keeps only the first on-call review across days when loading or merging saves', async () => {
    const day1 = makeReview({ caseId: 'c1', mode: 'oncall', day: '2026-12-16', run: 'run-1', at: 1000, points: 100 });
    const day2 = makeReview({ caseId: 'c1', mode: 'oncall', day: '2026-12-17', run: 'run-1', at: 2000, points: 200 });

    const { raw } = makeMemoryStorage({
      [SAVE_KEY]: JSON.stringify({
        version: 3,
        state: { reviews: [day1, day2] },
      }),
    });
    const tab = await openTab(raw);
    expect(tab.getState().reviews).toEqual([day1]);

    const base = useGame.getState();
    const merged = mergeSaves({ ...base, reviews: [day1] }, { ...base, reviews: [day2] });
    expect(merged.reviews).toEqual([day1]);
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

    // Opening a new day replaces it with that day's pack and records the schedule version
    useGame.getState().openShift('2026-12-17');
    expect(useGame.getState().shift).toEqual({
      day: '2026-12-17',
      ids: dailyCases('2026-12-17').map((c) => c.id),
      scheduleVersion: SCHEDULE_VERSION,
    });
  });

  it('accepts saved shifts with or without scheduleVersion and strips invalid scheduleVersion', async () => {
    const legacyShift = { day: '2026-12-16', ids: CASES.slice(0, 5).map((c) => c.id) };
    const withoutVersion = makeMemoryStorage({
      'got-through-game': JSON.stringify({
        version: 2,
        state: { reviews: [], settings: {}, shift: legacyShift, onCall: {} },
      }),
    });
    useGame.setState({ hydrated: false });
    useGame.persist.setOptions({ storage: createSafePersistStorage(withoutVersion.raw) });
    await useGame.persist.rehydrate();
    expect(useGame.getState().shift).toEqual(legacyShift);

    const badVersion = makeMemoryStorage({
      'got-through-game': JSON.stringify({
        version: 2,
        state: {
          reviews: [],
          settings: {},
          shift: { ...legacyShift, scheduleVersion: 'bad' },
          onCall: {},
        },
      }),
    });
    useGame.persist.setOptions({ storage: createSafePersistStorage() });
    useGame.setState({ hydrated: false });
    useGame.persist.setOptions({ storage: createSafePersistStorage(badVersion.raw) });
    await useGame.persist.rehydrate();
    expect(useGame.getState().shift).toEqual(legacyShift);

    const withVersion = makeMemoryStorage({
      'got-through-game': JSON.stringify({
        version: 2,
        state: {
          reviews: [],
          settings: {},
          shift: { ...legacyShift, scheduleVersion: SCHEDULE_VERSION },
          onCall: {},
        },
      }),
    });
    useGame.persist.setOptions({ storage: createSafePersistStorage() });
    useGame.setState({ hydrated: false });
    useGame.persist.setOptions({ storage: createSafePersistStorage(withVersion.raw) });
    await useGame.persist.rehydrate();
    expect(useGame.getState().shift).toEqual({
      ...legacyShift,
      scheduleVersion: SCHEDULE_VERSION,
    });
  });

  it('keeps today at five shift reviews when an update removes cases from the pack', () => {
    const day = '2026-12-16';
    const { openShift, addReview } = useGame.getState();
    const alive = dailyCases(day).map((c) => c.id).slice(0, 3);
    // One removed case was reviewed before the update, the other was not.
    useGame.setState({ shift: { day, ids: ['gone-done', ...alive, 'gone-open'] } });
    addReview(makeReview({ caseId: 'gone-done', day }));
    addReview(makeReview({ caseId: alive[0], day }));
    openShift(day);
    const { ids } = useGame.getState().shift!;
    expect(ids).toEqual(expect.arrayContaining(['gone-done', ...alive]));
    expect(ids).not.toContain('gone-open');

    for (const caseId of ids) addReview(makeReview({ caseId, day }));
    openShift(day);
    expect(useGame.getState().shift!.ids).toEqual(ids);
    expect(useGame.getState().reviews).toHaveLength(5);
    // The report card shows the same reviews as this text.
    expect(shareText(day, useGame.getState().reviews, useGame.getState().packs)).toContain('5/5');
  });

  it('keeps a shift page on the day of its own shift, whatever pack is open by then', () => {
    const { openShift, addReview } = useGame.getState();
    openShift('2026-12-16');
    const ids = useGame.getState().shift!.ids;
    const pages = ids.map((caseId, i) => makeReview({ caseId, at: 1000 + i }));
    pages.slice(0, 4).forEach(addReview);
    // The last page is submitted after midnight, when the next shift is open. Its pack may hold the same case.
    useGame.setState({ shift: { day: '2026-12-17', ids } });
    const last = recordReview(pages[4]);

    expect(last.review.day).toBe('2026-12-16');
    expect(last.moments.earned.map((c) => c.id)).toContain('clean-shift');
    const { reviews } = useGame.getState();
    expect(stats(reviews, '2026-12-17', CASES).streak).toBe(1);
    expect(uptimeStrip(reviews, '2026-12-17', 2, CASES).map((d) => d.state)).toEqual(['ok', 'none']);

    // A repeat of the case in a later shift is a review of its own, not a duplicate of the first.
    addReview({ ...pages[0], day: '2026-12-30', at: 9000 });
    expect(useGame.getState().reviews.at(-1)!.day).toBe('2026-12-30');
    expect(useGame.getState().reviews).toHaveLength(6);
  });

  it('reports nothing new for a review that was already saved', () => {
    const review = makeReview({ points: 600 });
    expect(recordReview(review).moments.rankUp?.id).toBe('junior');
    recordReview(makeReview({ caseId: 'other' }));
    const again = { ...review, points: 5000 };
    expect(recordReview(again)).toEqual({ review, moments: { rankUp: null, earned: [] }, added: false });
  });

  it('tracks on-call runs and best scores while keeping the finished run for summary', () => {
    useGame.getState().startOnCall();
    const run1 = useGame.getState().onCall.run!;
    expect(run1).not.toBeNull();
    expect(run1.order).toHaveLength(CASES.length - 1); // all but the tutorial's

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

  it('updates onCall.best in addReview as soon as the current run ends without calling finishOnCall', () => {
    useGame.getState().startOnCall();
    const run1 = useGame.getState().onCall.run!;

    // Two good reviews and two misses: run is still open, best stays null.
    useGame.getState().addReview(makeReview({ caseId: run1.order[0], mode: 'oncall', run: run1.id, verdict: 'caught', points: 150 }));
    useGame.getState().addReview(makeReview({ caseId: run1.order[1], mode: 'oncall', run: run1.id, verdict: 'clean-approve', points: 100 }));
    useGame.getState().addReview(makeReview({ caseId: run1.order[2], mode: 'oncall', run: run1.id, verdict: 'got-through', points: 0 }));
    useGame.getState().addReview(makeReview({ caseId: run1.order[3], mode: 'oncall', run: run1.id, verdict: 'false-alarm', points: 0 }));
    expect(useGame.getState().onCall.best).toBeNull();

    // Third miss ends the run and records the best in addReview itself.
    useGame.getState().addReview(makeReview({ caseId: run1.order[4], mode: 'oncall', run: run1.id, verdict: 'wrong-line', points: 20 }));
    expect(useGame.getState().onCall.best).toEqual({ good: 2, points: 270 });

    // A short run cleared by answering its final case also updates best in addReview.
    const [a, b, c] = CASES.slice(0, 3).map((x) => x.id);
    useGame.setState({
      reviews: [],
      onCall: { run: { id: 'run-clear', startedAt: 2000, order: [a, b, c] }, best: { good: 2, points: 270 } },
    });
    useGame.getState().addReview(makeReview({ caseId: a, mode: 'oncall', run: 'run-clear', verdict: 'caught', points: 100 }));
    useGame.getState().addReview(makeReview({ caseId: b, mode: 'oncall', run: 'run-clear', verdict: 'caught', points: 100 }));
    expect(useGame.getState().onCall.best).toEqual({ good: 2, points: 270 });

    useGame.getState().addReview(makeReview({ caseId: c, mode: 'oncall', run: 'run-clear', verdict: 'caught', points: 150 }));
    expect(useGame.getState().onCall.best).toEqual({ good: 3, points: 350 });

    // A worse finished run does not overwrite the best.
    useGame.setState({
      reviews: [],
      onCall: { run: { id: 'run-worse', startedAt: 3000, order: [a] }, best: { good: 3, points: 350 } },
    });
    useGame.getState().addReview(makeReview({ caseId: a, mode: 'oncall', run: 'run-worse', verdict: 'caught', points: 100 }));
    expect(useGame.getState().onCall.best).toEqual({ good: 3, points: 350 });

    // A page of an older run, from a screen left open, does not touch it either, not even when the current
    // run is over and its best is still to be recorded.
    useGame.setState({
      reviews: [makeReview({ caseId: a, mode: 'oncall', run: 'run-now', verdict: 'caught', points: 100 })],
      onCall: { run: { id: 'run-now', startedAt: 4000, order: [a] }, best: null },
    });
    useGame.getState().addReview(makeReview({ caseId: b, mode: 'oncall', run: 'run-old', verdict: 'caught', points: 150 }));
    expect(useGame.getState().reviews).toHaveLength(2);
    expect(useGame.getState().onCall.best).toBeNull();
  });

  it('defers today’s unplayed shift cases in startOnCall using the saved pack when there is one', () => {
    const day = '2026-12-16';
    const customIds = CASES.slice(0, 5).map((c) => c.id);
    expect(customIds).not.toEqual(dailyCases(day).map((c) => c.id));
    useGame.setState({ shift: { day, ids: customIds }, packs: [{ day, ids: customIds }] });

    // Review 2 of today's 5 shift cases; the remaining 3 must land at the end of a new run
    for (const caseId of customIds.slice(0, 2)) {
      useGame.getState().addReview(makeReview({ caseId, day, mode: 'shift' }));
    }
    useGame.getState().startOnCall(day);
    const run = useGame.getState().onCall.run!;
    const pending = new Set(customIds.slice(2));
    expect(new Set(run.order.slice(-pending.size))).toEqual(pending);
    expect(run.order.slice(0, -pending.size).some((id) => pending.has(id))).toBe(false);

    // Works when today's pack is in `packs` even if `shift` points at another day
    useGame.setState({
      shift: { day: '2026-12-17', ids: dailyCases('2026-12-17').map((c) => c.id) },
      packs: [{ day, ids: customIds }],
    });
    useGame.getState().startOnCall(day);
    const fromPacks = useGame.getState().onCall.run!;
    expect(new Set(fromPacks.order.slice(-pending.size))).toEqual(pending);

    // Without a saved pack for the day, falls back to dailyCases(day)
    useGame.setState({ shift: null, packs: [], reviews: [] });
    useGame.getState().startOnCall(day);
    const unsaved = useGame.getState().onCall.run!;
    const daily = new Set(dailyCases(day).map((c) => c.id));
    expect(new Set(unsaved.order.slice(-daily.size))).toEqual(daily);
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
    await settle();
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

describe('the packs of past days', () => {
  const [first, second] = ['2026-12-16', '2026-12-17'];
  const packIds = (day: string) => dailyCases(day).map((c) => c.id);
  const strip = (tab: GameStore, today: string, days: number) => {
    const { reviews, packs } = tab.getState();
    return uptimeStrip(reviews, today, days, CASES, packs).map((d) => d.state);
  };

  it('decide whether an earlier day was finished, after a reload too', async () => {
    const { raw } = makeMemoryStorage();
    const tab = await openTab(raw);
    const { openShift, addReview } = tab.getState();
    openShift(first);
    const page = (caseId: string) => addReview(makeReview({ caseId, day: first }));
    page('stray');
    packIds(first).slice(0, 4).forEach(page);
    openShift(second);
    await settle();
    const later = await openTab(raw);
    expect(strip(later, second, 2)).toEqual(['partial', 'none']);
    page(packIds(first)[4]);
    expect(strip(tab, second, 2)).toEqual(['ok', 'none']);
  });

  it('give a day its own pack back when it is opened again', () => {
    const ids = CASES.slice(0, 5).map((c) => c.id);
    expect(packIds(first)).not.toEqual(ids);
    useGame.setState({ shift: { day: second, ids: packIds(second) }, packs: [{ day: first, ids }] });
    useGame.getState().openShift(first);
    expect(useGame.getState().shift).toEqual({ day: first, ids });
    expect(useGame.getState().packs).toEqual([{ day: first, ids }]);
  });

  it('are kept for good, so an unfinished day never turns into a finished one', () => {
    const { openShift, addReview } = useGame.getState();
    openShift(first);
    for (const caseId of ['stray', ...packIds(first).slice(0, 4)]) addReview(makeReview({ caseId, day: first }));
    for (let i = 1; i <= 100; i++) openShift(addDays(first, i));
    const { reviews, packs, earned } = useGame.getState();
    expect(packs).toHaveLength(101);
    expect(stats(reviews, addDays(first, 100), CASES, { packs }).bestStreak).toBe(0);
    expect(earned['clean-shift']).toBeUndefined();

    // Nor is the day being opened ever the one left out, when the clock goes back past all the others.
    openShift(addDays(first, -1));
    expect(useGame.getState().packs[0]).toEqual(useGame.getState().shift!);
  });

  it('always include the shift that is kept, also when a stale tab opens one after a reset or import', async () => {
    for (const imported of [false, true]) {
      const { raw } = makeMemoryStorage();
      const one = await openTab(raw);
      const stale = await openTab(raw);
      const other = { day: first, ids: CASES.slice(0, 5).map((c) => c.id) };
      expect(other.ids).not.toEqual(packIds(first));
      if (imported) {
        const state = { reviews: [], shift: other, packs: [other], earned: {} };
        one.getState().importSave(readExport(JSON.stringify({ version: 3, state })) as PersistedGameState);
      } else {
        one.getState().reset();
      }
      // The stale tab has not heard of it yet, and makes its change a moment later.
      const at = one.getState().replacedAt + 1;
      const shift = { day: first, ids: packIds(first) };
      const merged = mergeSaves(one.getState(), { ...stale.getState(), shift, packs: [shift], editedAt: { shift: at }, replacedAt: 0 });
      expect(merged.shift).toEqual(shift);
      expect(merged.packs).toEqual([shift]);
    }
  });

  it('of a version 2 shift stay unknown when saves are combined', () => {
    const old = { ...useGame.getState(), shift: { day: first, ids: packIds(first) }, packs: [] };
    expect(mergeSaves(old, old).packs).toEqual([]);
  });

  it('for the current day, are the ones it was played with, and so is the shift', () => {
    const played = { day: first, ids: ['removed', ...packIds(first).slice(1)] };
    const dealt = { day: first, ids: packIds(first) };
    const reviews = played.ids.map((caseId, i) => makeReview({ caseId, day: first, at: 1000 + i }));
    const base = useGame.getState();
    const done = { ...base, reviews, shift: played, packs: [played], editedAt: { shift: 1000 } };
    const newer = { ...base, shift: dealt, packs: [dealt], editedAt: { shift: 2000 } };
    for (const merged of [mergeSaves(done, newer), mergeSaves(newer, done)]) {
      expect(merged.shift).toEqual(played);
      expect(merged.packs).toEqual([played]);
      expect(mergeSaves(merged, newer)).toEqual(merged);
    }
  });

  it('settle at once when only one of the two saves has a pack for its shift', () => {
    const base = useGame.getState();
    const old = { ...base, shift: { day: first, ids: ['a'] }, packs: [], editedAt: { shift: 2000 } };
    const mine = { ...base, shift: { day: first, ids: ['b'] }, packs: [{ day: first, ids: ['b'] }], editedAt: { shift: 1000 } };
    for (const merged of [mergeSaves(old, mine), mergeSaves(mine, old)]) {
      expect(merged.packs).toEqual([merged.shift!]);
      expect(mergeSaves(merged, mine)).toEqual(merged);
      expect(mergeSaves(merged, old)).toEqual(merged);
    }
  });

  it('for an earlier day, are the ones the day was played with', () => {
    const old = { day: first, ids: [...packIds(first).slice(0, 4), 'gone'] };
    const played = { day: first, ids: [...packIds(first).slice(0, 4), 'replacement'] };
    const next = { day: second, ids: packIds(second) };
    const reviews = played.ids.map((caseId, i) => makeReview({ caseId, day: first, at: 1000 + i }));
    const base = useGame.getState();
    const done = { ...base, reviews, shift: played, packs: [played], editedAt: { shift: 2000 } };
    const stale = { ...base, shift: next, packs: [old, next], editedAt: { shift: 3000 } };
    for (const merged of [mergeSaves(done, stale), mergeSaves(stale, done)]) {
      expect(merged.shift).toEqual(next);
      expect(merged.packs).toEqual([played, next]);
      expect(mergeSaves(merged, stale)).toEqual(merged);
      expect(stats(merged.reviews, second, CASES, { packs: merged.packs }).streak).toBe(1);
    }
  });

  it('are combined from two tabs, and do not come back after a reset', async () => {
    const { raw, map } = makeMemoryStorage();
    const days = () => savedState(map).packs.map((p: { day: string }) => p.day);
    const one = await openTab(raw);
    const two = await openTab(raw);
    two.getState().openShift(second);
    await settle();
    one.getState().openShift(first);
    await settle();
    expect(days()).toEqual([first, second]);
    expect(one.getState().packs).toEqual(savedState(map).packs);

    two.getState().reset();
    await settle();
    one.getState().setSetting('theme', 'dark');
    await settle();
    expect(days()).toEqual([]);
    expect(one.getState().packs).toEqual([]);
  });

  it('for a day both tabs have, come from the tab with the newer shift', () => {
    const save = (id: string, at: number): PersistedGameState => ({
      ...useGame.getState(),
      shift: { day: first, ids: [id] },
      packs: [{ day: first, ids: [id] }],
      editedAt: { shift: at },
    });
    for (const [stored, mine] of [[1, 2], [2, 1]]) {
      const merged = mergeSaves(save(`at-${stored}`, stored), save(`at-${mine}`, mine));
      expect(merged.shift!.ids).toEqual(['at-2']);
      expect(merged.packs).toEqual([merged.shift!]);
    }
  });
});

describe('earned commendations', () => {
  const medal = (at: number, caseId = 'm') =>
    makeReview({ caseId, mode: 'practice', at, verdict: 'caught', decision: removedLine });

  it('are saved with the review that earned them, and announced once', async () => {
    const { raw, map } = makeMemoryStorage();
    useGame.persist.setOptions({ storage: createSafePersistStorage(raw) });
    expect(recordReview(medal(500)).moments.earned.map((c) => c.id)).toEqual(['read-the-red']);
    await settle();
    expect(savedState(map).earned).toEqual({ 'read-the-red': 500 });

    // One stored earlier keeps its date and is not news when it is earned again.
    useGame.setState({ reviews: [], earned: { 'read-the-red': 200 } });
    expect(recordReview(medal(600)).moments.earned).toEqual([]);
    expect(useGame.getState().earned).toEqual({ 'read-the-red': 200 });
  });

  it('are combined from two tabs, each with its first date', async () => {
    const { raw, map } = makeMemoryStorage();
    const one = await openTab(raw);
    const two = await openTab(raw);
    one.setState({ earned: { 'cold-case': 300, 'root-cause': 400 } });
    await settle();
    two.setState({ earned: { 'cold-case': 200, 'root-cause': 450, 'cross-repo': 500 } });
    await settle();
    const all = { 'cold-case': 200, 'root-cause': 400, 'cross-repo': 500 };
    expect(savedState(map).earned).toEqual(all);
    expect(two.getState().earned).toEqual(all);
  });

  it('are saved when two tabs only earn one together', () => {
    const tab = (...ids: number[]): PersistedGameState => ({
      ...useGame.getState(),
      reviews: ids.map((i) =>
        makeReview({ caseId: `d${i}`, mode: 'practice', at: i, verdict: 'caught', diagnosisCorrect: true }),
      ),
    });
    const merged = mergeSaves(tab(1, 2, 3), tab(4, 5));
    expect(merged.earned['root-cause']).toBe(5);
    expect(mergeSaves(merged, tab(4, 5))).toEqual(merged);
  });

  it('do not come back from a stale tab after a reset, unless earned again', async () => {
    const { raw, map } = makeMemoryStorage();
    const first = await openTab(raw);
    for (let i = 0; i < 4; i++) {
      first.getState().addReview(makeReview({ caseId: `d${i}`, mode: 'practice', verdict: 'caught', diagnosisCorrect: true }));
    }
    first.getState().addReview(medal(1000));
    await settle();
    const stale = await openTab(raw);
    expect(Object.keys(stale.getState().earned)).toEqual(['read-the-red']);
    first.getState().reset();
    await settle();
    expect(savedState(map).earned).toEqual({});

    // In the stale tab this is the fifth diagnosis, but four of them were reset.
    const at = first.getState().replacedAt + 1;
    stale.getState().addReview({ ...medal(at, 'new'), diagnosisCorrect: true });
    expect(stale.getState().earned['root-cause']).toBe(at);
    await settle();
    expect(savedState(map).earned).toEqual({ 'read-the-red': at });
    expect(stale.getState().earned).toEqual({ 'read-the-red': at });
  });

  it('are not given for an unfinished shift when a stale tab adds to it after a reset', () => {
    const day = '2026-12-16';
    const pack = { day, ids: ['a', 'b', 'c', 'd', 'e'] };
    const base = useGame.getState();
    const fresh = { ...base, shift: pack, packs: [pack], replacedAt: 2000, editedAt: { shift: 2100 } };
    const reviews = ['a', 'b', 'c', 'd', 'stray'].map((caseId, i) => makeReview({ caseId, day, at: 3000 + i }));
    expect(mergeSaves(fresh, { ...base, reviews }).earned['clean-shift']).toBeUndefined();
  });

  it('skip anything in a save that is not a date', () => {
    const state = { reviews: [], earned: { 'cold-case': 5, 'root-cause': 'soon', 'cross-repo': null } };
    const save = readExport(JSON.stringify({ version: 3, state })) as PersistedGameState;
    expect(save.earned).toEqual({ 'cold-case': 5 });
  });
});

describe('a save from version 2', () => {
  // Written by the last version 2 build. On the 17th the player did a page left over from the 16th and four of the
  // five pages of the day, which counted as finished. On the 19th, two pages are done.
  const text = JSON.stringify(saveV2);
  const judge = ({ reviews, packs }: PersistedGameState, today: string, days: number) => ({
    streak: stats(reviews, today, CASES, { packs }).streak,
    strip: uptimeStrip(reviews, today, days, CASES, packs).map((d) => d.state),
  });

  it('keeps its finished days and streak, and is saved as version 3', async () => {
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: text });
    const tab = await openTab(raw);
    tab.getState().openShift('2026-12-19');
    await settle();
    expect(tab.getState().shift).toEqual(saveV2.state.shift);
    expect(tab.getState().packs).toEqual([saveV2.state.shift]);
    expect(judge(tab.getState(), '2026-12-19', 4)).toEqual({ streak: 3, strip: ['ok', 'ok', 'ok', 'partial'] });

    const { version, state } = JSON.parse(map.get(SAVE_KEY)!);
    expect(version).toBe(3);
    expect(state.reviews).toEqual(saveV2.state.reviews);
    expect(state.settings).toEqual(saveV2.state.settings);

    const imported = readExport(text) as PersistedGameState;
    expect(judge(imported, '2026-12-19', 4)).toEqual({ streak: 3, strip: ['ok', 'ok', 'ok', 'partial'] });
  });

  it('gets the commendations it had already earned, on load and on import', async () => {
    // What the version 2 build showed for this save.
    const shown = {
      'clean-shift': 1797440640000,
      'cold-case': 1797440520000,
      'read-the-red': 1797613380000,
      'unassisted-hard': 1797440640000,
      'root-cause': 1797526800000,
      'quiet-pager': 1797527040000,
      'cross-repo': 1797526800000,
      'three-day-streak': 1797613440000,
    };
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: text });
    const tab = await openTab(raw);
    expect(tab.getState().earned).toEqual(shown);
    expect(savedState(map).earned).toEqual(shown);
    expect((readExport(text) as PersistedGameState).earned).toEqual(shown);
  });

  it('keeps the last day it played, whose pack is still saved, as it was', async () => {
    const reviews = saveV2.state.reviews.filter((r) => r.day <= '2026-12-17');
    const own = reviews.filter((r) => r.day === '2026-12-17').slice(1);
    const shift = { day: '2026-12-17', ids: [...own.map((r) => r.caseId), 'never-done'] };
    const old = { version: 2, state: { ...saveV2.state, reviews, shift } };
    const tab = await openTab(makeMemoryStorage({ [SAVE_KEY]: JSON.stringify(old) }).raw);
    tab.getState().openShift('2026-12-18');
    await settle();
    expect(judge(tab.getState(), '2026-12-18', 3)).toEqual({ streak: 2, strip: ['ok', 'ok', 'none'] });
  });
});

describe('a save with times or points no game could have written', () => {
  const PACK = { day: '2026-12-16', ids: ['p'], scheduleVersion: 1 };

  it('from version 2 loses only those reviews, and loads all the rest', async () => {
    const [first] = saveV2.state.reviews;
    const reviews = [{ ...first, caseId: 'late', at: 2 ** 53 }, { ...first, caseId: 'debt', points: -500 }, ...saveV2.state.reviews];
    const text = JSON.stringify({ version: 2, state: { ...saveV2.state, reviews } });
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: text });
    const tab = await openTab(raw);
    expect(tab.getState().reviews).toEqual(saveV2.state.reviews as Review[]);
    tab.getState().openShift('2026-12-19');
    await settle();
    expect(savedState(map)).toMatchObject({ reviews: saveV2.state.reviews, settings: saveV2.state.settings, shift: saveV2.state.shift });
  });

  it('that an earlier build locked with a reset works again', async () => {
    // After a review "at" 2 ** 53, that build stored the reset and every later change at this same time.
    const locked = {
      reviews: [makeReview()],
      settings: { haptics: true, theme: 'system', onboarded: true },
      shift: PACK,
      packs: [PACK],
      earned: {},
      onCall: { run: null, best: null },
      replacedAt: 2 ** 53,
      editedAt: { theme: 2 ** 53, shift: 2 ** 53 },
    };
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 3, state: locked }) });
    const tab = await openTab(raw);
    expect(tab.getState()).toMatchObject({ ...locked, replacedAt: 0, editedAt: {} });
    tab.getState().setSetting('theme', 'dark');
    tab.getState().openShift('2026-12-18');
    await settle();
    for (const state of [savedState(map), tab.getState()]) {
      expect(state.settings.theme).toBe('dark');
      expect(state.shift.day).toBe('2026-12-18');
      expect(caseIds(state.reviews)).toEqual(['case-1']);
    }
  });

  it('keeps every review a build could have written, up to the most points there are', () => {
    const reviews = [0, 14, 20, 100, 250].map((points, i) => makeReview({ caseId: `c${i}`, points, at: Date.UTC(2026, 11, 16 + i) }));
    expect((readExport(JSON.stringify({ version: 1, state: { reviews } })) as PersistedGameState).reviews).toEqual(reviews);
  });
});

describe('two tabs on one save', () => {
  it('keeps reviews from one tab through any action in the other', async () => {
    const actions: ((tab: GameStore) => void)[] = [
      (tab) => tab.getState().openShift('2026-12-17'),
      (tab) => tab.getState().setSetting('theme', 'dark'),
      (tab) => tab.getState().startOnCall(),
      (tab) => tab.getState().addReview(makeReview({ caseId: 'mine', at: 5000 })),
      (tab) => tab.setState({}),
    ];
    for (const act of actions) {
      const { raw, map } = makeMemoryStorage();
      const asleep = await openTab(raw);
      const active = await openTab(raw);
      active.getState().addReview(makeReview({ caseId: 'theirs', at: 1000 }));
      await settle();
      act(asleep);
      await settle();
      expect(caseIds(savedState(map).reviews)).toContain('theirs');
      // the tab that was behind has caught up as well
      expect(caseIds(asleep.getState().reviews)).toContain('theirs');
    }
  });

  for (const where of [{ mode: 'shift' }, { mode: 'practice' }, { mode: 'oncall', run: 'run-1' }] as const) {
    it(`keeps the first answer to a page that both had open, in both tabs (${where.mode})`, async () => {
      const { raw, map } = makeMemoryStorage();
      const one = await openTab(raw);
      const two = await openTab(raw);
      const first = makeReview({ ...where, at: 1000, verdict: 'got-through', points: 0 });
      const second = makeReview({ ...where, at: 2000, verdict: 'caught', points: 150 });
      one.getState().addReview(first);
      await settle();
      // The second tab has not heard of it, so only the write can tell.
      expect(two.getState().reviews).toEqual([]);
      two.getState().addReview(second);
      await settle();
      expect(savedState(map).reviews).toEqual([first]);
      expect(two.getState().reviews).toEqual([first]);

      // Once it knows, the answer does not even get into memory.
      two.getState().addReview({ ...second, at: 3000 });
      expect(two.getState().reviews).toEqual([first]);
    });
  }

  it('does not touch storage when an action changes nothing', async () => {
    const { raw } = makeMemoryStorage();
    const tab = await openTab(raw);
    const review = makeReview();
    tab.getState().openShift('2026-12-16');
    tab.getState().addReview(review);
    await settle();

    let calls = 0;
    const { getItem, setItem } = raw;
    raw.getItem = (name) => (calls++, getItem(name));
    raw.setItem = (name, value) => (calls++, setItem(name, value));
    tab.getState().openShift('2026-12-16');
    tab.getState().openShift('not-a-day');
    tab.getState().addReview(review);
    tab.getState().setSetting('theme', 'system');
    tab.getState().finishOnCall();
    await settle();
    expect(calls).toBe(0);
  });

  it('leaves the best unset when two tabs end a run together, until finishOnCall records it', async () => {
    const { raw, map } = makeMemoryStorage();
    const one = await openTab(raw);
    one.getState().startOnCall();
    const run = one.getState().onCall.run!;
    await settle();
    const two = await openTab(raw);
    const page = (i: number, more: Partial<Review>) => makeReview({ caseId: run.order[i], mode: 'oncall', run: run.id, at: 1000 + i, ...more });

    // The second tab does not know the reviews of the first when it adds the third miss.
    one.getState().addReview(page(0, { verdict: 'caught', points: 150 }));
    one.getState().addReview(page(1, { verdict: 'got-through', points: 0 }));
    one.getState().addReview(page(2, { verdict: 'got-through', points: 0 }));
    await settle();
    two.getState().addReview(page(3, { verdict: 'got-through', points: 0 }));
    await settle();

    // Together the run is over, and merging does not record its best.
    const merged = savedState(map);
    expect(onCallState(run, merged.reviews)).toMatchObject({ over: true, good: 1, misses: 3 });
    expect(merged.onCall).toEqual({ run, best: null });
    expect(two.getState().onCall.best).toBeNull();

    // What the outcome and On call screens do as soon as they show a run that is over.
    two.getState().finishOnCall();
    expect(two.getState().onCall.best).toEqual({ good: 1, points: 150 });
    await settle();
    expect(savedState(map).onCall.best).toEqual({ good: 1, points: 150 });
  });

  it('merges reviews in the order they were made, once each', async () => {
    const { raw, map } = makeMemoryStorage();
    const seed = await openTab(raw);
    // recorded in this order although the clock went back in between
    seed.getState().addReview(makeReview({ caseId: 'a', at: 900 }));
    seed.getState().addReview(makeReview({ caseId: 'b', at: 500 }));
    await settle();
    const one = await openTab(raw);
    const two = await openTab(raw);
    one.getState().addReview(makeReview({ caseId: 'c', at: 1000 }));
    one.getState().addReview(makeReview({ caseId: 'e', at: 3000, points: 150 }));
    await settle();
    two.getState().addReview(makeReview({ caseId: 'd', at: 2000 }));
    two.getState().addReview(makeReview({ caseId: 'e', at: 4000, points: 0 }));
    await settle();
    expect(caseIds(savedState(map).reviews)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(savedState(map).reviews[4].points).toBe(150);
    expect(two.getState().reviews).toEqual(savedState(map).reviews);
  });

  it('keeps the latest change to each setting and to the shift, the newer run and the better best', async () => {
    const { raw, map } = makeMemoryStorage();
    const asleep = await openTab(raw);
    asleep.getState().openShift('2026-12-16');
    asleep.getState().startOnCall();
    asleep.setState((s) => ({ onCall: { ...s.onCall, best: { good: 4, points: 300 } } }));
    await settle();
    const active = await openTab(raw);
    active.getState().openShift('2026-12-17');
    active.getState().setSetting('theme', 'dark');
    active.getState().setSetting('onboarded', true);
    active.getState().startOnCall();
    active.setState((s) => ({ onCall: { ...s.onCall, best: { good: 4, points: 500 } } }));
    await settle();

    asleep.getState().setSetting('haptics', false);
    await settle();
    const saved = savedState(map);
    expect(saved.settings).toEqual({ haptics: false, theme: 'dark', onboarded: true });
    expect(saved.shift.day).toBe('2026-12-17');
    expect(saved.onCall.run.id).toBe(active.getState().onCall.run!.id);
    expect(saved.onCall.best).toEqual({ good: 4, points: 500 });
  });

  it('keeps a reset, whichever tab writes next', async () => {
    const { raw, map } = makeMemoryStorage();
    const first = await openTab(raw);
    first.getState().setSetting('onboarded', true);
    first.getState().openShift('2026-12-16');
    first.getState().startOnCall();
    first.getState().addReview(makeReview({ caseId: 'old' }));
    first.setState((s) => ({ onCall: { ...s.onCall, best: { good: 9, points: 900 } } }));
    await settle();
    const stale = await openTab(raw);
    expect(caseIds(stale.getState().reviews)).toEqual(['old']);

    first.getState().reset();
    await settle();
    expect(savedState(map)).toMatchObject({ reviews: [], shift: null, onCall: { run: null, best: null } });

    // The stale tab still has the old progress in memory. Only its new review may be saved.
    const at = first.getState().replacedAt + 1;
    stale.getState().addReview(makeReview({ caseId: 'new', at }));
    await settle();
    for (const state of [savedState(map), stale.getState()]) {
      expect(caseIds(state.reviews)).toEqual(['new']);
      expect(state.settings.onboarded).toBe(false);
      expect(state.shift).toBeNull();
      expect(state.onCall).toEqual({ run: null, best: null });
    }

    first.getState().addReview(makeReview({ caseId: 'newer', at: at + 1 }));
    await settle();
    expect(caseIds(savedState(map).reviews)).toEqual(['new', 'newer']);
  });

  it('loads a save from another tab when it lands, and writes nothing when it has nothing to add', async () => {
    const { raw, map } = makeMemoryStorage();
    const targets = [new EventTarget(), new EventTarget()];
    const [one, two] = [await openTab(raw), await openTab(raw)];
    syncTabs(one, targets[0]);
    syncTabs(two, targets[1]);

    // As in a browser: a write wakes every tab but the one that made it.
    let writes = 0;
    let writer = 0;
    raw.setItem = async (name, value) => {
      writes++;
      map.set(name, value);
      targets[1 - writer].dispatchEvent(Object.assign(new Event('storage'), { key: name }));
    };
    one.getState().addReview(makeReview({ caseId: 'from-one', at: 1000 }));
    await settle();
    expect(caseIds(two.getState().reviews)).toEqual(['from-one']);
    writer = 1;
    two.getState().addReview(makeReview({ caseId: 'from-two', at: 2000 }));
    await settle();
    expect(caseIds(one.getState().reviews)).toEqual(['from-one', 'from-two']);
    expect(writes).toBe(2);
    // a save of what is already stored would wake the other tab for nothing
    two.setState({});
    await settle();
    expect(writes).toBe(2);
  });

  it('does not overwrite a save made by a newer build', async () => {
    const newer = JSON.stringify({ version: 99, state: { reviews: [makeReview({ caseId: 'kept' })], extra: 1 } });
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: newer });
    const tab = await openTab(raw);
    expect(caseIds(tab.getState().reviews)).toEqual(['kept']);
    tab.getState().openShift('2026-12-16');
    await settle();
    expect(map.get(SAVE_KEY)).toBe(newer);
  });

  it('saves a change made while an earlier write is still running', async () => {
    const { raw, map } = makeMemoryStorage();
    const { setItem } = raw;
    // The first write takes longest, so without a queue it would land on top of the second.
    let wait = 20;
    raw.setItem = async (name, value) => {
      const ms = wait;
      wait = 0;
      await sleep(ms);
      await setItem(name, value);
    };
    const tab = await openTab(raw);
    tab.getState().addReview(makeReview({ caseId: 'a' }));
    await settle();
    tab.getState().addReview(makeReview({ caseId: 'b' }));
    await sleep(60);
    expect(caseIds(savedState(map).reviews)).toEqual(['a', 'b']);
  });
});

describe('a save that cannot be read or written', () => {
  const good = JSON.stringify({
    version: 2,
    state: { reviews: [makeReview({ caseId: 'saved' })], settings: { onboarded: true } },
  });
  const truncated = good.slice(0, -20);
  const problem = () => useSaveStatus.getState().problem;
  const backups = (map: Map<string, string>) =>
    [...map].filter(([key]) => key.startsWith(`${SAVE_KEY}.corrupt-`)).map(([, text]) => text);

  /** Storage whose reads throw while `failures` is above zero. */
  function makeFlakyStorage(initial: string, failures: number) {
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: initial });
    const flaky = { raw, map, failures };
    const { getItem } = raw;
    raw.getItem = async (name) => {
      if (flaky.failures > 0) {
        flaky.failures--;
        throw new Error('read failed');
      }
      return getItem(name);
    };
    return flaky;
  }

  it('retries a read that throws once and keeps the save', async () => {
    const { raw, map } = makeFlakyStorage(good, 1);
    const tab = await openTab(raw);
    expect(caseIds(tab.getState().reviews)).toEqual(['saved']);
    expect(problem()).toBeNull();
    tab.getState().openShift('2026-12-16');
    await settle();
    expect(caseIds(savedState(map).reviews)).toEqual(['saved']);
  });

  it('writes nothing while reads keep failing, then merges once one works', async () => {
    const flaky = makeFlakyStorage(good, Infinity);
    const tab = await openTab(flaky.raw);
    expect(tab.getState().hydrated).toBe(true);
    expect(problem()).toBe('unreadable');
    tab.getState().addReview(makeReview({ caseId: 'new', at: 2000 }));
    await settle();
    expect([...flaky.map]).toEqual([[SAVE_KEY, good]]);

    flaky.failures = 0;
    tab.getState().openShift('2026-12-16');
    await settle();
    expect(problem()).toBeNull();
    expect(caseIds(savedState(flaky.map).reviews)).toEqual(['saved', 'new']);
    expect(caseIds(tab.getState().reviews)).toEqual(['saved', 'new']);
    expect(tab.getState().settings.onboarded).toBe(true);
  });

  it('leaves a truncated save alone until the player starts a new one, and backs it up first', async () => {
    for (const text of [truncated, 'null', '{"version":2,"state":null}']) {
      const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: text });
      const tab = await openTab(raw);
      expect(problem()).toBe('corrupt');
      tab.getState().addReview(makeReview({ caseId: 'new' }));
      await settle();
      expect(map.get(SAVE_KEY)).toBe(text);

      const written: string[] = [];
      const { setItem } = raw;
      raw.setItem = (name, value) => (written.push(name), setItem(name, value));
      tab.getState().startNewSave();
      await settle();
      expect(written).toHaveLength(2);
      expect(written[1]).toBe(SAVE_KEY);
      expect(backups(map)).toEqual([text]);
      expect(caseIds(savedState(map).reviews)).toEqual(['new']);
      expect(problem()).toBeNull();
    }
  });

  it('lets a reset replace a save that cannot be read', async () => {
    const flaky = makeFlakyStorage(good, Infinity);
    const tab = await openTab(flaky.raw);
    tab.getState().reset();
    await settle();
    expect(savedState(flaky.map).reviews).toEqual([]);
  });

  it('repairs a save that breaks after it was loaded, from memory', async () => {
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: good });
    const tab = await openTab(raw);
    map.set(SAVE_KEY, truncated);
    await tab.persist.rehydrate();
    expect(problem()).toBeNull();
    tab.getState().addReview(makeReview({ caseId: 'new', at: 2000 }));
    await settle();
    expect(backups(map)).toEqual([truncated]);
    expect(caseIds(savedState(map).reviews)).toEqual(['saved', 'new']);
  });

  it('does not write over a damaged save that could not be backed up', async () => {
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: good });
    const tab = await openTab(raw);
    map.set(SAVE_KEY, truncated);
    const { setItem } = raw;
    raw.setItem = async (name, value) => {
      if (name !== SAVE_KEY) throw new Error('quota');
      await setItem(name, value);
    };
    tab.getState().addReview(makeReview({ caseId: 'new' }));
    await settle();
    expect(map.get(SAVE_KEY)).toBe(truncated);
    expect(problem()).toBe('write');
    // giving up the damaged save on purpose works even without room for a copy
    tab.getState().startNewSave();
    await settle();
    expect(caseIds(savedState(map).reviews)).toEqual(['saved', 'new']);
  });

  it('reports a failed write until one works', async () => {
    const { raw, map } = makeMemoryStorage();
    const tab = await openTab(raw);
    const { setItem } = raw;
    raw.setItem = async () => {
      throw new Error('quota');
    };
    tab.getState().addReview(makeReview({ caseId: 'a', at: 1000 }));
    await settle();
    expect(problem()).toBe('write');
    raw.setItem = setItem;
    tab.getState().addReview(makeReview({ caseId: 'b', at: 2000 }));
    await settle();
    expect(problem()).toBeNull();
    expect(caseIds(savedState(map).reviews)).toEqual(['a', 'b']);
  });

  it('reports a save from a newer build, which a reset may still replace', async () => {
    const newer = JSON.stringify({ version: 99, state: { reviews: [makeReview()] } });
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: newer });
    const tab = await openTab(raw);
    expect(problem()).toBe('outdated');
    tab.getState().reset();
    await settle();
    expect(savedState(map).reviews).toEqual([]);
    expect(problem()).toBeNull();
  });
});

describe('a reset or an import', () => {
  const realNow = Date.now;
  afterEach(() => {
    Date.now = realNow;
  });

  const FUTURE = Date.UTC(2040, 0, 1);
  const imported = JSON.stringify({
    version: 3,
    state: { reviews: [makeReview({ caseId: 'imported' })], settings: { theme: 'dark', onboarded: true } },
  });
  const actions: [string, (tab: GameStore) => void, object][] = [
    ['reset', (tab) => tab.getState().reset(), { reviews: [], settings: { haptics: true, theme: 'system', onboarded: false } }],
    [
      'import',
      (tab) => tab.getState().importSave(readExport(imported) as PersistedGameState),
      { reviews: [makeReview({ caseId: 'imported' })], settings: { haptics: true, theme: 'dark', onboarded: true } },
    ],
  ];
  const rest = { shift: null, packs: [], earned: {}, onCall: { run: null, best: null } };

  /** A full save by another tab. `times` puts one of its clocks ahead. */
  function otherSave(version: number, times: { review?: number; edit?: number; run?: number; replaced?: number }): string {
    const shift = { day: '2026-12-16', ids: ['p'] };
    const state: PersistedGameState = {
      reviews: [makeReview({ caseId: 'theirs', at: times.review ?? 1000 })],
      settings: { haptics: false, theme: 'light', onboarded: true },
      shift,
      packs: [shift],
      earned: { 'read-the-red': times.review ?? 1000 },
      onCall: { run: { id: 'run-x', startedAt: times.run ?? 1000, order: ['p'] }, best: { good: 9, points: 900 } },
      replacedAt: times.replaced ?? 0,
      editedAt: { haptics: times.edit ?? 1000, theme: times.edit ?? 1000, shift: times.edit ?? 1000 },
    };
    return JSON.stringify({ state, version });
  }

  for (const [name, act, result] of actions) {
    it(`wins over anything in storage, whatever the clocks say (${name})`, async () => {
      const clocks = [{}, { review: FUTURE }, { edit: FUTURE }, { run: FUTURE }, { replaced: FUTURE }];
      for (const version of [3, 99]) {
        for (const times of clocks) {
          const { raw, map } = makeMemoryStorage();
          const tab = await openTab(raw);
          // Written by another tab that this one has not heard from.
          map.set(SAVE_KEY, otherSave(version, times));
          act(tab);
          await settle();
          expect(savedState(map)).toMatchObject({ ...result, ...rest });
          expect(tab.getState().replacedAt).toBe(savedState(map).replacedAt);

          // Neither the next change, a reload, nor the tab that wrote the old save brings it back.
          const { state } = JSON.parse(otherSave(3, times));
          expect(mergeSaves(savedState(map), state)).toMatchObject({ ...result, ...rest });
          tab.getState().addReview(makeReview({ caseId: 'next', at: 1 }));
          await settle();
          expect(caseIds(savedState(map).reviews)).toEqual([...caseIds((result as PersistedGameState).reviews), 'next']);
          expect((await openTab(raw)).getState()).toMatchObject({ ...rest, settings: tab.getState().settings });
        }
      }
    });

    it(`wins in the same millisecond, and after the clock went back (${name})`, async () => {
      for (const step of [0, -60_000]) {
        let now = 1_800_000_000_000;
        Date.now = () => now;
        const { raw, map } = makeMemoryStorage();
        const tab = await openTab(raw);
        tab.getState().setSetting('theme', 'light');
        tab.getState().openShift('2026-12-16');
        tab.getState().startOnCall();
        tab.getState().addReview(makeReview({ caseId: 'old' }));
        await settle();
        now += step;
        act(tab);
        await settle();
        expect(savedState(map)).toMatchObject({ ...result, ...rest });
        expect(tab.getState()).toMatchObject({ ...result, ...rest });
      }
    });
  }

  it('keeps what the player does before it is stored', async () => {
    const { raw, map } = makeMemoryStorage();
    const tab = await openTab(raw);
    const old = otherSave(3, { edit: FUTURE });
    map.set(SAVE_KEY, old);
    tab.getState().reset();
    tab.getState().setSetting('theme', 'dark');
    tab.getState().openShift('2026-12-20');
    tab.getState().addReview(makeReview({ caseId: 'new', at: 5000 }));
    await settle();
    // The last one is what a tab that still holds the old save would write next.
    const staleWrite = mergeSaves(savedState(map), JSON.parse(old).state);
    for (const state of [savedState(map), tab.getState(), (await openTab(raw)).getState(), staleWrite]) {
      expect(state.settings.theme).toBe('dark');
      expect(state.shift.day).toBe('2026-12-20');
      expect(caseIds(state.reviews)).toEqual(['new']);
    }
  });

  it('is later than everything it replaces, even when storage cannot be read any more', async () => {
    const old = otherSave(3, { edit: FUTURE });
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: old });
    const tab = await openTab(raw);
    raw.getItem = async () => {
      throw new Error('read failed');
    };
    tab.getState().reset();
    await settle();
    expect(mergeSaves(savedState(map), JSON.parse(old).state)).toMatchObject({ reviews: [], ...rest, settings: { theme: 'system' } });
  });

  it('is not undone by a save that loads before it is stored', async () => {
    const { raw, map } = makeMemoryStorage();
    const tab = await openTab(raw);
    const { setItem } = raw;
    raw.setItem = async (name, value) => {
      await sleep(10);
      await setItem(name, value);
    };
    map.set(SAVE_KEY, otherSave(3, { replaced: FUTURE }));
    tab.getState().reset();
    await tab.persist.rehydrate();
    expect(tab.getState().reviews).toEqual([]);
    await sleep(30);
    expect(savedState(map).reviews).toEqual([]);
    expect(tab.getState()).toMatchObject({ reviews: [], ...rest });
  });
});

describe('tabs that write at the same moment', () => {
  const noLock: TabLock = (run) => run();

  /**
   * The tabs of one browser: a write by one wakes all the others. `delay` spreads reads, writes and events out.
   * With `lock` null the tabs use the browser's own locks.
   */
  function makeBrowser(initial: Record<string, string> = {}, delay = () => 0, lock: TabLock | null = noLock) {
    const map = new Map(Object.entries(initial));
    const targets: EventTarget[] = [];
    const browser = { map, writes: 0, events: true, open };
    async function open(): Promise<GameStore> {
      const target = new EventTarget();
      targets.push(target);
      const tab = createGameStore(
        {
          getItem: async (name) => {
            await sleep(delay());
            return map.get(name) ?? null;
          },
          setItem: async (name, value) => {
            await sleep(delay());
            map.set(name, value);
            browser.writes++;
            if (!browser.events) return;
            for (const other of targets) {
              if (other === target) continue;
              void sleep(delay()).then(() => other.dispatchEvent(Object.assign(new Event('storage'), { key: name })));
            }
          },
          removeItem: async (name) => void map.delete(name),
        },
        lock ?? undefined,
      );
      syncTabs(tab, target);
      await sleep(20);
      return tab;
    }
    return browser;
  }

  /** On a busy machine the tabs take longer to settle than the default allows. */
  const SETTLE_TIMEOUT_MS = 30_000;

  /**
   * Waits until no tab has written for a while. Fails if they never stop. It takes several calm stretches in
   * a row: on a busy machine a single one can pass between two writes of the same repair.
   */
  async function quiet(browser: { writes: number }): Promise<void> {
    let calm = 0;
    for (let i = 0; i < 600 && calm < 10; i++) {
      const before = browser.writes;
      await sleep(15);
      calm = browser.writes === before ? calm + 1 : 0;
    }
    if (calm < 10) throw new Error(`still writing after ${browser.writes} writes`);
  }

  it('put back a review that the other tab wrote over', async () => {
    const browser = makeBrowser({}, () => 2);
    const [one, two] = [await browser.open(), await browser.open()];
    one.getState().addReview(makeReview({ caseId: 'one', at: 1000 }));
    two.getState().addReview(makeReview({ caseId: 'two', at: 2000 }));
    await quiet(browser);
    expect(caseIds(savedState(browser.map).reviews).sort()).toEqual(['one', 'two']);
  }, SETTLE_TIMEOUT_MS);

  it('put back a reset that a stale tab wrote over', async () => {
    const old = JSON.stringify({ version: 3, state: { reviews: [makeReview({ caseId: 'old' })], replacedAt: 5 } });
    const browser = makeBrowser({ [SAVE_KEY]: old }, () => 2);
    const [one, two] = [await browser.open(), await browser.open()];
    one.getState().reset();
    two.getState().setSetting('haptics', false);
    await quiet(browser);
    for (const state of [savedState(browser.map), one.getState(), two.getState()]) {
      expect(state.reviews).toEqual([]);
    }
  }, SETTLE_TIMEOUT_MS);

  it('always end up the same, stop writing, and lose nothing', async () => {
    const play = async (seed: number) => {
      const rng = mulberry32(seed);
      const browser = makeBrowser({}, () => Math.floor(rng() * 4));
      const tabs = [await browser.open(), await browser.open(), await browser.open()];
      const made: string[] = [];
      for (let i = 0; i < 15; i++) {
        const tab = tabs[Math.floor(rng() * tabs.length)].getState();
        const act = Math.floor(rng() * 5);
        if (act === 0) tab.setSetting('theme', rng() < 0.5 ? 'dark' : 'light');
        else if (act === 1) tab.openShift(addDays('2026-12-16', Math.floor(rng() * 3)));
        else if (act === 2) tab.startOnCall();
        else {
          made.push(`s${i}`);
          // the clocks jump around, and some reviews are made twice
          tab.addReview(makeReview({ caseId: `s${i}`, at: Math.floor(rng() * 1000) }));
          tabs[0].getState().addReview(makeReview({ caseId: `s${i - 1}`, at: Math.floor(rng() * 1000), points: 1 }));
          made.push(`s${i - 1}`);
        }
        await sleep(Math.floor(rng() * 3));
      }
      await quiet(browser);
      const saved = savedState(browser.map);
      expect(new Set(caseIds(saved.reviews))).toEqual(new Set(made));
      for (const tab of tabs) {
        const { reviews, settings, shift, packs, earned, onCall } = tab.getState();
        expect(new Set(caseIds(reviews))).toEqual(new Set(made));
        expect({ settings, shift, packs, earned, onCall }).toEqual({
          settings: saved.settings,
          shift: saved.shift,
          packs: saved.packs,
          earned: saved.earned,
          onCall: saved.onCall,
        });
      }
      // Loading what is already the same writes nothing.
      const { writes } = browser;
      for (const tab of tabs) await tab.persist.rehydrate();
      await sleep(20);
      expect(browser.writes).toBe(writes);
    };
    await Promise.all(Array.from({ length: 12 }, (_, i) => play(i + 1)));
  }, SETTLE_TIMEOUT_MS);

  /** `navigator.locks` for the tabs of one browser. */
  function fakeLocks() {
    let last: Promise<unknown> = Promise.resolve();
    return {
      request: (_name: string, _options: LockOptions, run: () => Promise<unknown>) => {
        const mine = last.then(run);
        last = mine.catch(() => {});
        return mine;
      },
    };
  }

  async function withLocks(locks: unknown, run: () => Promise<void>): Promise<void> {
    Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
    try {
      await run();
    } finally {
      delete (navigator as { locks?: unknown }).locks;
    }
  }

  it('take turns where the browser has locks, so nothing is ever written over', () =>
    withLocks(fakeLocks(), async () => {
      const browser = makeBrowser({}, () => 2, null);
      browser.events = false;
      const [one, two] = [await browser.open(), await browser.open()];
      one.getState().addReview(makeReview({ caseId: 'one', at: 1000 }));
      two.getState().addReview(makeReview({ caseId: 'two', at: 2000 }));
      await quiet(browser);
      expect(caseIds(savedState(browser.map).reviews)).toEqual(['one', 'two']);
    }), SETTLE_TIMEOUT_MS);

  it('still save where the browser refuses locks', () =>
    withLocks({ request: () => Promise.reject(new Error('SecurityError')) }, async () => {
      const { raw, map } = makeMemoryStorage();
      const tab = await openTab(raw);
      tab.getState().addReview(makeReview());
      await settle();
      expect(savedState(map).reviews).toHaveLength(1);
    }));

  it('save anyway when another tab never lets go of its lock', () => {
    const request = (_name: string, { signal }: LockOptions) =>
      new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
    return withLocks({ request }, async () => {
      const { raw, map } = makeMemoryStorage();
      const tab = await openTab(raw);
      tab.getState().addReview(makeReview({ caseId: 'first' }));
      await settle();
      tab.getState().addReview(makeReview({ caseId: 'meanwhile' }));
      await sleep(1100);
      expect(caseIds(savedState(map).reviews)).toEqual(['first', 'meanwhile']);
    });
  });

  it('do not wait for a turn while the page closes', async () => {
    const never: TabLock = () => new Promise(() => {});
    // The review screen records an open diagnosis in its own pagehide listener, after ours.
    for (const [before, after] of [[true, false], [false, true], [true, true]]) {
      const { raw, map } = makeMemoryStorage();
      const tab = createGameStore(raw, never);
      await settle();
      const page = new EventTarget();
      saveOnLeave(tab, page, new EventTarget());
      if (before) tab.getState().addReview(makeReview({ caseId: 'waiting' }));
      await settle();
      expect(map.size).toBe(0);
      page.dispatchEvent(new Event('pagehide'));
      if (after) tab.getState().addReview(makeReview({ caseId: 'on-the-way-out' }));
      // no timers: only what is already running gets to finish
      for (let i = 0; i < 50; i++) await Promise.resolve();
      expect(caseIds(savedState(map).reviews)).toEqual(caseIds(tab.getState().reviews));
    }
  });
});

describe('the write queue', () => {
  const value = (caseId: string) => ({
    state: { ...(readExport('{"version":3,"state":{"reviews":[]}}') as PersistedGameState), reviews: [makeReview({ caseId })] },
    version: 3,
  });

  it('keeps going after a write that failed before it began', async () => {
    const { raw, map } = makeMemoryStorage();
    let calls = 0;
    const storage = createSafePersistStorage(raw, {
      lock: (run) => (++calls === 1 || calls > 20 ? Promise.reject(new Error('no lock')) : run()),
    });
    await storage.setItem(SAVE_KEY, value('a'));
    expect(calls).toBe(1);
    expect(useSaveStatus.getState().problem).toBe('write');
    await storage.setItem(SAVE_KEY, value('b'));
    expect(caseIds(savedState(map).reviews)).toEqual(['b']);
  });

  it('keeps going after an error nobody expected', async () => {
    const { raw, map } = makeMemoryStorage();
    const storage = createSafePersistStorage(raw);
    const { setItem } = raw;
    raw.setItem = async () => {
      throw new Error('quota');
    };
    const stop = useSaveStatus.subscribe(() => {
      throw new Error('a broken listener');
    });
    await Promise.resolve(storage.setItem(SAVE_KEY, value('a'))).catch(() => {});
    stop();
    raw.setItem = setItem;
    await storage.setItem(SAVE_KEY, value('b'));
    expect(caseIds(savedState(map).reviews)).toEqual(['b']);
  });

  it('tries a failed write again when the page is shown or hidden, and only then', async () => {
    const { raw, map } = makeMemoryStorage();
    const tab = await openTab(raw);
    const doc = new EventTarget();
    saveOnLeave(tab, new EventTarget(), doc);
    const { setItem } = raw;
    let tries = 0;
    raw.setItem = async () => {
      tries++;
      throw new Error('quota');
    };
    tab.getState().addReview(makeReview());
    await settle();
    doc.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(tries).toBe(2);
    raw.setItem = setItem;
    doc.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(savedState(map).reviews).toHaveLength(1);
    expect(useSaveStatus.getState().problem).toBeNull();
  });
});

describe('storage check', () => {
  it('clears the notice once storage works again, even when there is nothing new to save', async () => {
    const { raw } = makeMemoryStorage();
    (await openTab(raw)).getState().addReview(makeReview());
    await settle();
    const tab = await openTab(raw);
    const doc = new EventTarget();
    saveOnLeave(tab, new EventTarget(), doc);
    const { setItem } = raw;
    const show = async () => {
      doc.dispatchEvent(new Event('visibilitychange'));
      await settle();
      return useSaveStatus.getState().problem;
    };
    raw.setItem = async () => {
      throw new Error('quota');
    };
    await checkStorage(raw);
    expect(await show()).toBe('write');
    raw.setItem = setItem;
    expect(await show()).toBeNull();
  });

  it('reports storage that refuses writes, and leaves nothing behind when it works', async () => {
    const { raw, map } = makeMemoryStorage();
    await checkStorage(raw);
    expect(useSaveStatus.getState().problem).toBeNull();
    expect(map.size).toBe(0);
    raw.setItem = async () => {
      throw new Error('blocked');
    };
    await checkStorage(raw);
    expect(useSaveStatus.getState().problem).toBe('write');
  });

  it('keeps a dismissed notice closed for the same problem and reopens it when the problem comes back', async () => {
    const { raw } = makeMemoryStorage();
    const tab = await openTab(raw);
    const { setItem } = raw;
    const fail = async () => {
      throw new Error('quota');
    };
    const review = async (caseId: string) => {
      tab.getState().addReview(makeReview({ caseId }));
      await settle();
    };
    raw.setItem = fail;
    await review('a');
    dismissSaveProblem();
    await review('b');
    expect(useSaveStatus.getState()).toEqual({ problem: 'write', dismissed: true });
    raw.setItem = setItem;
    await review('c');
    raw.setItem = fail;
    await review('d');
    expect(useSaveStatus.getState()).toEqual({ problem: 'write', dismissed: false });
  });
});

describe('export and import', () => {
  function importable(text: string): PersistedGameState {
    const save = readExport(text);
    if (typeof save === 'string') throw new Error(save);
    return save;
  }

  it('restores everything on a fresh profile', async () => {
    const from = await openTab(makeMemoryStorage().raw);
    from.getState().setSetting('onboarded', true);
    from.getState().setSetting('theme', 'dark');
    from.getState().openShift('2026-12-16');
    from.getState().startOnCall();
    const run = from.getState().onCall.run!;
    from.getState().addReview(makeReview({ caseId: run.order[0], mode: 'oncall', run: run.id }));
    from.getState().finishOnCall();
    from.getState().addReview(makeReview({ caseId: 'red', mode: 'practice', verdict: 'caught', decision: removedLine }));
    const { reviews, settings, shift, packs, earned, onCall } = from.getState();
    expect(earned).toEqual({ 'read-the-red': 1000 });
    expect(packs).toEqual([shift!]);

    const { raw, map } = makeMemoryStorage();
    const to = await openTab(raw);
    to.getState().openShift('2026-12-20');
    await settle();
    to.getState().importSave(importable(exportSave(from.getState())));
    await settle();
    expect(to.getState()).toMatchObject({ reviews, settings, shift, packs, earned, onCall });
    expect(savedState(map)).toMatchObject({ reviews, settings, shift, packs, earned, onCall });
    expect((await openTab(raw)).getState()).toMatchObject({ reviews, settings, shift, packs, earned, onCall });
  });

  it('replaces progress for good, even with a stale tab open', async () => {
    const { raw, map } = makeMemoryStorage();
    const first = await openTab(raw);
    first.getState().addReview(makeReview({ caseId: 'old' }));
    first.getState().setSetting('theme', 'dark');
    await settle();
    const stale = await openTab(raw);
    const text = JSON.stringify({ version: 2, state: { reviews: [makeReview({ caseId: 'imported' })] } });
    first.getState().importSave(importable(text));
    await settle();
    stale.getState().openShift('2026-12-16');
    await settle();
    for (const state of [savedState(map), first.getState(), stale.getState()]) {
      expect(caseIds(state.reviews)).toEqual(['imported']);
      expect(state.settings.theme).toBe('system');
    }
  });

  it('may replace a save that could not be loaded', async () => {
    const { raw, map } = makeMemoryStorage({ [SAVE_KEY]: '{"version":2,"sta' });
    const tab = await openTab(raw);
    tab.getState().importSave(importable(JSON.stringify({ version: 2, state: { reviews: [makeReview()] } })));
    await settle();
    expect(savedState(map).reviews).toHaveLength(1);
    expect(useSaveStatus.getState().problem).toBeNull();
  });

  it('rejects anything that is not an export', () => {
    const state = { reviews: [makeReview()] };
    const bad = [
      '',
      'hello',
      'null',
      '[]',
      JSON.stringify(state),
      JSON.stringify({ state }),
      JSON.stringify({ version: 2, state: {} }),
      JSON.stringify({ version: 2, state: { reviews: [{ name: 'someone else' }] } }),
      JSON.stringify({ version: 2, state }).slice(0, -5),
    ];
    for (const text of bad) expect(readExport(text)).toBe('invalid');
    expect(readExport(JSON.stringify({ version: 99, state }))).toBe('newer');
    expect(readExport(JSON.stringify({ version: 2, state: { reviews: [] } }))).toMatchObject({ reviews: [] });
  });
});
