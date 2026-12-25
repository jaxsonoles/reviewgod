import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { persist, type PersistStorage, type StateStorage, type StorageValue } from 'zustand/middleware';
import { CASES } from './cases';
import { withEarned, type EarnedDates } from './commendations';
import { dayKey, savedShiftFor, SCHEDULE_VERSION, shiftIds, type SavedShift } from './daily';
import { newRun, onCallState, unplayedShiftIds, type OnCallRun } from './oncall';
import { reportSaveProblem, useSaveStatus } from './save-status';
import type { Verdict } from './scoring';
import { shiftDone, type Review } from './stats';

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

/** Values where the last change wins when two tabs disagree. */
export type EditKey = keyof GameSettings | 'shift';

export type EditTimes = Partial<Record<EditKey, number>>;

export interface PersistedGameState {
  reviews: Review[];
  settings: GameSettings;
  shift: SavedShift | null;
  /** The packs of the last days a shift was opened, today's included, oldest first. They decide which reviews count. */
  packs: SavedShift[];
  /** Commendations stay earned even when an update changes or removes the cases they came from. */
  earned: EarnedDates;
  onCall: OnCallStore;
  /** When all progress was last replaced on purpose (a reset or an import), 0 if never. */
  replacedAt: number;
  /** When each setting and the shift last changed. A missing key has not changed since `replacedAt`. */
  editedAt: EditTimes;
}

/**
 * A "Reset everything". Its mark is a new number each time, kept beside the save and not in it: an import, a repair or
 * any other change of the save leaves it alone. The mark is empty if there was no reset yet.
 */
export interface LastReset {
  mark: string;
  /** whether this tab did it, and not another one or an earlier visit */
  here: boolean;
}

export interface GameState extends PersistedGameState {
  hydrated: boolean;
  /** null as long as storage has not told */
  lastReset: LastReset | null;
  addReview: (review: Review) => void;
  setSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  openShift: (day: string) => void;
  startOnCall: (day?: string) => void;
  finishOnCall: () => void;
  reset: () => void;
  /** Saves the progress in memory over a save that could not be loaded. */
  startNewSave: () => void;
  /** Replaces all progress with an export that `readExport` accepted. */
  importSave: (save: PersistedGameState) => void;
}

const STORE_NAME = 'got-through-game';
/** Where the mark of the last reset is. Always written after the save it emptied, and read before the save. */
const RESET_NAME = `${STORE_NAME}.reset`;
const STORE_VERSION = 3;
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

const EDIT_KEYS: readonly EditKey[] = ['haptics', 'theme', 'onboarded', 'shift'];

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

/** The last moment a `Date` can hold. Past it a date reads "Invalid Date", and soon after `time + 1` is no later than `time`. */
const MAX_TIME = 8.64e15;
/**
 * `replacedAt` and `editedAt` are set just after the latest time in the save, so they may go a little past what a
 * review can have. From 2 ** 53 on nothing could be later, and every setting would be stuck.
 */
const MAX_CHANGE_TIME = MAX_TIME + 1e12;
/** Far more than any review can earn, and low enough that a total always stays a whole number. */
const MAX_POINTS = 10_000;

function isTime(value: unknown, max: number = MAX_TIME): value is number {
  return typeof value === 'number' && Math.abs(value) <= max;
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
  if (!isTime(value.at)) return null;
  if (!isValidDecision(value.decision)) return null;
  if (typeof value.verdict !== 'string' || !VALID_VERDICTS.has(value.verdict as Verdict)) return null;
  if (typeof value.hintUsed !== 'boolean') return null;
  if (value.diagnosisCorrect !== null && typeof value.diagnosisCorrect !== 'boolean') return null;
  if (typeof value.points !== 'number' || !(value.points >= 0 && value.points <= MAX_POINTS)) return null;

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
    points: Math.round(value.points),
  };

  if (value.mode === 'oncall' && typeof value.run === 'string' && value.run.length > 0) {
    clean.run = value.run;
  }

  return clean;
}

/** What makes two reviews the same one. The store keeps only the first of them. */
function reviewKey(r: Review): string {
  return r.mode === 'oncall'
    ? `${r.caseId}\0${r.mode}\0${r.run ?? ''}`
    : `${r.caseId}\0${r.mode}\0${r.day}`;
}

