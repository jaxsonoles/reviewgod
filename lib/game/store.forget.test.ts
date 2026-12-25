/// <reference types="bun" />
import { afterEach, describe, expect, it } from 'bun:test';
import { useSaveStatus } from './save-status';
import type { Review } from './stats';
import { createGameStore, type KeyedStorage } from './store';

const SAVE_KEY = 'got-through-game';
const COPY = `${SAVE_KEY}.corrupt-`;

const review: Review = {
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
};

/** A save cut off half way through, as a crash during a write leaves it. */
const DAMAGED = JSON.stringify({ version: 3, state: { reviews: [review] } }).slice(0, -9);

function memoryStorage(initial: Record<string, string>, { keys = true, failRemove = false } = {}) {
  const map = new Map(Object.entries(initial));
  const raw: KeyedStorage = {
    getItem: async (name) => map.get(name) ?? null,
    setItem: async (name, value) => void map.set(name, value),
    removeItem: async (name) => {
      if (failRemove) throw new Error('storage is read-only');
      map.delete(name);
    },
  };
  if (keys) raw.keys = async () => [...map.keys()];
  return { map, raw };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
const copies = (map: Map<string, string>) => [...map.keys()].filter((key) => key.startsWith(COPY));

afterEach(() => useSaveStatus.setState({ problem: null, dismissed: false }));

describe('the copies kept of damaged saves', () => {
  it('are deleted by a reset, which promises that no review is left on the device', async () => {
    const { map, raw } = memoryStorage({ [SAVE_KEY]: DAMAGED, 'another-app': 'kept' });
    const tab = createGameStore(raw);
    await settle();
    expect(useSaveStatus.getState().problem).toBe('corrupt');

    tab.getState().startNewSave();
    await settle();
    expect(copies(map)).toHaveLength(1);
    expect(map.get(copies(map)[0])).toBe(DAMAGED);

    tab.getState().reset();
    await settle();
    expect(copies(map)).toEqual([]);
    expect(JSON.parse(map.get(SAVE_KEY)!).state.reviews).toEqual([]);
    expect(map.get('another-app')).toBe('kept');
  });

  it('are not made when the reset itself writes over a damaged save', async () => {
    const { map, raw } = memoryStorage({ [SAVE_KEY]: DAMAGED, [`${COPY}1`]: 'an older copy' });
    const tab = createGameStore(raw);
    await settle();

    tab.getState().reset();
    await settle();
    expect(copies(map)).toEqual([]);
    expect(JSON.parse(map.get(SAVE_KEY)!).state.reviews).toEqual([]);
    expect(useSaveStatus.getState().problem).toBeNull();
  });

  it('are kept by an import and by starting a new save, which make no such promise', async () => {
    const { map, raw } = memoryStorage({ [SAVE_KEY]: DAMAGED });
    const tab = createGameStore(raw);
    await settle();

    tab.getState().startNewSave();
    await settle();
    tab.getState().importSave({ ...tab.getState(), reviews: [review] });
    await settle();
    expect(copies(map)).toHaveLength(1);
    expect(JSON.parse(map.get(SAVE_KEY)!).state.reviews).toHaveLength(1);
  });

  it('are deleted by a reset that an import follows before either is stored', async () => {
    const { map, raw } = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 3, state: { reviews: [] } }), [`${COPY}1`]: 'x' });
    const tab = createGameStore(raw);
    await settle();

    tab.getState().reset();
    tab.getState().importSave({ ...tab.getState(), reviews: [review] });
    await settle();
    expect(copies(map)).toEqual([]);
    expect(JSON.parse(map.get(SAVE_KEY)!).state.reviews).toHaveLength(1);
  });

  it('do not stop a reset when they cannot be listed or deleted', async () => {
    for (const options of [{ keys: false }, { failRemove: true }]) {
      const { map, raw } = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 3, state: { reviews: [review] } }), [`${COPY}1`]: 'x' }, options);
      const tab = createGameStore(raw);
      await settle();
      expect(tab.getState().reviews).toHaveLength(1);

      tab.getState().reset();
      await settle();
      expect(JSON.parse(map.get(SAVE_KEY)!).state.reviews).toEqual([]);
      expect(tab.getState().reviews).toEqual([]);
      expect(copies(map)).toHaveLength(1);
      expect(useSaveStatus.getState().problem).toBeNull();
    }
  });
});
