/// <reference types="bun" />
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import * as fc from 'fast-check';
import { CASES, TUTORIAL_CASE_ID } from './cases';
import {
  addDays,
  DAILY_PACK_SIZE,
  dailyCases,
  dayIndex,
  dayKey,
  LAUNCH_DAY,
  resolveShift,
  SEASON_DAYS,
  seasonNumber,
  shiftIds,
  shiftNumber,
} from './daily';
import { day, difficulty, makeCase, pool, runs } from './fixtures/arbitraries';
import type { Difficulty, GameCase } from './types';

// Property tests run many cases each. On a busy machine one can pass Bun's default of 5 seconds without
// anything being wrong.
setDefaultTimeout(30_000);

const ids = (pack: GameCase[]) => pack.map((c) => c.id);
const kind = fc.constantFrom<GameCase['kind']>('bug', 'clean');
const anyPool = pool({ min: 0, max: 40 }, { min: 0, max: 20 });

/** A library shaped like the real one: enough of both kinds, with at least a quarter of each kind Easy. */
const bigPool = pool({ min: 25, max: 80 }, { min: 10, max: 40 }).map((all) => {
  const count = { bug: 0, clean: 0 };
  return all.map((c): GameCase => ({ ...c, difficulty: count[c.kind]++ % 4 === 0 ? 1 : c.difficulty }));
});

/** The day after, worked out from the calendar rules alone. */
function nextDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const last = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  const next = d < last ? [y, m, d + 1] : m < 12 ? [y, m + 1, 1] : [y + 1, 1, 1];
  return next.map((n) => String(n).padStart(2, '0')).join('-');
}

describe('day arithmetic', () => {
  /** Any day from 1600 to 2400, and often the last days of a February or a year. */
  const calendarDay = fc.oneof(
    fc.integer({ min: 0, max: 292_000 }).map((n) => new Date(Date.UTC(1600, 0, 1 + n)).toISOString().slice(0, 10)),
    fc.integer({ min: 1600, max: 2400 }).chain((y) => fc.constantFrom(`${y}-02-28`, `${y}-02-27`, `${y}-12-31`, `${y}-01-01`, `${y}-03-01`)),
  );

  it('steps one day at a time through month ends, leap days and year ends', async () => {
    await fc.assert(
      fc.property(calendarDay, (key) => {
        const next = nextDay(key);
        expect(addDays(key, 1)).toBe(next);
        expect(addDays(next, -1)).toBe(key);
        expect(dayIndex(next)).toBe(dayIndex(key) + 1);
        expect(shiftNumber(next)).toBe(shiftNumber(key) + 1);
      }),
      runs(500),
    );
  });

  it('counts the same days it steps, in one go or in two', async () => {
    await fc.assert(
      fc.property(calendarDay, fc.integer({ min: -3000, max: 3000 }), fc.integer({ min: -3000, max: 3000 }), (key, a, b) => {
        expect(dayIndex(addDays(key, a)) - dayIndex(key)).toBe(a);
        expect(addDays(addDays(key, a), b)).toBe(addDays(key, a + b));
      }),
      runs(300),
    );
  });

  it('starts a season every 28 days, counted from launch day', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: -50, max: 200 }), fc.nat({ max: SEASON_DAYS - 1 }), (season, offset) => {
        expect(seasonNumber(addDays(LAUNCH_DAY, (season - 1) * SEASON_DAYS + offset))).toBe(season);
      }),
      runs(200),
    );
  });
});

describe('the time zone of the device', () => {
  const zone = process.env.TZ;
  const setZone = (tz: string | undefined) => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
    new Date().getTimezoneOffset();
  };
  afterEach(() => setZone(zone));

  const ZONES = ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Kolkata', 'America/Sao_Paulo', 'Europe/London'];

  it('decides which day it is now, by the local calendar', () => {
    const at = new Date('2026-12-31T11:30:00Z');
    const local: Record<string, string> = {};
    for (const tz of ['Pacific/Kiritimati', 'UTC', 'America/Los_Angeles']) {
      setZone(tz);
      local[tz] = dayKey(at);
    }
    expect(local).toEqual({ 'Pacific/Kiritimati': '2027-01-01', UTC: '2026-12-31', 'America/Los_Angeles': '2026-12-31' });
  });

  it('names a local date the same way at any time of that day', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...ZONES), day, fc.nat({ max: 23 }), fc.nat({ max: 59 }), (tz, key, hour, minute) => {
        setZone(tz);
        const [y, m, d] = key.split('-').map(Number);
        expect(dayKey(new Date(y, m - 1, d, hour, minute))).toBe(key);
      }),
      runs(300),
    );
  });

  it('changes nothing about the days, their numbers or their packs', async () => {
    await fc.assert(
      fc.property(day, fc.integer({ min: -500, max: 500 }), (key, delta) => {
        const seen = ZONES.map((tz) => {
          setZone(tz);
          return JSON.stringify([addDays(key, delta), dayIndex(key), shiftNumber(key), seasonNumber(key), ids(dailyCases(key))]);
        });
        expect(new Set(seen).size).toBe(1);
      }),
      runs(40),
    );
  });
});