/** Whether these are one review to the store, whatever was answered in each. */
export function sameReview(a: Review, b: Review): boolean {
  return reviewKey(a) === reviewKey(b);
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
  const shift: SavedShift = { day: raw.day, ids };
  if (
    typeof raw.scheduleVersion === 'number' &&
    Number.isInteger(raw.scheduleVersion) &&
    raw.scheduleVersion > 0
  ) {
    shift.scheduleVersion = raw.scheduleVersion;
  }
  return shift;
}

function addPack(packs: readonly SavedShift[], pack: SavedShift): SavedShift[] {
  // Kept for good, like the reviews: without its pack, an old unfinished day could count as finished.
  return [...packs.filter((p) => p.day !== pack.day), pack].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** How many of a pack's cases have been reviewed on its day. */
function played(pack: SavedShift, reviews: Review[]): number {
  const done = shiftDone(reviews, pack.day);
  return pack.ids.filter((id) => done.has(id)).length;
}

/** Both sides' packs. For a day both have, the one with more of that day's reviews in it. */
function mergePacks(stored: SavedShift[], mine: SavedShift[], reviews: Review[]): SavedShift[] {
  return mine.reduce((packs, pack) => {
    const other = packs.find((p) => p.day === pack.day);
    if (other && (sameIds(other.ids, pack.ids) || played(other, reviews) >= played(pack, reviews))) return packs;
    return addPack(packs, pack);
  }, stored);
}

function sanitizePacks(raw: unknown): SavedShift[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p) => sanitizeShift(p) ?? []).reduce(addPack, []);
}

function sanitizeEarned(raw: unknown): EarnedDates {
  if (!isRecord(raw)) return {};
  const dates = Object.entries(raw).filter(([, at]) => isTime(at));
  return Object.fromEntries(dates) as EarnedDates;
}

function sanitizeOnCallRun(raw: unknown): OnCallRun | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (!isTime(raw.startedAt)) return null;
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

function sanitizeEditedAt(raw: unknown): EditTimes {
  const times: EditTimes = {};
  if (!isRecord(raw)) return times;
  for (const key of EDIT_KEYS) {
    const at = raw[key];
    if (isTime(at, MAX_CHANGE_TIME)) times[key] = at;
  }
  return times;
}

function sanitizePersisted(raw: unknown): PersistedGameState {
  if (!isRecord(raw)) {
    return {
      reviews: [],
      settings: { ...DEFAULT_SETTINGS },
      shift: null,
      packs: [],
      earned: {},
      onCall: { ...EMPTY_ON_CALL },
      replacedAt: 0,
      editedAt: {},
    };
  }
  return {
    reviews: sanitizeReviews(raw.reviews),
    settings: sanitizeSettings(raw.settings),
    shift: sanitizeShift(raw.shift),
    // A save from before version 3 has none, and its `shift` is not one: its past days keep the old rule.
    packs: sanitizePacks(raw.packs),
    earned: sanitizeEarned(raw.earned),
    onCall: sanitizeOnCall(raw.onCall),
    replacedAt: isTime(raw.replacedAt, MAX_CHANGE_TIME) ? raw.replacedAt : 0,
    editedAt: sanitizeEditedAt(raw.editedAt),
  };
}

/** Turns a stored state of any version into a current one, on load and again before every write. */
function migrateSave(raw: unknown, _version: number): PersistedGameState {
  const save = sanitizePersisted(raw);
  // Before `earned` was saved, commendations were worked out from the reviews each time.
  if (isRecord(raw) && !isRecord(raw.earned)) save.earned = withEarned({}, save.reviews, save.packs);
  return save;
}

/** The part of the store that is saved. */
function toSave(state: PersistedGameState): PersistedGameState {
  return {
    reviews: state.reviews,
    settings: state.settings,
    shift: state.shift,
    packs: state.packs,
    earned: state.earned,
    onCall: state.onCall,
    replacedAt: state.replacedAt,
    editedAt: state.editedAt,
  };
}

function editTime(save: PersistedGameState, key: EditKey): number {
  return save.editedAt[key] ?? save.replacedAt;
}

/** The `editedAt` for a change to `key` made now. Always moves forward, even if the clock went back. */
function edited(state: PersistedGameState, key: EditKey): { editedAt: EditTimes } {
  return { editedAt: { ...state.editedAt, [key]: Math.max(Date.now(), editTime(state, key) + 1) } };
}

