import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { persist, type PersistStorage, type StateStorage, type StorageValue } from 'zustand/middleware';
import { resolveShift, type SavedShift } from './daily';
import { newRun, onCallState, type OnCallRun } from './oncall';
import type { Verdict } from './scoring';
import type { Review } from './stats';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface GameSettings {
  haptics: boolean;
  theme: ThemePreference;
  onboarded: boolean;
}

export interface OnCallBest {
  good: number;
  points: number;
}

export interface OnCallStore {
  run: OnCallRun | null;
  best: OnCallBest | null;
}

export interface GameState {
  hydrated: boolean;
  reviews: Review[];
  settings: GameSettings;
  shift: SavedShift | null;
  onCall: OnCallStore;
  addReview: (review: Review) => void;
  setSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  openShift: (day: string) => void;
  startOnCall: () => void;
  finishOnCall: () => void;
  reset: () => void;
}

interface PersistedGameState {
  reviews: Review[];
  settings: GameSettings;
  shift: SavedShift | null;
  onCall: OnCallStore;
}

const STORE_NAME = 'got-through-game';
const STORE_VERSION = 2;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_SETTINGS: GameSettings = {
  haptics: true,
  theme: 'system',
  onboarded: false,
};

const EMPTY_ON_CALL: OnCallStore = {
  run: null,
  best: null,
};

const VALID_VERDICTS = new Set<Verdict>([
  'caught',
  'close',
  'wrong-line',
  'got-through',
  'clean-approve',
  'false-alarm',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidDecision(value: unknown): value is Review['decision'] {
  if (!isRecord(value)) return false;
  if (value.type === 'approve') return true;
  if (value.type !== 'request-changes' || !isRecord(value.at)) return false;
  const { path, side, line } = value.at;
  return (
    typeof path === 'string' &&
    (side === 'new' || side === 'old') &&
    typeof line === 'number' &&
    Number.isFinite(line)
  );
}

function sanitizeSeconds(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

function sanitizeReview(value: unknown): Review | null {
  if (!isRecord(value)) return null;
  if (typeof value.caseId !== 'string' || value.caseId.length === 0) return null;
  if (typeof value.day !== 'string' || !DAY_RE.test(value.day)) return null;
  if (value.mode !== 'shift' && value.mode !== 'practice' && value.mode !== 'oncall') return null;
  if (typeof value.at !== 'number' || !Number.isFinite(value.at)) return null;
  if (!isValidDecision(value.decision)) return null;
  if (typeof value.verdict !== 'string' || !VALID_VERDICTS.has(value.verdict as Verdict)) return null;
  if (typeof value.hintUsed !== 'boolean') return null;
  if (value.diagnosisCorrect !== null && typeof value.diagnosisCorrect !== 'boolean') return null;
  if (typeof value.points !== 'number' || !Number.isFinite(value.points)) return null;

  const clean: Review = {
    caseId: value.caseId,
    day: value.day,
    mode: value.mode,
    at: value.at,
    seconds: sanitizeSeconds(value.seconds),
    decision: value.decision,
    verdict: value.verdict as Verdict,
    hintUsed: value.hintUsed,
    diagnosisCorrect: value.diagnosisCorrect,
    points: value.points,
  };

  if (value.mode === 'oncall' && typeof value.run === 'string' && value.run.length > 0) {
    clean.run = value.run;
  }

  return clean;
}

function reviewKey(r: Review): string {
  return r.mode === 'oncall'
    ? `${r.caseId}\0${r.mode}\0${r.day}\0${r.run ?? ''}`
    : `${r.caseId}\0${r.mode}\0${r.day}`;
}

function sanitizeSettings(raw: unknown): GameSettings {
  const settings: GameSettings = { ...DEFAULT_SETTINGS };
  if (!isRecord(raw)) return settings;
  if (typeof raw.haptics === 'boolean') settings.haptics = raw.haptics;
  if (raw.theme === 'system' || raw.theme === 'light' || raw.theme === 'dark') {
    settings.theme = raw.theme;
  }
  if (typeof raw.onboarded === 'boolean') settings.onboarded = raw.onboarded;
  return settings;
}

function sanitizeReviews(raw: unknown): Review[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Review[] = [];
  for (const item of raw) {
    const clean = sanitizeReview(item);
    if (!clean) continue;
    const key = reviewKey(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function sanitizeShift(raw: unknown): SavedShift | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.day !== 'string' || !DAY_RE.test(raw.day)) return null;
  if (!Array.isArray(raw.ids) || raw.ids.length === 0) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const id of raw.ids) {
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) return null;
    seen.add(id);
    ids.push(id);
  }
  return { day: raw.day, ids };
}

function sanitizeOnCallRun(raw: unknown): OnCallRun | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (typeof raw.startedAt !== 'number' || !Number.isFinite(raw.startedAt)) return null;
  if (!Array.isArray(raw.order)) return null;
  const order: string[] = [];
  const seen = new Set<string>();
  for (const id of raw.order) {
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    order.push(id);
  }
  if (order.length === 0) return null;
  return { id: raw.id, startedAt: raw.startedAt, order };
}

function sanitizeOnCallBest(raw: unknown): OnCallBest | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.good !== 'number' || !Number.isFinite(raw.good) || raw.good < 0) return null;
  if (typeof raw.points !== 'number' || !Number.isFinite(raw.points) || raw.points < 0) return null;
  return { good: Math.round(raw.good), points: Math.round(raw.points) };
}

function sanitizeOnCall(raw: unknown): OnCallStore {
  if (!isRecord(raw)) return { ...EMPTY_ON_CALL };
  return {
    run: sanitizeOnCallRun(raw.run),
    best: sanitizeOnCallBest(raw.best),
  };
}