describe('the pack of a day', () => {
  it('is the same however often it is dealt and whatever order the library is in', async () => {
    await fc.assert(
      fc.property(
        anyPool.chain((all) => fc.tuple(fc.constant(all), fc.shuffledSubarray(all, { minLength: all.length }))),
        day,
        ([all, shuffled], key) => {
          const before = ids(all);
          const pack = ids(dailyCases(key, all));
          expect(ids(dailyCases(key, shuffled))).toEqual(pack);
          expect(ids(dailyCases(key, all))).toEqual(pack);
          expect(ids(all)).toEqual(before);
        },
      ),
      runs(150),
    );
  });

  it('has five different cases of the library, or all of them when there are fewer, easiest first', async () => {
    await fc.assert(
      fc.property(anyPool, day, (all, key) => {
        const pack = dailyCases(key, all);
        expect(pack).toHaveLength(Math.min(DAILY_PACK_SIZE, all.length));
        expect(new Set(ids(pack)).size).toBe(pack.length);
        for (const c of pack) expect(all).toContain(c);
        for (let i = 1; i < pack.length; i++) expect(pack[i].difficulty).toBeGreaterThanOrEqual(pack[i - 1].difficulty);
      }),
      runs(200),
    );
  });

  it('never has the tutorial case in it', async () => {
    await fc.assert(
      fc.property(pool({ min: 0, max: 12 }, { min: 0, max: 5 }), day, (all, key) => {
        const pack = dailyCases(key, [...all, makeCase(TUTORIAL_CASE_ID, 'bug')]);
        expect(ids(pack)).not.toContain(TUTORIAL_CASE_ID);
        expect(pack).toHaveLength(Math.min(DAILY_PACK_SIZE, all.length));
      }),
      runs(100),
    );
  });

  it('has an Easy case, on every day of any season, when a quarter of each kind is Easy', async () => {
    await fc.assert(
      fc.property(bigPool, fc.integer({ min: -1, max: 30 }), (all, season) => {
        for (let d = 0; d < SEASON_DAYS; d++) {
          const key = addDays(LAUNCH_DAY, season * SEASON_DAYS + d);
          expect([key, dailyCases(key, all)[0].difficulty]).toEqual([key, 1]);
        }
      }),
      runs(80),
    );
  });

  it('has an Easy case whenever a library of five or fewer has one', async () => {
    await fc.assert(
      fc.property(fc.array(difficulty, { minLength: 1, maxLength: 5 }), day, (levels, key) => {
        const all = levels.map((level, i) => makeCase(`c${i}`, i % 2 ? 'clean' : 'bug', { difficulty: level }));
        expect(dailyCases(key, all)[0].difficulty).toBe(Math.min(...levels) as Difficulty);
      }),
      runs(60),
    );
  });

  it('shares no case with the day before in the same season, in a library the size of the real one', async () => {
    await fc.assert(
      fc.property(bigPool, fc.integer({ min: -1, max: 30 }), (all, season) => {
        let before: string[] = [];
        for (let d = 0; d < SEASON_DAYS; d++) {
          const key = addDays(LAUNCH_DAY, season * SEASON_DAYS + d);
          const pack = ids(dailyCases(key, all));
          expect([key, pack.filter((id) => before.includes(id))]).toEqual([key, []]);
          before = pack;
        }
      }),
      runs(80),
    );
  });

  it('shares no case with the day before when the season changes either, for the real library with any one case removed', async () => {
    const boundary = fc.integer({ min: 1, max: 130 }).map((n) => addDays(LAUNCH_DAY, n * SEASON_DAYS));
    await fc.assert(
      fc.property(boundary, fc.option(fc.constantFrom(...CASES)), (first, removed) => {
        const all = CASES.filter((c) => c !== removed);
        const before = ids(dailyCases(addDays(first, -1), all));
        expect(ids(dailyCases(first, all)).filter((id) => before.includes(id))).toEqual([]);
      }),
      runs(150),
    );
  });

  it('shares no case with the day before when the season changes, where no swap keeps the usual distance', async () => {
    const turns = (bugs: number, cleans: number) =>
      Array.from({ length: bugs + cleans }, (_, i) => {
        const [kind, n] = i < bugs ? (['bug', i] as const) : (['clean', i - bugs] as const);
        return makeCase(`${kind}-${String(n).padStart(2, '0')}`, kind, { difficulty: ((i % 3) + 1) as Difficulty });
      });
    const repeats = (all: GameCase[], first: string) => {
      const before = ids(dailyCases(addDays(first, -1), all));
      return ids(dailyCases(first, all)).filter((id) => before.includes(id));
    };
    // `clean-14` was dealt on both days.
    expect(repeats(turns(46, 15), '2027-01-13')).toEqual([]);
    // The shipped library had its first repeat here.
    expect(repeats(CASES, '2079-11-08')).toEqual([]);
    await fc.assert(
      fc.property(fc.integer({ min: 40, max: 60 }), fc.integer({ min: 12, max: 20 }), fc.integer({ min: 1, max: 130 }), (bugs, cleans, season) => {
        const all = turns(bugs, cleans);
        const first = addDays(LAUNCH_DAY, season * SEASON_DAYS);
        expect([first, repeats(all, first)]).toEqual([first, []]);
        // The swap costs no day its Easy case, and deals no case twice in a day.
        for (let d = 0; d < SEASON_DAYS; d++) {
          const pack = dailyCases(addDays(first, d), all);
          expect(pack[0].difficulty).toBe(1);
          expect(new Set(ids(pack)).size).toBe(DAILY_PACK_SIZE);
        }
      }),
      runs(400),
    );
  });

  it('stays the same in this and every earlier season when cases for a later one are added', async () => {
    const since = fc.constantFrom(undefined, 1, 2, 3);
    await fc.assert(
      fc.property(
        pool({ min: 0, max: 30 }, { min: 0, max: 15 }, { since }),
        fc.integer({ min: 0, max: 4 }).chain((season) =>
          fc.tuple(
            fc.constant(season),
            pool({ min: 1, max: 10 }, { min: 0, max: 5 }, { prefix: 'a-new-', since: fc.integer({ min: season + 1, max: season + 3 }).map((n) => Math.max(2, n)) }),
          ),
        ),
        fc.array(fc.nat(), { minLength: 6, maxLength: 6 }),
        (all, [season, later], picks) => {
          const lastDay = Math.max(1, season) * SEASON_DAYS - 1;
          // the last day of the season, the first one ever, the days before launch, and some in between
          for (const n of [lastDay, 0, -1, -30, ...picks.map((p) => p % (lastDay + 1))]) {
            const key = addDays(LAUNCH_DAY, n);
            expect([key, ids(dailyCases(key, [...later, ...all]))]).toEqual([key, ids(dailyCases(key, all))]);
          }
        },
      ),
      runs(100),
    );
  });

  it('deals a new case within its first season', async () => {
    await fc.assert(
      fc.property(bigPool, fc.tuple(difficulty, kind), fc.integer({ min: 2, max: 9 }), (all, [level, kindOfNew], season) => {
        const added = makeCase('new', kindOfNew, { difficulty: level, since: season });
        const dealt = Array.from({ length: SEASON_DAYS }, (_, d) => dailyCases(addDays(LAUNCH_DAY, (season - 1) * SEASON_DAYS + d), [...all, added]));
        expect(dealt.flat()).toContain(added);
      }),
      runs(50),
    );
  });
});

