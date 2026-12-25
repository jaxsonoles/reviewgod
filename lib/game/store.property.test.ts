/// <reference types="bun" />
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import * as fc from 'fast-check';
import { CASES } from './cases';
import { commendations } from './commendations';
import { addDays, DAILY_PACK_SIZE, LAUNCH_DAY, resolveShift, shiftIds } from './daily';
import { history, hostileReviews, reviewKey, reviewOf, runs } from './fixtures/arbitraries';
import saveV2 from './fixtures/save-v2.json';
import { newRun, onCallState } from './oncall';
import { useSaveStatus } from './save-status';
import { shareText, shiftDone, stats, uptimeStrip, type Review } from './stats';
import { createGameStore, exportSave, mergeSaves, readExport, type GameStore, type PersistedGameState, type TabLock } from './store';

// Property tests run many cases each. On a busy machine one can pass Bun's default of 5 seconds without
// anything being wrong.
setDefaultTimeout(30_000);

const SAVE_KEY = 'got-through-game';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const noLock: TabLock = (run) => run();

afterEach(() => useSaveStatus.setState({ problem: null, dismissed: false }));

const saved = (state: PersistedGameState): PersistedGameState => JSON.parse(exportSave(state)).state;
const sorted = (o: object) => Object.fromEntries(Object.entries(o).sort());

/** Lets every storage read and write that is waiting finish. The fake storage below needs no timers. */
async function flush() {
  for (let i = 0; i < 60; i++) await Promise.resolve();
}

/** A tab opened on a browser that holds `text` as its save. */
async function openTab(text: string | null) {
  useSaveStatus.setState({ problem: null, dismissed: false });
  const map = new Map(text === null ? [] : [[SAVE_KEY, text]]);
  const raw = {
    getItem: async (name: string) => map.get(name) ?? null,
    setItem: async (name: string, value: string) => void map.set(name, value),
    removeItem: async (name: string) => void map.delete(name),
  };
  const tab = createGameStore(raw, noLock);
  await flush();
  return { tab, map };
}

// ---------------------------------------------------------------------------------------------------------
// Saves made by playing: the actions of the real store, on a clock the test controls.

type Action = { type: 'open' | 'page' | 'practice' | 'setting' | 'startCall' | 'answerCall' | 'finishCall' | 'reset'; day: number; pick: number };

const action = (...extra: Action['type'][]): fc.Arbitrary<Action> =>
  fc.record({
    type: fc.constantFrom<Action['type']>('open', 'page', 'page', 'page', 'page', 'page', 'practice', 'practice', 'setting', 'startCall', 'answerCall', 'answerCall', 'finishCall', ...extra),
    day: fc.nat({ max: 2 }),
    pick: fc.nat({ max: 59 }),
  });
const actions = (...extra: Action['type'][]) => fc.array(action(...extra), { maxLength: 14, size: 'max' });

const EMPTY: PersistedGameState = {
  reviews: [],
  settings: { haptics: true, theme: 'system', onboarded: false },
  shift: null,
  packs: [],
  earned: {},
  onCall: { run: null, best: null },
  replacedAt: 0,
  editedAt: {},
};