/** The latest time anywhere in a save, which can be in the future if the clock was ever wrong. */
function latestTime(save: PersistedGameState): number {
  return save.reviews.reduce(
    (latest, r) => Math.max(latest, r.at),
    Math.max(save.replacedAt, save.onCall.run?.startedAt ?? 0, ...Object.values(save.editedAt)),
  );
}

/** The `replacedAt` for a reset or import made now: later than everything it replaces. */
function replacementTime(state: PersistedGameState): number {
  return Math.max(Date.now(), latestTime(state) + 1);
}

/** Moves a reset or import to a later time, and the changes made since then with it. */
function replacedLater(save: PersistedGameState, replacedAt: number): PersistedGameState {
  const editedAt: EditTimes = {};
  for (const key of EDIT_KEYS) {
    const at = save.editedAt[key];
    if (at !== undefined) editedAt[key] = Math.max(at, replacedAt + 1);
  }
  return { ...save, replacedAt, editedAt };
}

/** Both sides' commendations, each with its first date. */
function mergeEarned(a: EarnedDates, b: EarnedDates): EarnedDates {
  // A Map, because on an object `constructor` or `__proto__` is there before anyone earns it.
  const out = new Map(Object.entries(a));
  for (const [id, at] of Object.entries(b)) out.set(id, Math.min(at, out.get(id) ?? at));
  return Object.fromEntries(out);
}

function betterBest(a: OnCallBest | null, b: OnCallBest | null): OnCallBest | null {
  if (!a || !b) return a ?? b;
  return b.good > a.good || (b.good === a.good && b.points > a.points) ? b : a;
}

function withOnCallBest(onCall: OnCallStore, reviews: Review[], onlyIfOver: boolean): OnCallStore {
  if (!onCall.run) return onCall;
  const current = onCallState(onCall.run, reviews);
  if (current.handled === 0 || (onlyIfOver && !current.over)) return onCall;
  const best = betterBest(onCall.best, { good: current.good, points: current.points });
  return best === onCall.best ? onCall : { run: onCall.run, best };
}

/** Stored reviews in their order, with the ones only `mine` has slotted in by time after what `mine` had before them. */
function mergeReviews(stored: Review[], mine: Review[]): Review[] {
  const place = new Map(stored.map((r, i) => [reviewKey(r), i]));
  const out: Review[] = [];
  let next = 0;
  for (const r of mine) {
    const at = place.get(reviewKey(r));
    if (at !== undefined) {
      while (next <= at) out.push(stored[next++]);
    } else {
      while (next < stored.length && stored[next].at <= r.at) out.push(stored[next++]);
      out.push(r);
    }
  }
  return [...out, ...stored.slice(next)];
}

/** What a reset or import at `cutoff` leaves of an older save: only what was made after it. */
function madeAfter(save: PersistedGameState, cutoff: number): Pick<PersistedGameState, 'reviews' | 'packs' | 'earned' | 'onCall'> {
  if (save.replacedAt >= cutoff) return save;
  const { run } = save.onCall;
  const { shift } = save;
  const opened = shift && editTime(save, 'shift') > cutoff ? shift.day : null;
  const reviews = save.reviews.filter((r) => r.at > cutoff);
  return {
    reviews,
    // Packs carry no time, but the shift does. Its pack stays even when the other save has a newer shift.
    packs: save.packs.filter((p) => p.day === opened),
    // Not by date: a new review may have completed one that rests on the replaced reviews. The merge works
    // out what the reviews that are left have earned.
    earned: {},
    onCall: { run: run && run.startedAt > cutoff ? run : null, best: null },
  };
}

/**
 * Combines this tab's progress with what is in storage, which another tab may have written since.
 * Each field has its own rule. A new field that only grows should be read through `madeAfter`, so that a
 * tab that slept through a reset cannot bring old progress back; one where the last change wins needs an EditKey.
 *
 * Merging must only ever add: a tie goes to `stored`, and merging the result again changes nothing. Tabs that
 * repair each other's writes rely on that to stop.
 */
