/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { PUBLIC_URL } from '../public-url';
import { addDays, dailyCases } from './daily';
import type { Verdict } from './scoring';
import {
  formatUptime,
  RANKS,
  rankFor,
  reviewedInLibrary,
  shareText,
  shiftDays,
  stats,
  streakAfter,
  uptimeStrip,
  type Review,
} from './stats';
import type { Category, GameCase, RetiredCase } from './types';

function makeCase(id: string, kind: 'bug' | 'clean', category: Category | null = 'edge-case'): GameCase {
  return {
    id,
    kind,
    repo: 'secret-org/secret-repo',
    license: 'MIT',
    title: `Case ${id}`,
    pr: null,
    original: { sha: 'a', url: 'https://example.com', date: '2024-01-01', subject: 's' },
    files: [],
    hiddenFiles: 0,
    prompt: 'p',
    hint: 'h',
    category: kind === 'clean' ? null : category,
    difficulty: 1,
    answer: kind === 'clean' ? [] : [{ path: 'a.py', side: 'new', line: 1 }],
    near: [],
    diagnosis: null,
    outcome: { type: 'held', checked: '2026-01-01', headSha: 'b' },
    happened: 'h',
    why: 'w',
    lesson: 'l',
    links: [],
  };
}

function makeReview(overrides: Partial<Review> & { caseId: string; day: string }): Review {
  return {
    mode: 'shift',
    at: 1000,
    seconds: null,
    decision: { type: 'request-changes', at: { path: 'a.py', side: 'new', line: 1 } },
    verdict: 'caught',
    hintUsed: false,
    diagnosisCorrect: true,
    points: 150,
    ...overrides,
  };
}

function makeShiftReviews(
  day: string,
  prefix: string,
  verdicts: Verdict[],
  baseAt = 1000,
): Review[] {
  return verdicts.map((verdict, i) =>
    makeReview({
      caseId: `${prefix}-${i}`,
      day,
      at: baseAt + i * 10,
      verdict,
      points: verdict === 'caught' || verdict === 'clean-approve' ? 100 : verdict === 'close' ? 60 : 0,
    }),
  );
}

const FIXTURE_POOL: GameCase[] = [
  makeCase('a-0', 'bug', 'none-handling'),
  makeCase('a-1', 'bug', 'none-handling'),
  makeCase('a-2', 'bug', 'state-mutation'),
  makeCase('a-3', 'bug', 'wrong-condition'),
  makeCase('a-4', 'clean', null),
  makeCase('b-0', 'bug', 'state-mutation'),
];