/** One store for all played saves. Its lock never opens, so it only ever works in memory. */
const memory: GameStore = createGameStore(
  { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
  () => new Promise(() => {}),
);

/** What a tab that loaded `from` holds after `steps`, which are made at `start`, `start + 10` and so on. */
function play(from: PersistedGameState, steps: Action[], start: number): PersistedGameState {
  const realNow = Date.now;
  let now = start;
  Date.now = () => now;
  try {
    memory.setState({ ...EMPTY, ...structuredClone(from) });
    for (const { type, day: offset, pick } of steps) {
      const day = addDays(LAUNCH_DAY, offset);
      const { packs, onCall, ...game } = memory.getState();
      const review = (id: string | undefined, where: Pick<Review, 'mode' | 'run'>) => {
        const c = CASES.find((x) => x.id === id);
        if (!c) return;
        const attempt = { pick: pick % 4 === 0 ? 'approve' : 'elsewhere', hintUsed: pick % 5 === 0, diagnosisCorrect: false, wait: 1 } as const;
        const made = reviewOf(c, attempt, now, { day, ...where });
        const hit = c.answer.length > 0 && pick % 4 > 1;
        game.addReview(hit ? { ...made, decision: { type: 'request-changes', at: c.answer[0] }, verdict: 'caught', points: 100 } : made);
      };
      if (type === 'open') game.openShift(day);
      else if (type === 'page') review(packs.find((p) => p.day === day)?.ids[pick % 5], { mode: 'shift' });
      else if (type === 'practice') review(CASES[pick % 12].id, { mode: 'practice' });
      else if (type === 'setting') {
        if (pick % 3 === 0) game.setSetting('haptics', pick % 2 === 0);
        else if (pick % 3 === 1) game.setSetting('theme', (['dark', 'light', 'system'] as const)[pick % 5 % 3]);
        else game.setSetting('onboarded', true);
      } else if (type === 'startCall') game.startOnCall();
      else if (type === 'answerCall') {
        if (!onCall.run) game.startOnCall();
        const run = memory.getState().onCall.run!;
        review(run.order[pick % 6], { mode: 'oncall', run: run.id });
        if (pick % 2) game.finishOnCall();
      } else if (type === 'finishCall') game.finishOnCall();
      else game.reset();
      now += 10;
    }
    return saved(memory.getState());
  } finally {
    Date.now = realNow;
  }
}

/** The same save, played on in three tabs that do not see each other. No two of them act in the same millisecond. */
const threeTabs = (...extra: Action['type'][]) =>
  fc
    .tuple(actions(), actions(...extra), actions(...extra), actions(...extra), fc.nat({ max: 15 }), fc.nat({ max: 15 }))
    .map(([before, a, b, c, lateB, lateC]) => {
      const base = play(EMPTY, before, 1000);
      return { base, tabs: [play(base, a, 2001), play(base, b, 2002 + lateB * 10), play(base, c, 2003 + lateC * 10)] as const };
    });

/** Whether a page made since `base` was made in more than one of the tabs. */
function samePageTwice({ base, tabs }: { base: PersistedGameState; tabs: readonly PersistedGameState[] }): boolean {
  const old = new Set(base.reviews.map((r) => JSON.stringify(r)));
  const made = tabs.flatMap((t) => t.reviews.filter((r) => !old.has(JSON.stringify(r))).map(reviewKey));
  return new Set(made).size < made.length;
}

// ---------------------------------------------------------------------------------------------------------
// Saves that nobody could have made.

const junk = fc.oneof(
  fc.jsonValue({ maxDepth: 2 }),
  fc.constantFrom<unknown>(null, true, '', 'x', '__proto__', '2026-12-16', '2026-99-99', '0000-00-00', 0, -1, 0.5, 2 ** 53, 1e308, -1e308, [], {}, [null], [[]]),
);

type Place = [holder: Record<string, unknown>, key: string];

/** Every value inside a JSON value, as the object or array it is in and its key. */
function places(value: unknown): Place[] {
  if (typeof value !== 'object' || value === null) return [];
  const holder = value as Record<string, unknown>;
  return Object.keys(holder).flatMap((key) => [[holder, key] as Place, ...places(holder[key])]);
}

/** Sets a key as JSON.parse would: `__proto__` is a key like any other. */
const put = (holder: object, key: string, value: unknown) =>
  Object.defineProperty(holder, key, { value, enumerable: true, configurable: true, writable: true });

const playedText = actions().map((steps) => exportSave(play(EMPTY, steps, 1000)));

/** A real save with some values, anywhere in it, replaced by junk or by their neighbour, removed, or renamed to `__proto__`. */
const brokenText = fc
  .tuple(
    fc.oneof(playedText, fc.constant(JSON.stringify(saveV2))),
    fc.array(fc.tuple(fc.nat(), fc.constantFrom('replace', 'replace', 'replace', 'remove', 'rename', 'repeat'), junk), { minLength: 1, maxLength: 6 }),
  )
  .map(([text, changes]) => {
    const save: unknown = JSON.parse(text);
    for (const [where, how, value] of changes) {
      const all = places(save);
      if (all.length === 0) break;
      const [holder, key] = all[where % all.length];
      if (how === 'replace') put(holder, key, structuredClone(value));
      else if (how === 'repeat') put(holder, key, structuredClone(Object.values(holder)[0]));
      else {
        if (how === 'rename') put(holder, '__proto__', holder[key]);
        if (Array.isArray(holder)) holder.splice(Number(key), 1);
        else delete holder[key];
      }
    }
    return JSON.stringify(save);
  });

const anyText = fc.oneof(
  { weight: 1, arbitrary: fc.string() },
  { weight: 1, arbitrary: fc.json() },
  { weight: 1, arbitrary: fc.jsonValue().map((state) => JSON.stringify({ version: 3, state })) },
  { weight: 2, arbitrary: fc.tuple(playedText, fc.nat()).map(([text, n]) => text.slice(0, n % text.length)) },
  { weight: 5, arbitrary: brokenText },
);

/** Uses a loaded save the way the screens do, and checks that nothing in it breaks them. */
function checkUsable(state: PersistedGameState) {
  const { reviews, packs, earned, shift, onCall, settings } = state;
  const today = '2026-12-18';
  const s = stats(reviews, today, CASES, { packs });
  for (const n of [s.reviewed, s.caught, s.gotThrough, s.falseAlarms, s.streak, s.bestStreak]) {
    expect(Number.isSafeInteger(n) && n >= 0).toBe(true);
  }
  expect(s.streak).toBeLessThanOrEqual(s.bestStreak);
  for (const rate of [s.uptime, s.catchRate]) if (rate !== null) expect(rate >= 0 && rate <= 1).toBe(true);

  expect(uptimeStrip(reviews, today, 30, CASES, packs)).toHaveLength(30);
  for (const c of commendations(reviews, CASES, { packs, earned })) {
    if (c.earnedAt !== null) expect(Number.isFinite(c.earnedAt)).toBe(true);
  }
  expect(newRun(1, reviews).order).toHaveLength(CASES.length - 1);
  if (onCall.run) {
    const run = onCallState(onCall.run, reviews);
    expect(run.over).toBe(run.nextId === null);
    expect(run.budgetLeft).toBeGreaterThanOrEqual(0);
  }
  expect(['system', 'light', 'dark']).toContain(settings.theme);
  expect([typeof settings.haptics, typeof settings.onboarded]).toEqual(['boolean', 'boolean']);

  const days = new Set([today, ...reviews.map((r) => r.day), ...packs.map((p) => p.day), ...(shift ? [shift.day] : [])]);
  for (const day of days) {
    expect(day).toMatch(DAY);
    expect(shareText(day, reviews, packs)).toStartWith('Got Through #');
    const pack = packs.find((p) => p.day === day) ?? shift;
    expect(resolveShift(day, pack)).toHaveLength(DAILY_PACK_SIZE);
    expect(shiftIds(day, pack, shiftDone(reviews, day))).toHaveLength(DAILY_PACK_SIZE);
  }
  for (const { ids } of [...packs, ...(shift ? [shift] : [])]) {
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  }
  expect(new Set(packs.map((p) => p.day)).size).toBe(packs.length);
  expect(new Set(reviews.map(reviewKey)).size).toBe(reviews.length);
}

describe('any text at all in storage', () => {
  it('loads without an error into progress that every part of the game can use', async () => {
    await fc.assert(
      fc.asyncProperty(anyText, async (text) => {
        const { tab } = await openTab(text);
        expect(tab.getState().hydrated).toBe(true);
        checkUsable(tab.getState());
        // and it can still be played
        const before = tab.getState().reviews.length;
        tab.getState().addReview(reviewOf(CASES[0], { pick: 'approve', hintUsed: false, diagnosisCorrect: false, wait: 1 }, 5, { day: '2030-01-01', mode: 'practice' }));
        tab.getState().openShift('2030-01-01');
        expect(tab.getState().reviews).toHaveLength(before + 1);
        expect(tab.getState().shift?.ids).toHaveLength(DAILY_PACK_SIZE);
        checkUsable(tab.getState());
      }),
      runs(120),
    );
  }, 30_000);

  it('is never written over when it could not be read, not even by playing on', async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.string(), fc.tuple(playedText, fc.nat()).map(([text, n]) => text.slice(0, n % text.length))), async (text) => {
        const { tab, map } = await openTab(text);
        expect(useSaveStatus.getState().problem).toBe('corrupt');
        tab.getState().setSetting('haptics', false);
        await flush();
        expect(map.get(SAVE_KEY)).toBe(text);
      }),
      runs(80),
    );
  });

  it('is refused as an import, or read as progress that every part of the game can use', async () => {
    await fc.assert(
      fc.property(anyText, (text) => {
        const read = readExport(text);
        if (typeof read === 'string') expect(['invalid', 'newer']).toContain(read);
        else {
          checkUsable(read);
          // What was read is clean: reading it again changes nothing.
          expect(readExport(exportSave(read))).toEqual(read);
        }
      }),
      runs(200),
    );
  });

  it('that is broken in the settings alone costs no reviews', async () => {
    await fc.assert(
      fc.property(actions(), fc.constantFrom('settings', 'shift', 'onCall', 'editedAt', 'replacedAt', 'packs', 'earned'), junk, (steps, field, value) => {
        const save = play(EMPTY, steps, 1000);
        const read = readExport(JSON.stringify({ version: 3, state: { ...save, [field]: value } })) as PersistedGameState;
        expect(read.reviews).toEqual(save.reviews);
      }),
      runs(150),
    );
  });
});