export function mergeSaves(stored: PersistedGameState, mine: PersistedGameState): PersistedGameState {
  const replacedAt = Math.max(stored.replacedAt, mine.replacedAt);
  const a = madeAfter(stored, replacedAt);
  const b = madeAfter(mine, replacedAt);
  const latest = (key: EditKey) => (editTime(mine, key) > editTime(stored, key) ? mine : stored);

  const editedAt: EditTimes = {};
  for (const key of EDIT_KEYS) {
    const at = latest(key).editedAt[key];
    if (at !== undefined) editedAt[key] = at;
  }
  const reviews = mergeReviews(a.reviews, b.reviews);
  let { shift } = latest('shift');
  let packs = mergePacks(a.packs, b.packs, reviews);
  if (shift) {
    // The shift and its day's pack are one thing: the one more reviews were made in, or else the newer shift.
    // Only a save from version 2 has a shift without a pack, and stays that way until a day is opened.
    const { day } = shift;
    const pack = packs.find((p) => p.day === day);
    if (pack && played(pack, reviews) > played(shift, reviews)) shift = pack;
    else if (pack || latest('shift').packs.some((p) => p.day === day)) packs = addPack(packs, shift);
  }
  return {
    reviews,
    settings: {
      haptics: latest('haptics').settings.haptics,
      theme: latest('theme').settings.theme,
      onboarded: latest('onboarded').settings.onboarded,
    },
    shift,
    packs,
    // The two sides' reviews can earn one together that neither had.
    earned: withEarned(mergeEarned(a.earned, b.earned), reviews, packs),
    onCall: {
      run: (b.onCall.run?.startedAt ?? 0) > (a.onCall.run?.startedAt ?? 0) ? b.onCall.run : a.onCall.run,
      // Two tabs can end a run together, each without the other's last reviews. The best of that run is not worked
      // out here: a third tab may hold a newer run, and the result would depend on which two were merged first.
      // `finishOnCall` records it when the outcome or the On call screen shows the run, or a new run starts.
      best: betterBest(a.onCall.best, b.onCall.best),
    },
    replacedAt,
    editedAt,
  };
}

/** Out of a million, so that two resets differ and yet the number is far too common to tell players apart. */
function newMark(last: LastReset | null): string {
  const mark = Math.floor(Math.random() * 1e6);
  return String(String(mark) === last?.mark ? (mark + 1) % 1e6 : mark);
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

/** Storage that can list its keys, which is what it takes to find the copies kept of damaged saves. */
export interface KeyedStorage extends StateStorage {
  keys?: () => readonly string[] | Promise<readonly string[]>;
}

const asyncStorage: KeyedStorage = {
  keys: async () => (canUseAsyncStorage() ? AsyncStorage.getAllKeys() : []),
  getItem: async (name) => {
    if (!canUseAsyncStorage()) return null;
    return AsyncStorage.getItem(name);
  },
  setItem: async (name, value) => {
    if (!canUseAsyncStorage()) return;
    await AsyncStorage.setItem(name, value);
  },
  removeItem: async (name) => {
    if (!canUseAsyncStorage()) return;
    await AsyncStorage.removeItem(name);
  },
};

function parseSave(text: string): StorageValue<PersistedGameState> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || !isRecord(parsed.state)) return null;
    return {
      state: parsed.state as unknown as PersistedGameState,
      version: typeof parsed.version === 'number' ? parsed.version : undefined,
    };
  } catch {
    return null;
  }
}

/** The player's progress as text, in the same shape as the save itself. */
export function exportSave(state: PersistedGameState): string {
  return JSON.stringify({ state: toSave(state), version: STORE_VERSION });
}

/** Reads an export back, or says why it cannot be used. */
export function readExport(text: string): PersistedGameState | 'invalid' | 'newer' {
  const parsed = parseSave(text);
  if (!parsed || parsed.version === undefined || !Array.isArray(parsed.state.reviews)) return 'invalid';
  if (parsed.version > STORE_VERSION) return 'newer';
  const save = migrateSave(parsed.state, parsed.version);
  if (parsed.state.reviews.length > 0 && save.reviews.length === 0) return 'invalid';
  return save;
}

interface SaveRead {
  text: string | null;
  save: StorageValue<PersistedGameState> | null;
  /** why there is no `save`, or null when it loaded or there is none yet */
  problem: 'unreadable' | 'corrupt' | null;
}

/** Runs a read, merge and write while no other tab is in the middle of one. */
export type TabLock = (run: () => Promise<void>) => Promise<void>;