function sanitizePersisted(raw: unknown): PersistedGameState {
  if (!isRecord(raw)) {
    return {
      reviews: [],
      settings: { ...DEFAULT_SETTINGS },
      shift: null,
      onCall: { ...EMPTY_ON_CALL },
    };
  }
  return {
    reviews: sanitizeReviews(raw.reviews),
    settings: sanitizeSettings(raw.settings),
    shift: sanitizeShift(raw.shift),
    onCall: sanitizeOnCall(raw.onCall),
  };
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function canUseAsyncStorage(): boolean {
  // AsyncStorage's web build touches window.localStorage, which throws during static web SSR.
  return (
    typeof window !== 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.product === 'ReactNative')
  );
}

const safeAsyncStorage: StateStorage = {
  getItem: async (name) => {
    if (!canUseAsyncStorage()) return null;
    try {
      return await AsyncStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: async (name, value) => {
    if (!canUseAsyncStorage()) return;
    try {
      await AsyncStorage.setItem(name, value);
    } catch {
      // Ignore storage write errors (e.g. quota exceeded or private browsing).
    }
  },
  removeItem: async (name) => {
    if (!canUseAsyncStorage()) return;
    try {
      await AsyncStorage.removeItem(name);
    } catch {
      // Ignore storage remove errors.
    }
  },
};

export function createSafePersistStorage(
  raw: StateStorage = safeAsyncStorage,
): PersistStorage<PersistedGameState> {
  return {
    getItem: async (name): Promise<StorageValue<PersistedGameState> | null> => {
      try {
        const text = await raw.getItem(name);
        if (text === null) return null;
        const parsed: unknown = JSON.parse(text);
        if (!isRecord(parsed) || !('state' in parsed)) return null;
        return {
          state: parsed.state as PersistedGameState,
          version: typeof parsed.version === 'number' ? parsed.version : undefined,
        };
      } catch {
        return null;
      }
    },
    setItem: async (name, value) => {
      try {
        await raw.setItem(name, JSON.stringify(value));
      } catch {
        // Ignore storage write errors.
      }
    },
    removeItem: async (name) => {
      try {
        await raw.removeItem(name);
      } catch {
        // Ignore storage remove errors.
      }
    },
  };
}

let markHydrated: (() => void) | undefined;

export const useGame = create<GameState>()(
  persist(
    (set) => {
      markHydrated = () => set({ hydrated: true });
      return {
        hydrated: false,
        reviews: [],
        settings: { ...DEFAULT_SETTINGS },
        shift: null,
        onCall: { ...EMPTY_ON_CALL },
        addReview: (review) =>
          set((state) => {
            const clean = sanitizeReview(review);
            if (!clean) return state;
            // A page of the saved pack belongs to that pack's day, even when it was submitted after
            // midnight (or after a clock or time zone change). Filed under the new day, it would
            // leave yesterday's shift unfinished, break the streak and pad today's shift.
            if (
              clean.mode === 'shift' &&
              state.shift &&
              state.shift.day !== clean.day &&
              state.shift.ids.includes(clean.caseId)
            ) {
              clean.day = state.shift.day;
            }
            const key = reviewKey(clean);
            if (state.reviews.some((r) => reviewKey(r) === key)) return state;
            return { reviews: [...state.reviews, clean] };
          }),
        setSetting: (key, value) =>
          set((state) => ({
            settings: { ...state.settings, [key]: value },
          })),
        openShift: (day) =>
          set((state) => {
            if (!DAY_RE.test(day)) return state;
            const ids = resolveShift(day, state.shift).map((c) => c.id);
            if (ids.length === 0) return state;
            if (state.shift && state.shift.day === day && sameIds(state.shift.ids, ids)) {
              return state;
            }
            return { shift: { day, ids } };
          }),
        startOnCall: () =>
          set((state) => {
            const seed = Math.max(Date.now(), (state.onCall.run?.startedAt ?? 0) + 1);
            const run = newRun(seed, state.reviews);
            return { onCall: { ...state.onCall, run } };
          }),
        finishOnCall: () =>
          set((state) => {
            if (!state.onCall.run) return state;
            const current = onCallState(state.onCall.run, state.reviews);
            if (current.handled === 0) return state;
            const prev = state.onCall.best;
            const beats =
              prev === null ||
              current.good > prev.good ||
              (current.good === prev.good && current.points > prev.points);
            if (!beats) return state;
            return {
              onCall: {
                run: state.onCall.run,
                best: { good: current.good, points: current.points },
              },
            };
          }),
        reset: () =>
          set((state) => ({
            hydrated: state.hydrated,
            reviews: [],
            settings: { ...DEFAULT_SETTINGS },
            shift: null,
            onCall: { ...EMPTY_ON_CALL },
          })),
      };
    },
    {
      name: STORE_NAME,
      version: STORE_VERSION,
      storage: createSafePersistStorage(),
      partialize: (state): PersistedGameState => ({
        reviews: state.reviews,
        settings: state.settings,
        shift: state.shift,
        onCall: state.onCall,
      }),
      migrate: (persistedState: unknown, _version: number): PersistedGameState =>
        sanitizePersisted(persistedState),
      merge: (persistedState, currentState): GameState => {
        if (persistedState === undefined || persistedState === null) {
          return { ...currentState, hydrated: true };
        }
        const clean = sanitizePersisted(persistedState);
        return {
          ...currentState,
          reviews: clean.reviews,
          settings: clean.settings,
          shift: clean.shift,
          onCall: clean.onCall,
          hydrated: true,
        };
      },
      onRehydrateStorage: () => (state, error) => {
        if (error || !state?.hydrated) {
          try {
            Promise.resolve(markHydrated?.()).catch(() => {});
          } catch {
            // Storage write failures must never prevent hydration.
          }
        }
      },
    },
  ),
);