describe('stats', () => {
  it('returns clean empty stats when there are no reviews', () => {
    const s = stats([], '2026-12-16', FIXTURE_POOL);
    expect(s).toEqual({
      reviewed: 0,
      caught: 0,
      gotThrough: 0,
      falseAlarms: 0,
      uptime: null,
      catchRate: null,
      totalPoints: 0,
      streak: 0,
      bestStreak: 0,
      byCategory: [],
    });
  });

  it('counts only first attempts, calculates uptime/catchRate/byCategory, and ignores deleted case ids', () => {
    const reviews: Review[] = [
      // First attempts:
      makeReview({ caseId: 'a-0', day: '2026-12-16', at: 100, verdict: 'got-through', points: 0 }),
      makeReview({ caseId: 'a-1', day: '2026-12-16', at: 200, verdict: 'caught', points: 150 }),
      makeReview({ caseId: 'a-2', day: '2026-12-16', at: 300, verdict: 'close', points: 110 }),
      makeReview({ caseId: 'a-3', day: '2026-12-16', at: 400, verdict: 'wrong-line', points: 20 }),
      makeReview({ caseId: 'a-4', day: '2026-12-16', at: 500, verdict: 'false-alarm', points: 0 }),
      // Deleted case id (not in FIXTURE_POOL) must never crash
      makeReview({ caseId: 'removed-case', day: '2026-12-16', mode: 'practice', at: 600, verdict: 'clean-approve', points: 100 }),
      // A later practice retry must be ignored
      makeReview({ caseId: 'a-0', day: '2026-12-17', mode: 'practice', at: 5000, verdict: 'caught', points: 250 }),
    ];

    const s = stats(reviews, '2026-12-16', FIXTURE_POOL);
    expect(s.reviewed).toBe(6);
    expect(s.caught).toBe(2); // caught + close
    expect(s.gotThrough).toBe(1);
    expect(s.falseAlarms).toBe(1);
    expect(s.uptime).toBeCloseTo(4 / 6); // 6 reviewed - 1 gotThrough - 1 falseAlarm
    expect(s.catchRate).toBeCloseTo(2 / 4); // 2 caught out of 4 bugs
    expect(s.totalPoints).toBe(380);
    expect(s.streak).toBe(1);
    expect(s.bestStreak).toBe(1);
    expect(s.byCategory).toEqual([
      { category: 'none-handling', seen: 2, caught: 1 },
      { category: 'state-mutation', seen: 1, caught: 1 },
      { category: 'wrong-condition', seen: 1, caught: 0 },
    ]);
  });

  it('has no catch rate for a player who has only seen clean cases', () => {
    const clean = ['a-4', 'x-clean'].map((caseId) =>
      makeReview({ caseId, day: '2026-12-16', verdict: 'clean-approve', diagnosisCorrect: null, points: 100 }),
    );
    const alarm = makeReview({ caseId: 'y-clean', day: '2026-12-16', verdict: 'false-alarm', points: 0 });
    expect(stats(clean, '2026-12-16', FIXTURE_POOL)).toMatchObject({ reviewed: 2, caught: 0, catchRate: null, uptime: 1, byCategory: [] });
    expect(stats([...clean, alarm], '2026-12-16', FIXTURE_POOL)).toMatchObject({ catchRate: null, uptime: 2 / 3, falseAlarms: 1 });
    // One bug is enough for a rate, and a missed one makes it zero, not nothing.
    const missed = makeReview({ caseId: 'a-0', day: '2026-12-16', verdict: 'got-through', points: 0 });
    expect(stats([...clean, missed], '2026-12-16', FIXTURE_POOL).catchRate).toBe(0);
  });

  it('decides first attempts by the order reviews were recorded, so setting the clock back farms nothing', () => {
    // A shift miss, then the device clock is set back and the case retried in practice.
    const miss = makeReview({ caseId: 'a-0', day: '2026-12-16', at: 5000, verdict: 'got-through', points: 0 });
    const retry = makeReview({ caseId: 'a-0', day: '2026-12-15', mode: 'practice', at: 1000, verdict: 'caught', points: 250 });

    const s = stats([miss, retry], '2026-12-16', FIXTURE_POOL);
    expect(s.totalPoints).toBe(0);
    expect(s.caught).toBe(0);
    expect(s.gotThrough).toBe(1);
    expect(s.catchRate).toBe(0);
    expect(s.uptime).toBe(0);
  });

  it('keeps streak alive when today is not finished yet, and handles DST transitions', () => {
    const ok5: Verdict[] = ['caught', 'caught', 'close', 'clean-approve', 'caught'];

    // Across US spring-forward DST (2026-03-07, 08, 09)
    const reviews = [
      ...makeShiftReviews('2026-03-07', 'd1', ok5, 100),
      ...makeShiftReviews('2026-03-08', 'd2', ok5, 200),
      ...makeShiftReviews('2026-03-09', 'd3', ok5, 300),
    ];

    // On 2026-03-10 before doing today's shift, streak is still 3
    expect(stats(reviews, '2026-03-10', FIXTURE_POOL).streak).toBe(3);
    expect(stats(reviews, '2026-03-10', FIXTURE_POOL).bestStreak).toBe(3);

    // On 2026-03-11 (missed 03-10), current streak resets to 0 but bestStreak stays 3
    const broken = stats(reviews, '2026-03-11', FIXTURE_POOL);
    expect(broken.streak).toBe(0);
    expect(broken.bestStreak).toBe(3);

    // Across US fall-back DST (2026-10-31, 11-01, 11-02)
    const fallBack = [
      ...makeShiftReviews('2026-10-31', 'f1', ok5, 100),
      ...makeShiftReviews('2026-11-01', 'f2', ok5, 200),
      ...makeShiftReviews('2026-11-02', 'f3', ok5, 300),
    ];
    expect(stats(fallBack, '2026-11-02', FIXTURE_POOL).streak).toBe(3);
  });

  it('respects small pool size for finished shifts', () => {
    const smallPool = FIXTURE_POOL.slice(0, 3);
    const two = makeShiftReviews('2026-12-16', 's', ['caught', 'caught']);
    const three = makeShiftReviews('2026-12-16', 's', ['caught', 'caught', 'clean-approve']);

    expect(stats(two, '2026-12-16', smallPool).streak).toBe(0);
    expect(stats(three, '2026-12-16', smallPool).streak).toBe(1);
  });
});