/** How long to wait for a lock. A write takes milliseconds, so a tab that holds it longer is stuck. */
const LOCK_WAIT_MS = 1000;

/** Without locks (React Native, old browsers) tabs can still write over each other, and repair it on the next load. */
const tabLock: TabLock = async (run) => {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return run();
  let started = false;
  const wait = new AbortController();
  const timer = setTimeout(() => wait.abort(), LOCK_WAIT_MS);
  try {
    await locks.request(STORE_NAME, { signal: wait.signal }, () => {
      started = true;
      clearTimeout(timer);
      return run();
    });
  } catch (error) {
    if (started) throw error;
    // The browser refuses locks, for example in a sandboxed frame, or another tab never let go of this one.
    await run();
  } finally {
    clearTimeout(timer);
  }
};

interface SaveStorageOptions {
  /** A write found progress that this tab does not have yet. */
  onBehind?: () => void;
  /** A reset or import was stored under a later time than this tab gave it. */
  onReplaced?: (replacedAt: number) => void;
  lock?: TabLock;
}

export interface SaveStorage extends PersistStorage<PersistedGameState> {
  /**
   * Call before saving a reset or import: that save replaces what is stored instead of merging with it.
   * With `reset`, the mark of a reset, that is stored after it. The copies kept of damaged saves are deleted too, and
   * none is made of what it replaces.
   */
  replaceNext: (options?: { reset?: string }) => void;
  /** True until the reset or import is stored. Until then, what is stored is out of date. */
  isReplacing: () => boolean;
  /** The mark of the last reset as of the last load, empty if there was none, null if it could not be read yet. */
  readReset: () => string | null;
  /** Set while the page closes: there is no time to wait for other tabs, so what is waiting is written at once. */
  setClosing: (closing: boolean) => void;
}

/**
 * Storage that never throws and never overwrites progress it has not seen. Every write first reads what is
 * there and merges it in, unless the player is replacing their progress on purpose. If the read fails, nothing
 * is written until one works or the player replaces their progress. Problems go to `useSaveStatus`.
 */
