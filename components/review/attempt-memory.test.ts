/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import { mockPlatform, mockReactNative, resetPlatformMock } from '../test-mocks';

mockReactNative();
const { attemptKeyFor, forgetAttempt, NEW_ATTEMPT, recallAttempt, rememberAttempt } = await import('./attempt-memory');

const STORAGE_PREFIX = 'got-through-attempt:';

function makeStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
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

let keySeq = 0;
const usedKeys: string[] = [];
function freshKey(tag = 'k'): string {
  const key = `attempt-memory-test:${tag}:${++keySeq}`;
  usedKeys.push(key);
  return key;
}

describe('attempt-memory', () => {
  beforeEach(() => {
    resetPlatformMock();
    Reflect.deleteProperty(globalThis, 'window');
  });

  afterEach(() => {
    for (const k of usedKeys.splice(0)) forgetAttempt(k);
    resetPlatformMock();
    Reflect.deleteProperty(globalThis, 'window');
  });

  it('returns NEW_ATTEMPT for an unknown key', () => {
    const { storage } = makeStorage();
    Object.assign(globalThis, { window: { sessionStorage: storage } });
    expect(recallAttempt(freshKey('unknown'))).toEqual(NEW_ATTEMPT);
  });

  it('merges partial patches, mirrors them to sessionStorage, and forgets both copies', () => {
    const { data, storage } = makeStorage();
    Object.assign(globalThis, { window: { sessionStorage: storage } });
    const key = freshKey('roundtrip');

    rememberAttempt(key, { hintUsed: true });
    expect(recallAttempt(key)).toEqual({ ms: 0, hintUsed: true });

    rememberAttempt(key, { ms: 4250 });
    expect(recallAttempt(key)).toEqual({ ms: 4250, hintUsed: true });
    expect(JSON.parse(data.get(STORAGE_PREFIX + key)!)).toEqual({ ms: 4250, hintUsed: true });

    forgetAttempt(key);
    expect(data.has(STORAGE_PREFIX + key)).toBe(false);
    expect(recallAttempt(key)).toEqual(NEW_ATTEMPT);
  });

  it('recalls an attempt persisted in sessionStorage across a reload and merges subsequent patches', () => {
    const key = freshKey('reloaded');
    const { storage } = makeStorage({
      [STORAGE_PREFIX + key]: JSON.stringify({ ms: 12_000, hintUsed: true }),
    });
    Object.assign(globalThis, { window: { sessionStorage: storage } });

    expect(recallAttempt(key)).toEqual({ ms: 12_000, hintUsed: true });

    rememberAttempt(key, { ms: 15_500 });
    expect(recallAttempt(key)).toEqual({ ms: 15_500, hintUsed: true });
  });

  it('sanitizes corrupted, malformed, and partially invalid text in sessionStorage', () => {
    const cases: [string, string, { ms: number; hintUsed: boolean }][] = [
      ['broken JSON', '{not valid json', NEW_ATTEMPT],
      ['JSON null', 'null', NEW_ATTEMPT],
      ['JSON primitive number', '42', NEW_ATTEMPT],
      ['JSON string', '"hello"', NEW_ATTEMPT],
      ['JSON array', '[]', NEW_ATTEMPT],
      ['negative ms', JSON.stringify({ ms: -500, hintUsed: true }), { ms: 0, hintUsed: true }],
      ['string ms', JSON.stringify({ ms: '1000', hintUsed: true }), { ms: 0, hintUsed: true }],
      ['truthy non-boolean hintUsed', JSON.stringify({ ms: 900, hintUsed: 'yes' }), { ms: 900, hintUsed: false }],
      ['numeric hintUsed', JSON.stringify({ ms: 900, hintUsed: 1 }), { ms: 900, hintUsed: false }],
      ['missing hintUsed', JSON.stringify({ ms: 3300 }), { ms: 3300, hintUsed: false }],
      ['missing ms', JSON.stringify({ hintUsed: true }), { ms: 0, hintUsed: true }],
    ];

    for (const [label, raw, expected] of cases) {
      const key = freshKey(label);
      const { storage } = makeStorage({ [STORAGE_PREFIX + key]: raw });
      Object.assign(globalThis, { window: { sessionStorage: storage } });
      expect(recallAttempt(key), label).toEqual(expected);
    }
  });

  it('works cleanly in memory when window or sessionStorage is missing', () => {
    // No window at all
    const k1 = freshKey('no-window');
    expect(recallAttempt(k1)).toEqual(NEW_ATTEMPT);
    rememberAttempt(k1, { ms: 700, hintUsed: true });
    expect(recallAttempt(k1)).toEqual({ ms: 700, hintUsed: true });
    forgetAttempt(k1);
    expect(recallAttempt(k1)).toEqual(NEW_ATTEMPT);

    // window exists without sessionStorage
    Object.assign(globalThis, { window: {} });
    const k2 = freshKey('no-storage');
    rememberAttempt(k2, { ms: 1100 });
    expect(recallAttempt(k2)).toEqual({ ms: 1100, hintUsed: false });
    forgetAttempt(k2);
    expect(recallAttempt(k2)).toEqual(NEW_ATTEMPT);
  });

  it('does not touch sessionStorage on non-web platforms even when window.sessionStorage is present', () => {
    mockPlatform.OS = 'ios';
    let touched = false;
    const storage: Storage = {
      length: 0,
      clear: () => {},
      key: () => null,
      getItem: () => {
        touched = true;
        return JSON.stringify({ ms: 9999, hintUsed: true });
      },
      setItem: () => {
        touched = true;
      },
      removeItem: () => {
        touched = true;
      },
    };
    Object.assign(globalThis, { window: { sessionStorage: storage } });

    const key = freshKey('native');
    expect(recallAttempt(key)).toEqual(NEW_ATTEMPT);
    rememberAttempt(key, { ms: 500, hintUsed: true });
    expect(recallAttempt(key)).toEqual({ ms: 500, hintUsed: true });
    forgetAttempt(key);
    expect(recallAttempt(key)).toEqual(NEW_ATTEMPT);
    expect(touched).toBe(false);
  });

  it('survives a sessionStorage getter that throws (e.g. sandboxed iframe or private browsing)', () => {
    const lockedWindow = {};
    Object.defineProperty(lockedWindow, 'sessionStorage', {
      get() {
        throw new Error('SecurityError');
      },
    });
    Object.assign(globalThis, { window: lockedWindow });

    const key = freshKey('locked-getter');
    expect(recallAttempt(key)).toEqual(NEW_ATTEMPT);
    expect(() => rememberAttempt(key, { ms: 2000, hintUsed: true })).not.toThrow();
    expect(recallAttempt(key)).toEqual({ ms: 2000, hintUsed: true });
    expect(() => forgetAttempt(key)).not.toThrow();
    expect(recallAttempt(key)).toEqual(NEW_ATTEMPT);
  });

  it('survives sessionStorage.getItem, setItem, and removeItem throwing and keeps the in-memory copy working', () => {
    const throwingStorage: Storage = {
      length: 0,
      clear: () => {
        throw new Error('blocked');
      },
      key: () => null,
      getItem: () => {
        throw new Error('read failed');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('remove failed');
      },
    };
    Object.assign(globalThis, { window: { sessionStorage: throwingStorage } });

    const key = freshKey('throwing-methods');
    expect(recallAttempt(key)).toEqual(NEW_ATTEMPT);
    expect(() => rememberAttempt(key, { ms: 4000, hintUsed: true })).not.toThrow();
    expect(recallAttempt(key)).toEqual({ ms: 4000, hintUsed: true });
    expect(() => forgetAttempt(key)).not.toThrow();
    expect(recallAttempt(key)).toEqual(NEW_ATTEMPT);
  });

  it('omits the calendar day from on-call and practice attempt keys across midnight, and keeps shiftDay for shifts', () => {
    try {
      setSystemTime(new Date(2026, 11, 16, 23, 59, 0));
      const onCallBefore = attemptKeyFor({ mode: 'oncall', caseId: 'c1', run: 'run-1', retry: false, shiftDay: null });
      const practiceBefore = attemptKeyFor({ mode: 'practice', caseId: 'c1', run: null, retry: false, shiftDay: null });
      const retryBefore = attemptKeyFor({ mode: 'practice', caseId: 'c1', run: null, retry: true, shiftDay: null });
      const shiftDay1 = attemptKeyFor({ mode: 'shift', caseId: 'c1', run: null, retry: false, shiftDay: '2026-12-16' });

      setSystemTime(new Date(2026, 11, 17, 0, 1, 0));
      const onCallAfter = attemptKeyFor({ mode: 'oncall', caseId: 'c1', run: 'run-1', retry: false, shiftDay: null });
      const practiceAfter = attemptKeyFor({ mode: 'practice', caseId: 'c1', run: null, retry: false, shiftDay: null });
      const retryAfter = attemptKeyFor({ mode: 'practice', caseId: 'c1', run: null, retry: true, shiftDay: null });
      const shiftDay2 = attemptKeyFor({ mode: 'shift', caseId: 'c1', run: null, retry: false, shiftDay: '2026-12-17' });

      expect(onCallAfter).toBe(onCallBefore);
      expect(practiceAfter).toBe(practiceBefore);
      expect(retryAfter).toBe(retryBefore);
      expect(retryBefore).not.toBe(practiceBefore);
      expect(shiftDay1).not.toBe(shiftDay2);
    } finally {
      setSystemTime();
    }
  });
});