describe('a stray shift review, for a case outside the pack of its day', () => {
  const day = '2026-12-16';
  const own = makeShiftReviews(day, 'a', ['caught', 'caught', 'caught', 'caught', 'caught']);
  const stray = makeReview({ caseId: 'b-0', day, at: 1, verdict: 'got-through', points: 0 });
  const packs = [{ day, ids: own.map((r) => r.caseId) }];
  const state = (reviews: Review[], p = packs) => uptimeStrip(reviews, day, 1, FIXTURE_POOL, p)[0];

  it('does not help to finish that day', () => {
    const four = [stray, ...own.slice(0, 4)];
    expect(state(four)).toEqual({ day, state: 'partial', good: 4, total: 4 });
    expect(stats(four, day, FIXTURE_POOL, { packs }).streak).toBe(0);
    expect(stats([...four, own[4]], day, FIXTURE_POOL, { packs }).streak).toBe(1);
  });

  it('is not shown in the report of that day', () => {
    const all = [stray, ...own];
    expect(state(all)).toEqual({ day, state: 'ok', good: 5, total: 5 });
    expect(shareText(day, all, packs, '').split('\n').slice(1)).toEqual(['🟩🟩🟩🟩🟩', '5/5 · 100% uptime']);
  });

  it('still counts on a day without a saved pack, but never as a sixth page', () => {
    // How the day was judged when it was played: five shift reviews finish it.
    expect(state([stray, ...own.slice(0, 4)], [])).toMatchObject({ state: 'degraded', total: 5 });
    expect(shiftDays([...own, stray]).get(day)).toEqual({ reviews: own, finished: true });
  });
});

describe('a case removed by an update', () => {
  const reviews = [
    makeReview({ caseId: 'a-0', day: '2026-12-16', verdict: 'caught' }),
    makeReview({ caseId: 'a-3', day: '2026-12-16', verdict: 'got-through', points: 0 }),
  ];
  const left = FIXTURE_POOL.filter((c) => c.id !== 'a-3');

  it('keeps its place in the accuracy by category', () => {
    const { id, repo, kind, category, difficulty } = FIXTURE_POOL[3];
    const retired: RetiredCase[] = [{ id, repo, kind, category, difficulty, daysLive: 10 }];
    const before = stats(reviews, '2026-12-16', FIXTURE_POOL, { retired: [] });
    expect(before.byCategory).toHaveLength(2);
    expect(stats(reviews, '2026-12-16', left, { retired })).toEqual(before);
  });

  it('is not counted among the reviewed cases of the library', () => {
    expect(reviewedInLibrary(reviews, FIXTURE_POOL)).toBe(2);
    expect(reviewedInLibrary(reviews, left)).toBe(1);
  });
});

describe('cases coming back after the pool runs out', () => {
  const good: Verdict[] = ['caught', 'caught', 'close', 'clean-approve', 'caught'];
  const day1 = makeShiftReviews('2026-12-16', 'a', good, 100);
  const day2 = makeShiftReviews('2026-12-17', 'a', good, 1000);

  it('still counts the shift for streak, points, strip and sharing', () => {
    const both = [...day1, ...day2];
    const once = stats(day1, '2026-12-16', FIXTURE_POOL);
    const twice = stats(both, '2026-12-17', FIXTURE_POOL);
    expect(twice.streak).toBe(2);
    expect(twice.totalPoints).toBe(once.totalPoints * 2);
    expect(twice.reviewed).toBe(once.reviewed); // accuracy still uses first attempts only
    expect(uptimeStrip(both, '2026-12-17', 1, FIXTURE_POOL)[0].state).toBe('ok');
    expect(shareText('2026-12-17', both)).toContain('5/5');
  });

  it('counts a shift whose cases were already seen in practice', () => {
    const practice = day1.map((r) => ({ ...r, mode: 'practice' as const, day: '2026-12-15', at: 1 }));
    expect(stats([...practice, ...day1], '2026-12-16', FIXTURE_POOL).streak).toBe(1);
  });

  it('gives no points for practice retries', () => {
    const retry = { ...day1[0], mode: 'practice' as const, day: '2026-12-18', at: 9999 };
    expect(stats([...day1, retry], '2026-12-18', FIXTURE_POOL).totalPoints).toBe(
      stats(day1, '2026-12-18', FIXTURE_POOL).totalPoints,
    );
  });

  it('counts on-call reviews only on first attempt and excludes them from shifts', () => {
    const firstOnCall = makeReview({
      caseId: 'a-0',
      day: '2026-12-16',
      mode: 'oncall',
      run: 'run-1',
      at: 100,
      seconds: 35,
      verdict: 'caught',
      points: 150,
    });
    const retryOnCall = makeReview({
      caseId: 'a-0',
      day: '2026-12-16',
      mode: 'oncall',
      run: 'run-2',
      at: 200,
      seconds: 20,
      verdict: 'caught',
      points: 200,
    });

    const s = stats([firstOnCall, retryOnCall], '2026-12-16', FIXTURE_POOL);
    expect(s.reviewed).toBe(1);
    expect(s.caught).toBe(1);
    expect(s.totalPoints).toBe(150);
    expect(s.uptime).toBe(1);
    expect(s.streak).toBe(0);
    expect(uptimeStrip([firstOnCall], '2026-12-16', 1, FIXTURE_POOL)[0].state).toBe('none');
  });
});

