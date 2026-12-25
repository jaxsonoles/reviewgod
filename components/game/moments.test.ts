/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { CASES } from '@/lib/game/cases';
import { LAUNCH_DAY } from '@/lib/game/daily';
import type { Review } from '@/lib/game/stats';
import { createSafePersistStorage, useGame } from '@/lib/game/store';
import { NO_MOMENTS, recordReview } from './moments';

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    caseId: CASES[0].id,
    day: LAUNCH_DAY,
    mode: 'practice',
    at: 1_000,
    seconds: 25,
    decision: { type: 'approve' },
    verdict: 'clean-approve',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 100,
    ...overrides,
  };
}

describe('recordReview', () => {
  const saved = new Map<string, string>();
  const storage: StateStorage = {
    getItem: (name) => saved.get(name) ?? null,
    setItem: (name, value) => void saved.set(name, value),
    removeItem: (name) => void saved.delete(name),
  };

  beforeEach(() => {
    saved.clear();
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

  it('exports an empty NO_MOMENTS sentinel', () => {
    expect(NO_MOMENTS).toEqual({ rankUp: null, earned: [] });
  });

  it('saves a valid review, returns the sanitized copy, and reports no moments when no threshold is crossed', () => {
    const res = recordReview(makeReview({ seconds: 12.6, points: 100 }));
    expect(res.review.seconds).toBe(13);
    expect(res.moments).toEqual(NO_MOMENTS);
    expect(useGame.getState().reviews).toEqual([res.review]);
  });

  it('returns NO_MOMENTS and skips saving for duplicate or malformed reviews', () => {
    const first = makeReview({ caseId: CASES[0].id, points: 100 });
    recordReview(first);

    // Duplicate (same caseId, mode, day)
    const dup = recordReview({ ...first, points: 600 });
    expect(dup.added).toBe(false);
    expect(dup.moments).toEqual(NO_MOMENTS);
    expect(useGame.getState().reviews.length).toBe(1);

    // Malformed (bad day format / empty caseId)
    const badDay = recordReview(makeReview({ caseId: CASES[1].id, day: 'not-a-day', points: 600 }));
    expect(badDay.moments).toEqual(NO_MOMENTS);
    const badId = recordReview(makeReview({ caseId: '', points: 600 }));
    expect(badId.moments).toEqual(NO_MOMENTS);
    expect(useGame.getState().reviews.length).toBe(1);
  });

  for (const where of [{ mode: 'shift' }, { mode: 'practice' }, { mode: 'oncall', run: 'run-1' }] as const) {
    it(`gives back the saved review, not the new one, for a page that was answered before (${where.mode})`, () => {
      const first = recordReview(makeReview({ ...where, verdict: 'got-through', points: 0 }));
      expect(first).toMatchObject({ added: true, review: { verdict: 'got-through', points: 0 } });
      const second = recordReview(makeReview({ ...where, at: 2_000, verdict: 'caught', points: 150 }));
      expect(second).toEqual({ review: first.review, moments: NO_MOMENTS, added: false });
      expect(useGame.getState().reviews).toEqual([first.review]);
    });
  }

  it('reports rankUp only on the review that crosses into a higher rank', () => {
    // 400 points stays Intern (min 0)
    const r1 = recordReview(makeReview({ caseId: CASES[0].id, points: 400, at: 1000 }));
    expect(r1.moments.rankUp).toBeNull();

    // +100 -> 500 crosses Junior Engineer (min 500)
    const r2 = recordReview(makeReview({ caseId: CASES[1].id, points: 100, at: 2000 }));
    expect(r2.moments.rankUp?.id).toBe('junior');

    // +100 -> 600 stays Junior Engineer
    const r3 = recordReview(makeReview({ caseId: CASES[2].id, points: 100, at: 3000 }));
    expect(r3.moments.rankUp).toBeNull();
  });

  it('does not trigger a rankUp from a practice retry of an already-reviewed case', () => {
    recordReview(makeReview({ caseId: CASES[0].id, day: LAUNCH_DAY, points: 450, at: 1000 }));
    const retry = recordReview(makeReview({ caseId: CASES[0].id, day: '2026-12-17', points: 200, at: 2000 }));
    expect(retry.moments.rankUp).toBeNull();
  });

  it('reports newly earned commendations once and never re-reports them on later reviews', () => {
    const hardBug = CASES.find((c) => c.kind === 'bug' && c.difficulty === 3)!;
    expect(hardBug).toBeDefined();

    // Flagging a removed line on a hard bug without hints earns both read-the-red and unassisted-hard
    const hit = recordReview(
      makeReview({
        caseId: hardBug.id,
        decision: { type: 'request-changes', at: { path: hardBug.answer[0].path, side: 'old', line: 1 } },
        verdict: 'caught',
        hintUsed: false,
        points: 500,
        at: 2000,
      }),
    );

    const ids = hit.moments.earned.map((c) => c.id);
    expect(ids).toContain('read-the-red');
    expect(ids).toContain('unassisted-hard');
    expect(hit.moments.rankUp?.id).toBe('junior');

    // A second review that also meets the same conditions does not re-earn already earned commendations.
    const anotherHard = CASES.find((c) => c.kind === 'bug' && c.difficulty === 3 && c.id !== hardBug.id)!;
    const second = recordReview(
      makeReview({
        caseId: anotherHard.id,
        decision: { type: 'request-changes', at: { path: anotherHard.answer[0].path, side: 'old', line: 1 } },
        verdict: 'caught',
        hintUsed: false,
        points: 200,
        at: 3000,
      }),
    );
    const secondIds = second.moments.earned.map((c) => c.id);
    expect(secondIds).not.toContain('read-the-red');
    expect(secondIds).not.toContain('unassisted-hard');
  });
});
