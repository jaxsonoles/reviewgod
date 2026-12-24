import { create } from 'zustand';

/**
 * Why progress is not being saved right now.
 * - unreadable: reading the save failed, so what is in it is unknown
 * - corrupt: the save was read but is damaged
 * - outdated: the save was made by a newer build than this one
 * - write: storage refused the last write
 */
export type SaveProblem = 'unreadable' | 'corrupt' | 'outdated' | 'write';

interface SaveStatus {
  problem: SaveProblem | null;
}

/** Kept apart from the game store, where every change is itself saved. */
export const useSaveStatus = create<SaveStatus>()(() => ({ problem: null }));

export function reportSaveProblem(problem: SaveProblem | null): void {
  if (useSaveStatus.getState().problem !== problem) useSaveStatus.setState({ problem });
}