describe('uptimeStrip', () => {
  it('returns oldest-first statuses for none, partial, ok, degraded, and down', () => {
    const reviews: Review[] = [
      // 2026-12-16: ok (all 5 good)
      ...makeShiftReviews('2026-12-16', 'd1', ['caught', 'close', 'clean-approve', 'caught', 'caught']),
      // 2026-12-17: degraded (1 bad: wrong-line)
      ...makeShiftReviews('2026-12-17', 'd2', ['caught', 'caught', 'caught', 'clean-approve', 'wrong-line']),
      // 2026-12-18: down (2 bad: got-through + false-alarm)
      ...makeShiftReviews('2026-12-18', 'd3', ['caught', 'caught', 'clean-approve', 'got-through', 'false-alarm']),
      // 2026-12-19: none (only practice review, should not count)
      makeReview({ caseId: 'p-1', day: '2026-12-19', mode: 'practice', verdict: 'caught' }),
      // 2026-12-20: partial (3/5)
      ...makeShiftReviews('2026-12-20', 'd5', ['caught', 'got-through', 'clean-approve']),
    ];

    const strip = uptimeStrip(reviews, '2026-12-20', 5, FIXTURE_POOL);
    expect(strip).toEqual([
      { day: '2026-12-16', state: 'ok', good: 5, total: 5 },
      { day: '2026-12-17', state: 'degraded', good: 4, total: 5 },
      { day: '2026-12-18', state: 'down', good: 3, total: 5 },
      { day: '2026-12-19', state: 'none', good: 0, total: 0 },
      { day: '2026-12-20', state: 'partial', good: 2, total: 3 },
    ]);
  });

  it.each([
    ['ok', ['caught', 'close', 'clean-approve', 'caught', 'close'], 5],
    ['degraded', ['wrong-line', 'wrong-line', 'wrong-line', 'wrong-line', 'wrong-line'], 0],
    ['degraded', ['caught', 'caught', 'caught', 'caught', 'wrong-line'], 4],
    ['degraded', ['caught', 'caught', 'caught', 'caught', 'got-through'], 4],
    ['degraded', ['caught', 'caught', 'caught', 'caught', 'false-alarm'], 4],
    ['degraded', ['wrong-line', 'wrong-line', 'wrong-line', 'wrong-line', 'got-through'], 0],
    ['down', ['caught', 'caught', 'caught', 'got-through', 'false-alarm'], 3],
    ['down', ['caught', 'caught', 'caught', 'got-through', 'got-through'], 3],
    ['down', ['false-alarm', 'false-alarm', 'false-alarm', 'false-alarm', 'false-alarm'], 0],
    // however bad, a day is only judged once it is finished
    ['partial', ['got-through', 'got-through', 'got-through', 'got-through'], 0],
    ['partial', ['caught', 'caught', 'caught', 'caught'], 4],
  ] as [string, Verdict[], number][])('is %s for a shift of %j', (state, verdicts, good) => {
    const day = '2026-12-16';
    expect(uptimeStrip(makeShiftReviews(day, 's', verdicts), day, 1, FIXTURE_POOL)).toEqual([
      { day, state: state as 'ok', good, total: verdicts.length },
    ]);
  });

  it('handles zero or negative days cleanly', () => {
    expect(uptimeStrip([], '2026-12-16', 0, FIXTURE_POOL)).toEqual([]);
    expect(uptimeStrip([], '2026-12-16', -3, FIXTURE_POOL)).toEqual([]);
  });
});