describe('a save from an older version', () => {
  /** Version 1 had no `seconds`, version 2 no `packs` or `earned`. */
  const older = (version: 1 | 2, reviews: unknown[]) =>
    JSON.stringify({
      version,
      state: { reviews: version === 1 ? reviews.map((r) => (typeof r === 'object' && r ? { ...r, seconds: undefined } : r)) : reviews, settings: { haptics: false } },
    });

  it('keeps every valid review in its order, with the days and the points they stand for', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(1 as const, 2 as const), history(), async (version, h) => {
        const want = version === 1 ? h.reviews.map((r) => ({ ...r, seconds: null })) : h.reviews;
        const { tab, map } = await openTab(older(version, h.reviews));
        const { reviews, packs, earned } = tab.getState();
        expect(reviews).toEqual(want);
        expect(stats(reviews, h.today, CASES, { packs })).toEqual(stats(h.reviews, h.today, CASES));
        const medals = commendations(h.reviews).flatMap((c) => (c.earnedAt === null ? [] : [[c.id, c.earnedAt]]));
        expect(earned).toEqual(Object.fromEntries(medals));
        expect(readExport(older(version, h.reviews))).toMatchObject({ earned });
        tab.getState().setSetting('onboarded', true);
        await flush();
        expect(JSON.parse(map.get(SAVE_KEY)!)).toMatchObject({ version: 3, state: { reviews: want } });
      }),
      runs(60),
    );
  });

  it('loses only the reviews that are broken', async () => {
    const field = fc.constantFrom('caseId', 'day', 'mode', 'at', 'decision', 'verdict', 'hintUsed', 'diagnosisCorrect', 'points');
    const wrong = fc.constantFrom<unknown>({}, [], ['x'], { type: 'request-changes' }, { type: 'reject' }, undefined);
    await fc.assert(
      fc.property(history(), fc.array(fc.tuple(fc.nat(), fc.oneof(fc.record({ field, wrong }), junk)), { maxLength: 8 }), (h, breaks) => {
        const list: { ok: boolean; value: unknown }[] = h.reviews.map((value) => ({ ok: true, value }));
        for (const [where, broken] of breaks) {
          const isField = typeof broken === 'object' && broken !== null && 'field' in broken && 'wrong' in broken;
          if (isField && h.reviews.length === 0) continue;
          const value = isField ? { ...h.reviews[where % h.reviews.length], [String(broken.field)]: broken.wrong } : broken;
          list.splice(where % (list.length + 1), 0, { ok: false, value });
        }
        const read = readExport(older(2, list.map((x) => x.value)));
        if (h.reviews.length === 0 && list.length > 0) expect(read).toBe('invalid');
        else expect((read as PersistedGameState).reviews).toEqual(h.reviews);
      }),
      runs(150),
    );
  });
});