export function createSafePersistStorage(
  raw: KeyedStorage = asyncStorage,
  { onBehind, onReplaced, lock = tabLock }: SaveStorageOptions = {},
): SaveStorage {
  let queued: StorageValue<PersistedGameState> | null = null;
  let writing = false;
  let closing = false;
  /** Whether this tab has loaded a save, or found that there is none. */
  let loaded = false;
  let backedUp: string | null = null;
  // Resets and imports asked for, and how many of them are stored. Times cannot tell: clocks go back.
  let replacements = 0;
  let replaced = 0;
  /** The number of the last replacement that is a reset, 0 if none, and its mark. */
  let resetFrom = 0;
  let resetMark = '';
  let knownMark: string | null = null;
  /** Goes up with each load and with each mark this tab stores. A load that has been overtaken read an old mark. */
  let markReads = 0;

  const read = async (name: string): Promise<SaveRead> => {
    let text: string | null = null;
    // One retry: a failed or half-written read can be fine a moment later.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        text = await raw.getItem(name);
      } catch {
        continue;
      }
      const save = text === null ? null : parseSave(text);
      if (text !== null && !save) continue;
      loaded = true;
      const { problem } = useSaveStatus.getState();
      if (problem === 'unreadable' || problem === 'corrupt') reportSaveProblem(null);
      return { text, save, problem: null };
    }
    return { text, save: null, problem: text === null ? 'unreadable' : 'corrupt' };
  };

  const backUp = async (name: string, text: string): Promise<void> => {
    if (backedUp === text) return;
    await raw.setItem(`${name}.corrupt-${Date.now()}`, text);
    backedUp = text;
  };

  /** Deletes the copies kept of damaged saves. They hold reviews, and a reset promises that none are left. */
  const forgetBackups = async (name: string): Promise<void> => {
    try {
      const keys = (await raw.keys?.()) ?? [];
      await Promise.all(keys.filter((key) => key.startsWith(`${name}.corrupt-`)).map((key) => raw.removeItem(key)));
      backedUp = null;
    } catch {
      // The reset itself is stored. A copy that cannot be deleted must not undo that.
    }
  };

  const storeMark = async (mark: string): Promise<void> => {
    try {
      await raw.setItem(RESET_NAME, mark);
    } catch {
      // The reset itself is stored, and this tab knows of it. Other tabs load the empty save and keep their notes. The
      // mark of an earlier reset has to go, or this tab would take that for another one. A missing mark is no reset.
      try {
        await raw.removeItem(RESET_NAME);
      } catch {
        // Then this tab clears its notes once more on its next load.
      }
    }
  };

  const readMark = async (): Promise<string | null> => {
    try {
      const mark = await raw.getItem(RESET_NAME);
      return mark && /^\d{1,6}$/.test(mark) ? mark : '';
    } catch {
      return null;
    }
  };

  const writeQueued = async (name: string): Promise<void> => {
    const { text, save: stored, problem } = await read(name);
    // Taken after the read, so changes made while it ran are saved in the same write.
    const value = queued;
    if (!value) return;
    queued = null;
    // Whether `value` holds a reset or import that is not stored yet: the player chose to give up what is there.
    const replacement = replacements;
    const replaces = replacement > replaced;
    const resets = resetFrom > replaced;
    let state = value.state;
    if (problem) {
      // A damaged save may be written over once this tab has loaded a good one, which it still has in memory.
      if (!replaces && (problem === 'unreadable' || !loaded)) return reportSaveProblem(problem);
      if (text !== null && !resets) {
        try {
          await backUp(name, text);
        } catch (error) {
          if (!replaces) throw error;
        }
      }
    }
    if (stored) {
      // An old tab must not downgrade a save from a newer build. The two would also migrate it back and forth.
      const version = stored.version ?? STORE_VERSION;
      if (version > STORE_VERSION && !replaces) return reportSaveProblem('outdated');
      const theirs = migrateSave(stored.state, version);
      if (replaces) {
        // Later than all it replaces, so that a tab still holding the old progress cannot bring it back.
        const replacedAt = Math.max(state.replacedAt, latestTime(theirs) + 1);
        if (replacedAt > state.replacedAt) state = replacedLater(state, replacedAt);
      } else {
        state = mergeSaves(theirs, state);
      }
    }
    const next = JSON.stringify({ ...value, state });
    // Writing the same text again is only useful to find out whether storage works again.
    if (next !== text || useSaveStatus.getState().problem === 'write') {
      await raw.setItem(name, next);
      loaded = true;
      reportSaveProblem(null);
    }
    if (replaces) {
      if (resets) {
        const mark = resetMark;
        await storeMark(mark);
        knownMark = mark;
        markReads++;
        await forgetBackups(name);
      }
      replaced = replacement;
      if (!isReplacing() && state !== value.state) onReplaced?.(state.replacedAt);
    } else if (stored && JSON.stringify(state) !== JSON.stringify(value.state)) {
      onBehind?.();
    }
  };

  const isReplacing = () => replacements > replaced;

  const writeAll = async (name: string, take: TabLock): Promise<void> => {
    while (queued) {
      const next = queued;
      try {
        await take(() => writeQueued(name));
      } catch {
        // For example a full disk or private browsing. The next change saves everything again.
        reportSaveProblem('write');
      } finally {
        // Dropped if it never got as far as being written, or this would loop forever.
        if (queued === next) queued = null;
      }
    }
  };
  const now: TabLock = (run) => run();

  return {
    getItem: async (name): Promise<StorageValue<PersistedGameState> | null> => {
      // Before the save. A tab that resets stores the mark last, so whoever finds a new one here finds its save as well.
      const turn = ++markReads;
      const mark = await readMark();
      const { save, problem } = await read(name);
      // Without a save a new mark has to wait: the pages would start over on the old one. The first is safe to know.
      if (turn === markReads && (!problem || knownMark === null)) knownMark = mark ?? knownMark;
      // Once a save has loaded, a bad read costs nothing yet: progress is in memory and the next write retries.
      if (problem && !loaded) reportSaveProblem(problem);
      return save;
    },
    setItem: async (name, value) => {
      queued = value;
      if (closing) return writeAll(name, now);
      if (writing) return;
      writing = true;
      try {
        await writeAll(name, lock);
      } finally {
        writing = false;
      }
    },
    removeItem: async (name) => {
      try {
        await raw.removeItem(name);
      } catch {
        // Ignore storage remove errors.
      }
    },
    replaceNext: ({ reset } = {}) => {
      replacements++;
      if (reset === undefined) return;
      resetFrom = replacements;
      resetMark = reset;
    },
    isReplacing,
    readReset: () => knownMark,
    setClosing: (value) => {
      closing = value;
      if (closing) void writeAll(STORE_NAME, now);
    },
  };
}