describe('formatUptime', () => {
  it.each([
    [0, '0%'],
    [0.6, '60%'],
    [2 / 3, '66.6%'],
    [0.375, '37.5%'],
    [0.995, '99.5%'],
    [0.9995, '99.9%'],
    [999_999 / 1_000_000, '99.9%'],
    [1, '100%'],
  ])('shows %d as %s', (uptime, shown) => {
    expect(formatUptime(uptime)).toBe(shown);
  });

  it('does not lose a tenth where a ratio is a whole number of tenths', () => {
    for (let tenths = 0; tenths <= 1000; tenths++) expect(formatUptime(tenths / 1000)).toBe(`${tenths / 10}%`);
  });
});

describe('streakAfter', () => {
  const good: Verdict[] = ['caught', 'caught', 'caught', 'caught', 'caught'];
  const reviews = [
    ...makeShiftReviews('2026-12-16', 'a', good),
    ...makeShiftReviews('2026-12-17', 'b', good),
    ...makeShiftReviews('2026-12-18', 'c', good.slice(0, 2)),
    ...makeShiftReviews('2026-12-19', 'd', good),
  ];

  it.each([
    ['2026-12-16', 1],
    ['2026-12-17', 2],
    ['2026-12-18', 0], // left unfinished, which ended it
    ['2026-12-19', 1],
    ['2026-12-20', 0],
  ])('at the end of %s was %d', (day, streak) => {
    expect(streakAfter(shiftDays(reviews), day)).toBe(streak);
  });
});

describe('RANKS and rankFor', () => {
  it('defines 7 ranks from Intern to ReviewGod with dry student blurbs and no em dashes', () => {
    expect(RANKS).toHaveLength(7);
    expect(RANKS[0].title).toBe('Intern');
    expect(RANKS[0].min).toBe(0);
    expect(RANKS[0].blurb.toLowerCase()).not.toContain('green button');
    expect(RANKS[6].title).toBe('ReviewGod');

    for (let i = 0; i < RANKS.length; i++) {
      if (i > 0) expect(RANKS[i].min).toBeGreaterThan(RANKS[i - 1].min);
      expect(RANKS[i].blurb.length).toBeGreaterThan(0);
      expect(RANKS[i].blurb).not.toContain('\n');
      expect(RANKS[i].blurb).not.toContain('—');
      expect(RANKS[i].blurb).not.toContain('–');
      expect(RANKS[i].blurb).not.toContain('--');
    }

    // Good first shift (~700 pts) reaches second rank
    expect(rankFor(700).rank.id).toBe(RANKS[1].id);
  });

  it('computes rank, next, and bounded progress accurately', () => {
    expect(rankFor(-10)).toEqual({ rank: RANKS[0], next: RANKS[1], progress: 0 });
    expect(rankFor(0)).toEqual({ rank: RANKS[0], next: RANKS[1], progress: 0 });
    expect(rankFor(RANKS[1].min / 2)).toEqual({ rank: RANKS[0], next: RANKS[1], progress: 0.5 });
    expect(rankFor(RANKS[1].min)).toEqual({ rank: RANKS[1], next: RANKS[2], progress: 0 });
    expect(rankFor(RANKS[6].min)).toEqual({ rank: RANKS[6], next: null, progress: 1 });
    expect(rankFor(999999)).toEqual({ rank: RANKS[6], next: null, progress: 1 });
  });
});

