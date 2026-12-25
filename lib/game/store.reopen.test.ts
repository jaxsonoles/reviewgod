/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { CASES } from './cases';
import saveV2 from './fixtures/save-v2.json';
import { stats, uptimeStrip } from './stats';
import { createGameStore, type PersistedGameState } from './store';

const SAVE_KEY = 'got-through-game';

function memoryStorage(initial: Record<string, string>): StateStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: async (name) => map.get(name) ?? null,
    setItem: async (name, value) => void map.set(name, value),
    removeItem: async (name) => void map.delete(name),
  };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

const judge = ({ reviews, packs }: PersistedGameState, today: string, days: number) => ({
  streak: stats(reviews, today, CASES, { packs }).streak,
  strip: uptimeStrip(reviews, today, days, CASES, packs).map((d) => d.state),
});

const reviewedOn = (day: string) =>
  saveV2.state.reviews.filter((r) => r.mode === 'shift' && r.day === day).map((r) => r.caseId);

// A version 2 save has no packs for its past days. If the device date goes back to one of them (a flight west
// just after midnight, a corrected clock), the queue opens that day again.
describe('opening a day again that was played before packs were saved', () => {
  it('keeps a finished day finished, with the pack that was reviewed', async () => {
    const tab = createGameStore(memoryStorage({ [SAVE_KEY]: JSON.stringify(saveV2) }));
    await settle();
    const before = judge(tab.getState(), '2026-12-19', 4);
    expect(before.strip.slice(0, 3)).toEqual(['ok', 'ok', 'ok']);

    for (const day of ['2026-12-16', '2026-12-17', '2026-12-18']) {
      tab.getState().openShift(day);
      const pack = tab.getState().packs.find((p) => p.day === day)!;
      expect([...pack.ids].sort()).toEqual([...new Set(reviewedOn(day))].sort());
      expect(tab.getState().shift).toEqual(pack);
    }
    expect(judge(tab.getState(), '2026-12-19', 4)).toEqual(before);
  });

  it('keeps the reviews of an unfinished day in its pack and deals the open slots', async () => {
    const day = '2026-12-18';
    const some = saveV2.state.reviews.filter((r) => r.day !== day || reviewedOn(day).indexOf(r.caseId) < 2);
    const old = { version: 2, state: { ...saveV2.state, reviews: some, shift: null } };
    const tab = createGameStore(memoryStorage({ [SAVE_KEY]: JSON.stringify(old) }));
    await settle();

    tab.getState().openShift(day);
    const { ids } = tab.getState().packs.find((p) => p.day === day)!;
    expect(ids.slice(0, 2)).toEqual(reviewedOn(day).slice(0, 2));
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(ids.every((id) => CASES.some((c) => c.id === id))).toBe(true);
  });

  it('deals a fresh pack for a day with no reviews', async () => {
    const tab = createGameStore(memoryStorage({ [SAVE_KEY]: JSON.stringify(saveV2) }));
    await settle();
    tab.getState().openShift('2026-12-25');
    const pack = tab.getState().packs.find((p) => p.day === '2026-12-25')!;
    expect(pack.ids).toHaveLength(5);
    expect(pack.scheduleVersion).toBeGreaterThan(0);
  });
});