describe('two saves combined', () => {
  it('are the same in either order, when no page was reviewed in both', async () => {
    await fc.assert(
      fc.property(threeTabs('reset'), (made) => {
        fc.pre(!samePageTwice(made));
        const [a, b] = made.tabs;
        const [ab, ba] = [mergeSaves(a, b), mergeSaves(b, a)];
        expect({ ...ab, earned: sorted(ab.earned) }).toEqual({ ...ba, earned: sorted(ba.earned) });
      }),
      runs(200),
    );
  });

  it('keep every page of both once, and for a page that both have, the review that was stored first', async () => {
    await fc.assert(
      fc.property(threeTabs(), ({ tabs: [stored, mine] }) => {
        const merged = mergeSaves(stored, mine);
        const keys = merged.reviews.map(reviewKey);
        expect(new Set(keys).size).toBe(keys.length);
        expect(new Set(keys)).toEqual(new Set([...stored.reviews, ...mine.reviews].map(reviewKey)));
        // `stored` keeps its reviews and their order, so what counted as a first attempt there still does.
        const own = new Set(stored.reviews.map(reviewKey));
        expect(merged.reviews.filter((r) => own.has(reviewKey(r)))).toEqual(stored.reviews);
      }),
      runs(200),
    );
  });

  it('keep every commendation of both, at its first date or earlier', async () => {
    await fc.assert(
      fc.property(threeTabs(), ({ tabs: [a, b] }) => {
        const { earned } = mergeSaves(a, b);
        for (const [id, at] of [...Object.entries(a.earned), ...Object.entries(b.earned)]) expect(earned[id]).toBeLessThanOrEqual(at);
      }),
      runs(150),
    );
  });

  it('change nothing when they are the same save, or when one is already in the other', async () => {
    await fc.assert(
      fc.property(threeTabs('reset'), ({ base, tabs: [a, b] }) => {
        expect(mergeSaves(a, a)).toEqual(a);
        const both = mergeSaves(a, b);
        for (const part of [a, b, both]) expect(mergeSaves(both, part)).toEqual(both);
        // An old copy of the save, from before the last pages, adds nothing either.
        expect(mergeSaves(a, base)).toEqual(a);
      }),
      runs(200),
    );
  });

  it('never bring back what a reset removed', async () => {
    await fc.assert(
      fc.property(threeTabs(), actions(), ({ tabs: [a, b] }, since) => {
        const cutoff = 1_000_000;
        const reset = play(a, [{ type: 'reset', day: 0, pick: 0 }, ...since], cutoff);
        for (const merged of [mergeSaves(reset, b), mergeSaves(b, reset)]) {
          expect(merged).toEqual(reset);
        }
      }),
      runs(150),
    );
  });

  it('are always usable, however broken the two were before they were loaded', async () => {
    await fc.assert(
      fc.property(brokenText, brokenText, (x, y) => {
        const [a, b] = [readExport(x), readExport(y)];
        if (typeof a === 'string' || typeof b === 'string') return;
        const merged = mergeSaves(a, b);
        checkUsable(merged);
        expect(mergeSaves(merged, a)).toEqual(merged);
      }),
      runs(100),
    );
  });
});

