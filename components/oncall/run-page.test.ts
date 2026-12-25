/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CASES, TUTORIAL_CASE_ID } from '@/lib/game/cases';
import { LAUNCH_DAY } from '@/lib/game/daily';
import type { OnCallRun } from '@/lib/game/oncall';
import type { Review } from '@/lib/game/stats';
import { mockPlatform, mockReactNative, resetPlatformMock } from '../test-mocks';

mockReactNative();
const { openedRun, rememberRun, runPage } = await import('./run-page');

const ids = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID).slice(0, 6).map((c) => c.id);
const run: OnCallRun = { id: 'run-2', startedAt: 2, order: ids };

const answered = (caseId: string, verdict: Review['verdict'] = 'clean-approve', runId = run.id): Review => ({
  caseId,
  day: LAUNCH_DAY,
  mode: 'oncall',
  run: runId,
  at: 1000,
  seconds: 20,
  decision: { type: 'approve' },
  verdict,
  hintUsed: false,
  diagnosisCorrect: null,
  points: 100,
});

describe('runPage', () => {
  it('opens a page of the run this tab opened it in, wherever it is in the order', () => {
    expect(runPage(ids[3], run, [answered(ids[0])], run.id)).toEqual({ pos: 2, existing: null });
  });

  it('is not a page of a new run when this tab opened it in an older one, even if the new run waits at it', () => {
    expect(runPage(ids[0], run, [], 'run-1')).toBeNull();
  });

  it('opens only the page the run waits at when this tab has not opened it before', () => {
    expect(runPage(ids[1], run, [answered(ids[0])], null)).toEqual({ pos: 2, existing: null });
    expect(runPage(ids[2], run, [answered(ids[0])], null)).toBeNull();
  });

  it('takes the page that waits with or without the cases of an open shift', () => {
    const defer = new Set([ids[0]]);
    expect(runPage(ids[0], run, [], null, defer)).toEqual({ pos: 1, existing: null });
    expect(runPage(ids[1], run, [], null, defer)).toEqual({ pos: 1, existing: null });
    expect(runPage(ids[2], run, [], null, defer)).toBeNull();
  });

  it('shows the answer given in this run, whatever this tab remembers, and never one from another run', () => {
    const reviews = [answered(ids[2], 'got-through', 'run-1'), answered(ids[0]), answered(ids[2])];
    for (const opened of [null, 'run-1', run.id]) expect(runPage(ids[2], run, reviews, opened)).toEqual({ pos: 2, existing: reviews[2] });
    expect(runPage(ids[3], run, [answered(ids[3], 'got-through', 'run-1')], null)).toBeNull();
  });

  it('has no open page once the run is over, or for a case that is not in it', () => {
    const lost = ids.slice(0, 3).map((id) => answered(id, 'got-through'));
    expect(runPage(ids[3], run, lost, run.id)).toBeNull();
    expect(runPage(ids[1], run, lost, run.id)).toEqual({ pos: 2, existing: lost[1] });
    expect(runPage(TUTORIAL_CASE_ID, run, [], run.id)).toBeNull();
  });

  it('ignores duplicate reviews and reviews recorded after the third miss', () => {
    const dup = answered(ids[0], 'caught');
    const second = answered(ids[1], 'got-through');
    const third = answered(ids[2], 'got-through');
    const fourth = answered(ids[3], 'got-through');
    const afterOver = answered(ids[4], 'caught');
    const reviews = [answered(ids[0], 'clean-approve'), dup, second, third, fourth, afterOver];

    expect(runPage(ids[1], run, reviews, run.id)).toEqual({ pos: 2, existing: second });
    expect(runPage(ids[3], run, reviews, run.id)).toEqual({ pos: 4, existing: fourth });
    expect(runPage(ids[4], run, reviews, run.id)).toBeNull();
  });
});

describe('the run a tab opened a case in', () => {
  const data = new Map<string, string>();
  const sessionStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };

  beforeEach(() => {
    data.clear();
    Object.assign(globalThis, { window: { sessionStorage } });
  });
  afterEach(() => {
    resetPlatformMock();
    Reflect.deleteProperty(globalThis, 'window');
  });

  it('is kept in the storage of the tab, and the last one counts', () => {
    expect(openedRun('case-a')).toBeNull();
    rememberRun('case-a', 'run-1');
    rememberRun('case-a', 'run-2');
    expect(openedRun('case-a')).toBe('run-2');
    expect([...data]).toEqual([['got-through-oncall:case-a', 'run-2']]);
  });

  it('is found again after a reload', () => {
    data.set('got-through-oncall:case-b', 'run-1');
    expect(openedRun('case-b')).toBe('run-1');
  });

  it('is kept in memory where the browser refuses storage, and on a phone', () => {
    const refuse = () => {
      throw new Error('blocked');
    };
    Object.assign(globalThis, { window: { sessionStorage: { getItem: refuse, setItem: refuse } } });
    expect(openedRun('case-c')).toBeNull();
    rememberRun('case-c', 'run-1');
    expect(openedRun('case-c')).toBe('run-1');

    mockPlatform.OS = 'ios';
    Reflect.deleteProperty(globalThis, 'window');
    rememberRun('case-d', 'run-1');
    expect(openedRun('case-d')).toBe('run-1');
  });
});