/** What the store and its storage need from each other. */
interface StoreLink {
  storage: () => SaveStorage;
  /** Saves what is in memory. Also marks the store as hydrated, for when loading failed. */
  save?: () => void;
  /** The last load found that storage lacks something this tab has. */
  ahead?: boolean;
}

const buildStore = (storage: PersistStorage<PersistedGameState>, link: StoreLink) => create<GameState>()(
  persist(
    (write, get) => {
      // `persist` saves after every set(), so a change that returns the same state must not reach it.
      const set = (change: (state: GameState) => Partial<GameState>) => {
        const next = change(get());
        if (next !== get()) return write(next);
      };
      const replace = (change: (state: GameState) => Partial<GameState>, options?: { reset?: string }) => {
        link.storage().replaceNext(options);
        return set(change);
      };
      link.save = () => write({ hydrated: true });
      return {
        hydrated: false,
        lastReset: null,
        reviews: [],
        settings: { ...DEFAULT_SETTINGS },
        shift: null,
        packs: [],
        earned: {},
        onCall: { ...EMPTY_ON_CALL },
        replacedAt: 0,
        editedAt: {},
        addReview: (review) =>
          set((state) => {
            const clean = sanitizeReview(review);
            if (!clean) return state;
            const key = reviewKey(clean);
            if (state.reviews.some((r) => reviewKey(r) === key)) return state;
            const reviews = [...state.reviews, clean];
            const earned = withEarned(state.earned, reviews, state.packs);
            const run = state.onCall.run;
            if (clean.mode === 'oncall' && run && clean.run === run.id) {
              const onCall = withOnCallBest(state.onCall, reviews, true);
              if (onCall !== state.onCall) return { reviews, earned, onCall };
            }
            return { reviews, earned };
          }),
        setSetting: (key, value) =>
          set((state) => {
            if (state.settings[key] === value) return state;
            return { settings: { ...state.settings, [key]: value }, ...edited(state, key) };
          }),
        openShift: (day) =>
          set((state) => {
            if (!DAY_RE.test(day)) return state;
            const kept = state.packs.find((p) => p.day === day);
            const done = shiftDone(state.reviews, day);
            const saved = savedShiftFor(day, state.shift, state.packs, done);
            const ids = shiftIds(day, saved, done);
            if (ids.length === 0) return state;
            if (state.shift?.day === day && sameIds(state.shift.ids, ids) && kept && sameIds(kept.ids, ids)) {
              return state;
            }
            // A pack that is only opened again keeps the version that dealt it.
            const scheduleVersion = saved && sameIds(saved.ids, ids) ? saved.scheduleVersion : SCHEDULE_VERSION;
            const shift: SavedShift = { day, ids, scheduleVersion };
            return { shift, packs: addPack(state.packs, shift), ...edited(state, 'shift') };
          }),
        startOnCall: (day) =>
          set((state) => {
            const today = day && DAY_RE.test(day) ? day : dayKey();
            const seed = Math.max(Date.now(), (state.onCall.run?.startedAt ?? 0) + 1);
            const defer = unplayedShiftIds(today, state.reviews, state.shift, state.packs);
            const run = newRun(seed, state.reviews, CASES, defer);
            return { onCall: { ...state.onCall, run } };
          }),
        finishOnCall: () =>
          set((state) => {
            const onCall = withOnCallBest(state.onCall, state.reviews, false);
            return onCall === state.onCall ? state : { onCall };
          }),
        reset: () => {
          const mark = newMark(get().lastReset);
          return replace(
            (state) => ({
              hydrated: state.hydrated,
              lastReset: { mark, here: true },
              reviews: [],
              settings: { ...DEFAULT_SETTINGS },
              shift: null,
              packs: [],
              earned: {},
              onCall: { ...EMPTY_ON_CALL },
              replacedAt: replacementTime(state),
              editedAt: {},
            }),
            // "This deletes every review on this device": the copies of damaged saves hold reviews too.
            { reset: mark },
          );
        },
        startNewSave: () => replace((state) => ({ replacedAt: replacementTime(state), editedAt: {} })),
        importSave: (save) =>
          replace((state) => ({ ...toSave(save), replacedAt: replacementTime(state), editedAt: {} })),
      };
    },
    {
      name: STORE_NAME,
      version: STORE_VERSION,
      storage,
      partialize: (state): PersistedGameState => toSave(state),
      migrate: migrateSave,
      merge: (persistedState, currentState): GameState => {
        link.ahead = false;
        const mark = link.storage().readReset();
        let { lastReset } = currentState;
        // What this tab replaced is not stored yet, so storage does not know of its reset either.
        const replacing = link.storage().isReplacing();
        if (mark !== null && mark !== lastReset?.mark && !(replacing && lastReset)) lastReset = { mark, here: false };
        if (persistedState === undefined || persistedState === null || replacing) return { ...currentState, lastReset, hydrated: true };
        // A reload can run while this tab has changes that are not written yet, or that another tab wrote over.
        const stored = sanitizePersisted(persistedState);
        const merged = mergeSaves(stored, toSave(currentState));
        link.ahead = JSON.stringify(merged) !== JSON.stringify(stored);
        return { ...currentState, ...merged, lastReset, hydrated: true };
      },
      onRehydrateStorage: () => (state, error) => {
        if (error || !state?.hydrated || link.ahead) {
          link.ahead = false;
          try {
            Promise.resolve(link.save?.()).catch(() => {});
          } catch {
            // Storage write failures must never prevent hydration.
          }
        }
      },
    },
  ),
);