describe('three saves combined', () => {
  // `earned` is left out on purpose. Two saves can earn a commendation together, for example ten good reviews in
  // a row, that all three never would, because a miss in the third one lies between them. Once seen it is kept.
  const progress = ({ earned: _, ...rest }: PersistedGameState) => rest;

  it('are the same however they are grouped, when no page was reviewed in two of them', async () => {
    await fc.assert(
      fc.property(threeTabs(), (made) => {
        fc.pre(!samePageTwice(made));
        const [a, b, c] = made.tabs;
        const left = mergeSaves(mergeSaves(a, b), c);
        const right = mergeSaves(a, mergeSaves(b, c));
        expect(progress(left)).toEqual(progress(right));
        for (const id of [a, b, c].flatMap((s) => Object.keys(s.earned))) {
          expect(Object.keys(left.earned)).toContain(id);
          expect(Object.keys(right.earned)).toContain(id);
        }
      }),
      runs(250),
    );
  });

  it('have the same pages however they are grouped, whatever was reviewed in more than one', async () => {
    const pages = (s: PersistedGameState) => s.reviews.map(reviewKey).sort();
    await fc.assert(
      fc.property(threeTabs(), ({ tabs: [a, b, c] }) => {
        expect(pages(mergeSaves(mergeSaves(a, b), c))).toEqual(pages(mergeSaves(a, mergeSaves(b, c))));
      }),
      runs(150),
    );
  });
});