describe('shareText', () => {
  it('formats spoiler-free Wordle-style output in review order without repo names', () => {
    const reviews: Review[] = [
      // Other days' reviews are interleaved and must not appear
      makeReview({ caseId: 'c9', day: '2026-12-26', at: 50, verdict: 'got-through', points: 0 }),
      makeReview({ caseId: 'c1', day: '2026-12-27', at: 100, verdict: 'caught', points: 150 }),
      makeReview({ caseId: 'c2', day: '2026-12-27', at: 200, verdict: 'close', points: 90 }),
      makeReview({ caseId: 'c3', day: '2026-12-27', at: 300, verdict: 'got-through', points: 0 }),
      makeReview({ caseId: 'c4', day: '2026-12-27', at: 400, verdict: 'caught', points: 150 }),
      makeReview({ caseId: 'c5', day: '2026-12-27', at: 500, verdict: 'clean-approve', points: 100 }),
    ];

    const wrongLine = reviews.map((r) => ({ ...r, verdict: 'wrong-line' as const }));
    expect(shareText('2026-12-27', wrongLine)).toContain('🟨🟨🟨🟨🟨\n0/5 · 100% uptime');

    const text = shareText('2026-12-27', reviews, [], '');
    expect(text).toBe('Got Through #12\n🟩🟩🟥🟩🟩\n4/5 · 80% uptime');
    expect(text).not.toContain('secret-org');
    expect(text).not.toContain('c1');
  });

  it('stays the same after later practice, on-call runs and shifts', () => {
    const day = '2026-12-17';
    const good: Verdict[] = ['caught', 'caught', 'caught', 'clean-approve', 'close'];
    const before = [
      ...makeShiftReviews('2026-12-16', 'a', good),
      ...makeShiftReviews(day, 'b', ['caught', 'got-through', 'false-alarm', 'wrong-line', 'close']),
    ];
    const text = 'Got Through #2\n🟩🟥🟥🟨🟩\n2/5 · 60% uptime\nStreak 2 days';
    expect(shareText(day, before, [], '')).toBe(text);
    const later = [
      makeReview({ caseId: 'p-1', day, mode: 'practice', verdict: 'got-through', points: 0 }),
      makeReview({ caseId: 'o-1', day, mode: 'oncall', run: 'r', verdict: 'false-alarm', points: 0 }),
      ...makeShiftReviews('2026-12-18', 'c', good),
      ...makeShiftReviews('2026-12-20', 'd', ['got-through']),
    ];
    expect(shareText(day, [...before, ...later], [], '')).toBe(text);
  });

  it('never says 100% once a bug got through', () => {
    const day = '2026-12-16';
    const reviews = makeShiftReviews(day, 'a', [...Array<Verdict>(199).fill('caught'), 'got-through']);
    const packs = [{ day, ids: reviews.map((r) => r.caseId) }];
    expect(shareText(day, reviews, packs, '')).toEndWith('\n199/200 · 99.5% uptime');
  });

  it('ends with the public link only when there is one', () => {
    const reviews = makeShiftReviews('2026-12-16', 'a', ['caught', 'caught', 'close', 'caught', 'clean-approve']);
    const plain = 'Got Through #1\n🟩🟩🟩🟩🟩\n5/5 · 100% uptime';
    expect(shareText('2026-12-16', reviews, [], '')).toBe(plain);
    expect(shareText('2026-12-16', reviews, [], 'https://play.example')).toBe(`${plain}\nhttps://play.example`);
  });

  it('links to a full https address, or to nothing', () => {
    expect(PUBLIC_URL).toMatch(/^(https:\/\/\S+)?$/);
  });

  it('names a streak of two days or more, as it stood on the shared day', () => {
    const good: Verdict[] = ['caught', 'caught', 'caught', 'caught', 'caught'];
    const days = ['2026-12-16', '2026-12-17', '2026-12-18'];
    const reviews = days.flatMap((day) => makeShiftReviews(day, day, good));
    const url = 'https://play.example';
    expect(shareText(days[0], reviews, [], url)).not.toContain('Streak');
    expect(shareText(days[1], reviews, [], url)).toEndWith(`\nStreak 2 days\n${url}`);
    expect(shareText(days[2], reviews, [], url)).toEndWith(`\nStreak 3 days\n${url}`);
    // An unfinished day right after them has no streak of its own.
    const next = makeShiftReviews('next', '2026-12-19', good.slice(0, 2));
    expect(shareText('2026-12-19', [...reviews, ...next], [], url)).not.toContain('Streak');
  });

  it('gives away nothing about the real cases', () => {
    const day = '2026-12-17';
    const reviews = [addDays(day, -1), day].flatMap((d) =>
      dailyCases(d).map((c) =>
        makeReview({ caseId: c.id, day: d, verdict: c.kind === 'bug' ? 'got-through' : 'clean-approve', decision: { type: 'approve' } }),
      ),
    );
    const text = shareText(day, reviews, [], 'https://play.example');
    expect(text).toContain('Streak 2 days');
    for (const c of dailyCases(day)) for (const secret of [c.id, c.title, c.repo]) expect(text).not.toContain(secret);
  });

  it('handles empty reviews without NaN', () => {
    expect(shareText('2026-12-16', [], [], '')).toBe('Got Through #1\n0/0');
  });
});