export type GameStore = ReturnType<typeof buildStore>;

/** The storage in use now, which tests swap. */
const storageOf = (store: GameStore) => store.persist.getOptions().storage as SaveStorage;

export function createGameStore(raw?: KeyedStorage, lock?: TabLock): GameStore {
  const store: GameStore = buildStore(
    createSafePersistStorage(raw, {
      onBehind: () => void store.persist.rehydrate(),
      onReplaced: (replacedAt) => store.setState((state) => replacedLater(toSave(state), replacedAt)),
      lock,
    }),
    { storage: () => storageOf(store) },
  );
  return store;
}

/**
 * Loads what another tab saved, or that it did a reset, as soon as that is stored. If what is stored lacks something
 * this tab has, because the two wrote at the same moment, one write puts it back. Tabs cannot wake each other forever:
 * after a load a tab has all that was stored, and it writes only if it has more, so every repair brings them closer to
 * the same save.
 */
export function syncTabs(store: GameStore, target: Pick<EventTarget, 'addEventListener'>): void {
  target.addEventListener('storage', (event) => {
    const { key } = event as StorageEvent;
    if (key === STORE_NAME || key === RESET_NAME) void store.persist.rehydrate();
  });
}

/**
 * Writes what is still waiting when the page closes, and tries a failed save again each time the page is
 * shown or hidden.
 */
export function saveOnLeave(
  store: GameStore,
  page: Pick<EventTarget, 'addEventListener'>,
  doc: Pick<EventTarget, 'addEventListener'>,
): void {
  page.addEventListener('pagehide', () => storageOf(store).setClosing(true));
  // The page can come back from the browser's back and forward cache. In there it did not hear what other tabs stored.
  page.addEventListener('pageshow', (event) => {
    storageOf(store).setClosing(false);
    if ((event as PageTransitionEvent).persisted) void store.persist.rehydrate();
  });
  doc.addEventListener('visibilitychange', () => {
    if (useSaveStatus.getState().problem) store.setState({});
  });
}

/** Tries one small write, so a browser that blocks storage is noticed before there is progress to lose. */
export async function checkStorage(raw: StateStorage = asyncStorage): Promise<void> {
  const key = `${STORE_NAME}.check`;
  try {
    await raw.setItem(key, '1');
    await raw.removeItem(key);
  } catch {
    if (!useSaveStatus.getState().problem) reportSaveProblem('write');
  }
}

export const useGame = createGameStore();

// Web only: React Native has a `window` too, but without events.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && typeof document !== 'undefined') {
  syncTabs(useGame, window);
  saveOnLeave(useGame, window, document);
  const stop = useGame.persist.onFinishHydration(() => {
    stop();
    void checkStorage();
  });
}