describe('an export', () => {
  it('gives back the same progress when it is read, and when it is imported over other progress', async () => {
    await fc.assert(
      fc.asyncProperty(actions('reset'), actions(), async (steps, others) => {
        const mine = play(EMPTY, steps, 1000);
        const live = memory.getState();
        const read = readExport(exportSave(live)) as PersistedGameState;
        for (const key of Object.keys(EMPTY) as (keyof PersistedGameState)[]) expect(read[key]).toEqual(live[key]);
        const { tab, map } = await openTab(exportSave(play(EMPTY, others, 5000)));
        tab.getState().importSave(read);
        await flush();
        const { replacedAt: _, editedAt: __, ...want } = mine;
        expect(saved(tab.getState())).toMatchObject(want);
        expect(JSON.parse(map.get(SAVE_KEY)!).state).toMatchObject(want);
        expect((await openTab(map.get(SAVE_KEY)!)).tab.getState()).toMatchObject(want);
      }),
      runs(60),
    );
  });
});

describe('reviews of cases that are not in the game', () => {
  it('change no streak, no shift and no pack', async () => {
    await fc.assert(
      fc.property(actions(), hostileReviews, (steps, others) => {
        const save = play(EMPTY, steps, 1000);
        const played = new Set(save.packs.map((p) => p.day));
        // On a day without a pack, reviews go by number alone, so an unknown case does count there.
        const unknown = others
          .map((r, i): Review => ({ ...r, caseId: `gone-${i}`, day: addDays(LAUNCH_DAY, i % 3) }))
          .filter((r) => r.mode !== 'shift' || played.has(r.day));
        memory.setState({ ...EMPTY, ...structuredClone(save) });
        for (const r of unknown) memory.getState().addReview(r);
        const after = memory.getState();
        expect(after.reviews.slice(save.reviews.length).map((r) => r.caseId)).toEqual(unknown.map((r) => r.caseId));
        checkUsable(after);
        const numbers = (s: PersistedGameState) => {
          const { streak, bestStreak, byCategory } = stats(s.reviews, '2026-12-18', CASES, { packs: s.packs });
          return { streak, bestStreak, byCategory, strip: uptimeStrip(s.reviews, '2026-12-18', 5, CASES, s.packs) };
        };
        expect(numbers(after)).toEqual(numbers(save));
        for (const p of save.packs) expect(shiftIds(p.day, p, shiftDone(after.reviews, p.day))).toEqual(p.ids);
      }),
      runs(100),
    );
  });
});