describe('a saved shift', () => {
  const saved = (all: GameCase[]) =>
    fc.array(fc.oneof(fc.constantFrom('gone-1', 'gone-2', ...ids(all)), fc.string()), { maxLength: 8 });

  it('of any ids at all gives a full pack of different cases that exist, with the known ones in their order', async () => {
    await fc.assert(
      fc.property(anyPool.chain((all) => fc.tuple(fc.constant(all), saved(all))), day, ([all, saveIds], key) => {
        const pack = ids(resolveShift(key, { day: key, ids: saveIds }, all));
        expect(new Set(pack).size).toBe(pack.length);
        expect(pack).toHaveLength(Math.min(DAILY_PACK_SIZE, all.length));
        const known = [...new Set(saveIds)].slice(0, pack.length).filter((id) => ids(all).includes(id));
        expect(pack.filter((id) => known.includes(id))).toEqual(known);
      }),
      runs(200),
    );
  });

  it('does not change when it is saved and opened again, whatever was removed or reviewed', async () => {
    await fc.assert(
      fc.property(anyPool.chain((all) => fc.tuple(fc.constant(all), saved(all), fc.subarray(['gone-1', 'gone-2', ...ids(all)]))), day, ([all, saveIds, done], key) => {
        const reviewed = new Set(done);
        const first = shiftIds(key, { day: key, ids: saveIds }, reviewed, all);
        expect(new Set(first).size).toBe(first.length);
        expect(first.length).toBeLessThanOrEqual(DAILY_PACK_SIZE);
        expect(shiftIds(key, { day: key, ids: first }, reviewed, all)).toEqual(first);
        // a page that was already done is never taken out
        for (const id of [...new Set(saveIds)].slice(0, DAILY_PACK_SIZE)) if (reviewed.has(id)) expect(first).toContain(id);
      }),
      runs(200),
    );
  });
});