describe('a save with values no game could have written', () => {
  const review = (change: Partial<Review>): Review => ({
    ...reviewOf(CASES[0], { pick: 'approve', hintUsed: false, diagnosisCorrect: false, wait: 1 }, 1000, { day: '2026-12-16', mode: 'practice' }),
    ...change,
  });
  const good = review({ caseId: 'good', points: 100 });
  const text = (state: object) => JSON.stringify({ version: 3, state: { reviews: [], ...state } });
  const load = (state: object) => {
    const save = readExport(text(state));
    if (typeof save === 'string') throw new Error(`the save is ${save}`);
    return save;
  };

  it('never gives a total that is negative, broken or not a whole number', async () => {
    const total = (...points: number[]) => stats(load({ reviews: [good, ...points.map((p, i) => review({ points: p, caseId: `c${i}` }))] }).reviews, '2026-12-16').totalPoints;
    expect(total(-500, -500)).toBe(100);
    expect(total(1e308, 1e308)).toBe(100);
    expect(total(2 ** 53 - 1, 2 ** 53 - 1)).toBe(100);
    expect(total(1.5)).toBe(102);
    await fc.assert(
      fc.property(fc.array(fc.oneof(fc.double({ noNaN: true, noDefaultInfinity: true }), fc.integer()), { maxLength: 8 }), (points) => {
        expect(Number.isSafeInteger(total(...points))).toBe(true);
        expect(total(...points)).toBeGreaterThanOrEqual(100);
      }),
      runs(150),
    );
  });

  it('is combined the same in either order when a commendation is named like an object method', () => {
    for (const name of ['constructor', 'toString', '__proto__']) {
      const [a, b] = [load({}), load({ earned: JSON.parse(`{"${name}":5}`) })];
      expect(Object.entries(b.earned)).toEqual([[name, 5]]);
      expect(Object.entries(mergeSaves(a, b).earned)).toEqual([[name, 5]]);
      expect(Object.entries(mergeSaves(b, a).earned)).toEqual([[name, 5]]);
    }
  });

  it('does not lock the settings and the shift, with or without a reset, wherever a time in the far future is', async () => {
    const run = { id: 'run-x', startedAt: 0, order: ['p'] };
    // 8.64e15 is the last time a date can hold, so it is not refused.
    for (const at of [8.64e15, 8.64e15 + 1, 2 ** 53, 1e308]) {
      const saves = {
        review: { reviews: [good, review({ at })] },
        run: { reviews: [good], onCall: { run: { ...run, startedAt: at }, best: null } },
        edits: { reviews: [good], editedAt: { theme: at, shift: at } },
        replaced: { reviews: [good], replacedAt: at },
      };
      for (const [where, state] of Object.entries(saves)) {
        for (const reset of [false, true]) {
          const { tab, map } = await openTab(text(state));
          expect(tab.getState().reviews).toContainEqual(good);
          if (reset) tab.getState().reset();
          await flush();
          tab.getState().setSetting('theme', 'dark');
          tab.getState().openShift('2026-12-18');
          await flush();
          const again = await openTab(map.get(SAVE_KEY)!);
          for (const { settings, shift, reviews } of [tab.getState(), again.tab.getState()]) {
            expect([where, at, reset, settings.theme, shift?.day]).toEqual([where, at, reset, 'dark', '2026-12-18']);
            expect(reviews.some((r) => r.caseId === 'good')).toBe(!reset);
          }
        }
      }
    }
  });

  it('has no commendation with a date that cannot be shown', () => {
    const { earned } = load({ earned: { 'cold-case': 8.64e15 + 1, 'root-cause': 1e308, 'cross-repo': 5 } });
    expect(earned).toEqual({ 'cross-repo': 5 });
  });
});

describe('three saves combined after one of them was reset', () => {
  const at = (day: string, time: number): PersistedGameState => {
    const shift = { day, ids: [`${day}-a`, `${day}-b`] };
    return { ...EMPTY, shift, packs: [shift], editedAt: { shift: time } };
  };
  const reset = { ...EMPTY, replacedAt: 100 };

  it('have the same packs however they are grouped', () => {
    const [a, c] = [at('2026-12-16', 200), at('2026-12-18', 300)];
    const both = [...a.packs, ...c.packs];
    expect(mergeSaves(mergeSaves(a, reset), c).packs).toEqual(both);
    expect(mergeSaves(a, mergeSaves(reset, c)).packs).toEqual(both);
    expect(mergeSaves(mergeSaves(c, reset), a).packs).toEqual(both);
    expect(mergeSaves(c, mergeSaves(reset, a)).packs).toEqual(both);
  });

  it('do not get back a pack that was opened before the reset', () => {
    const [a, c] = [at('2026-12-16', 50), at('2026-12-18', 300)];
    expect(mergeSaves(mergeSaves(a, reset), c).packs).toEqual(c.packs);
    expect(mergeSaves(a, mergeSaves(reset, c)).packs).toEqual(c.packs);
  });
});
