/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { refFor, sameRef } from '@/components/diff/diff-model';
import { changeNumber } from '@/components/game/change-number';
import licenses from '@/content/licenses.json';
import { CASES, CATEGORY_LABELS, getCase } from './cases';
import type { Review } from './stats';
import type { Category, CommitRef, DiffFile, DiffLine, GameCase, LineRef } from './types';

const ALL_CATEGORIES: Category[] = [
  'none-handling',
  'edge-case',
  'wrong-condition',
  'type-mismatch',
  'state-mutation',
  'error-handling',
  'api-contract',
  'concurrency',
  'performance',
  'encoding-parsing',
];

const LICENCES = licenses as Record<string, { spdx: string; text: string }>;

/** `LIMITS` in tools/build_cases.py. A test below checks that the two agree. */
const TEXT_LIMITS = { prompt: 420, hint: 180, happened: 520, why: 620, lesson: 220 } as const;
const TEXT_FIELDS = Object.keys(TEXT_LIMITS) as (keyof typeof TEXT_LIMITS)[];
const MAX_OPTION = 150;
const MIN_QUOTE = 15;
const DAY_MS = 86_400_000;

/** Characters as Python's `len` counts them. */
const length = (s: string) => [...s].length;
const blank = (s: unknown) => typeof s !== 'string' || s.trim() === '';

/** Whether no line is in the list twice. The same number on the other side is another line. */
const allDifferent = (refs: LineRef[]) => refs.every((ref, i) => refs.findIndex((r) => sameRef(r, ref)) === i);

/** Whether the player can tap this line: the diff view only gives removed lines `side: 'old'`. */
function canTap(c: GameCase, ref: LineRef): boolean {
  return c.files.some((f) => f.hunks.some((h) => h.lines.some((l) => sameRef(refFor(f.path, l), ref))));
}

/**
 * Every rule of tools/build_cases.py that can be checked without the network, plus the tap rule of the diff
 * view. Returns what is wrong with a case, so that the tests can also feed it broken ones.
 * Not covered, because they need the real commits: that the code and the quote are verbatim.
 */
function problemsWith(c: GameCase): string[] {
  const out: string[] = [];
  const need = (ok: boolean, problem: string) => {
    if (!ok) out.push(problem);
  };
  const isHttps = (url: string) => url.startsWith('https://');
  const commitOk = (ref: CommitRef) =>
    /^[0-9a-f]{40}$/.test(ref.sha) &&
    ref.url === `https://github.com/${c.repo}/commit/${ref.sha}` &&
    Number.isFinite(Date.parse(ref.date)) &&
    !blank(ref.subject);
  const filesOk = (files: DiffFile[]) =>
    files.length > 0 &&
    files.every((f) => {
      const lines = f.hunks.flatMap((h) => h.lines);
      const count = (t: DiffLine['t']) => lines.filter((l) => l.t === t).length;
      const numbered = lines.every((l) => (l.o === null) === (l.t === 'add') && (l.n === null) === (l.t === 'del'));
      return !blank(f.path) && f.add + f.del > 0 && f.add === count('add') && f.del === count('del') && numbered;
    });

  need(!blank(c.id), 'no id');
  need(!blank(c.title), 'no title');
  need(LICENCES[c.repo] !== undefined, 'repository has no licence entry');
  need(LICENCES[c.repo] === undefined || LICENCES[c.repo].spdx === c.license, 'licence differs from the licence entry');
  for (const field of TEXT_FIELDS) {
    need(!blank(c[field]), `${field} is empty`);
    need(length(c[field]) <= TEXT_LIMITS[field], `${field} is too long`);
    need(!c[field].includes('\u2014'), `${field} has an em dash`);
  }
  need([1, 2, 3].includes(c.difficulty), 'bad difficulty');
  need(c.since === undefined || (Number.isInteger(c.since) && c.since >= 1), 'bad since');
  need(Number.isInteger(c.hiddenFiles) && c.hiddenFiles >= 0, 'bad hidden file count');
  need(commitOk(c.original), 'bad original commit');
  need(filesOk(c.files), 'bad diff');
  need(c.links.every((l) => isHttps(l.url) && !blank(l.label)), 'bad link');
  need(c.pr === null || isHttps(c.pr.url), 'bad pull request link');

  if (c.kind === 'clean') {
    need(c.category === null, 'clean case has a category');
    need(c.diagnosis === null, 'clean case has a diagnosis');
    need(c.answer.length === 0, 'clean case has answer lines');
    need(c.near.length === 0, 'clean case has near lines');
    if (c.outcome.type !== 'held') return [...out, 'clean case did not hold'];
    const years = (Date.parse(c.outcome.checked) - Date.parse(c.original.date)) / DAY_MS / 365.25;
    // `checked` is a whole day, so allow for the time of day it leaves out.
    need(years >= 2 - 1 / 365.25, 'clean case did not survive two years');
    need(/^[0-9a-f]{40}$/.test(c.outcome.headSha), 'bad head commit');
    return out;
  }

  need(c.kind === 'bug', 'bad kind');
  need(c.category !== null && ALL_CATEGORIES.includes(c.category), 'bad category');
  need(c.answer.length >= 1 && c.answer.length <= 4, 'needs one to four answer lines');
  need(allDifferent(c.answer), 'answer line is listed twice');
  need(allDifferent(c.near), 'near line is listed twice');
  need(c.answer.every((ref) => canTap(c, ref)), 'answer line cannot be tapped');
  need(c.near.every((ref) => canTap(c, ref)), 'near line cannot be tapped');
  if (c.diagnosis === null) {
    out.push('no diagnosis');
  } else {
    const { question, options, correct } = c.diagnosis;
    need(!blank(question), 'no diagnosis question');
    need(options.length === 3, 'needs three options');
    need(options.every((o) => !blank(o)), 'empty option');
    need(new Set(options.map((o) => o.trim())).size === options.length, 'repeated option');
    need(options.every((o) => length(o) <= MAX_OPTION), 'option is too long');
    need(Number.isInteger(correct) && correct >= 0 && correct < options.length, 'correct is not an option');
    const middle = options.map(length).sort((a, b) => a - b)[1];
    need(!(length(options[correct] ?? '') > 1.5 * middle), 'length gives the correct option away');
  }
  if (c.outcome.type !== 'revert' && c.outcome.type !== 'hotfix') return [...out, 'bug has no fix'];
  const { fix, quote, daysLive, files } = c.outcome;
  need(length(quote.trim()) >= MIN_QUOTE, 'fix has no real quote');
  need(commitOk(fix), 'bad fix commit');
  need(filesOk(files), 'bad fix diff');
  const live = Date.parse(fix.date) - Date.parse(c.original.date);
  need(live >= 0, 'fix is older than the original');
  need(daysLive === Math.floor(live / DAY_MS), 'days live does not match the dates');
  return out;
}

describe('cases', () => {
  it('provides a non-empty label for every category', () => {
    expect(Object.keys(CATEGORY_LABELS).sort()).toEqual(ALL_CATEGORIES.slice().sort());
    for (const cat of ALL_CATEGORIES) {
      expect(typeof CATEGORY_LABELS[cat]).toBe('string');
      expect(CATEGORY_LABELS[cat].trim().length).toBeGreaterThan(0);
    }
  });

  it('does not tell a change without a pull request apart until it is reviewed', () => {
    const review = { verdict: 'caught' } as Review;
    expect(CASES.some((c) => !c.pr)).toBe(true);
    for (const c of CASES) {
      expect(changeNumber(c, null)).toBeNull();
      expect(changeNumber(c, review)).toBe(c.pr ? `#${c.pr.number}` : c.original.sha.slice(0, 7));
    }
  });

  it('claims nothing about today in a clean case, only about the day it was checked', async () => {
    const clean = CASES.filter((c) => c.kind === 'clean');
    expect(clean.length).toBeGreaterThan(0);
    for (const c of clean) {
      const note = await Bun.file(`${import.meta.dir}/../../content/annotations/${c.id}.json`).json();
      expect(c.happened).toBe(note.happened);
      for (const text of [c.prompt, c.hint, c.happened, c.why, c.lesson]) {
        expect(text).not.toMatch(/\b(?:today|currently|to this day)\b|\b(?:is|are) still .*\bmain branch\b/i);
      }
    }
  });

  it('returns undefined for unknown case ids', () => {
    expect(getCase('does-not-exist-xyz')).toBeUndefined();
  });

  it('has a unique id for every bundled case, and finds each one by it', () => {
    expect(CASES.length).toBeGreaterThan(0);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    for (const c of CASES) expect(getCase(c.id)).toBe(c);
  });

  it('links the pull request that made the change, not the release that shipped it', () => {
    const c = getCase('homeassistant-zwave-setpoint')!;
    expect(c.pr).toEqual({ number: 102395, url: 'https://github.com/home-assistant/core/pull/102395', base: 'dev' });
    expect(c.original.sha).toStartWith('c7affa75');
  });

  // Their commits were written on a branch, days before the pull request merged.
  it.each([
    ['django-method-decorator-partial', '2018-06-27', '2021-10-20', 1211],
    ['django-sqlite-add-field-alter', '2021-12-11', '2022-11-04', 327],
    ['pip-build-env-cert', '2024-12-14', '2025-02-01', 48],
    ['pytest-tracebackhide-chain', '2023-03-15', '2023-04-13', 29],
    ['requests-chunked-buffering', '2015-10-15', '2015-11-07', 23],
    ['requests-no-proxy-arg', '2017-02-10', '2017-05-27', 105],
    ['tornado-request-cookies', '2011-08-28', '2012-01-22', 146],
    ['twisted-repr-qualname', '2021-05-10', '2021-07-22', 73],
  ])('dates %s from merge to merge: %s to %s, %i days', (id, merged, fixed, days) => {
    const { original, outcome } = getCase(id)!;
    if (outcome.type === 'held') throw new Error(`${id} is not a bug case`);
    expect([original.date.slice(0, 10), outcome.fix.date.slice(0, 10), outcome.daysLive]).toEqual([merged, fixed, days]);
  });

  it('takes the ntpath change and its fix from the same branch', () => {
    const c = getCase('cpython-ntpath-abspath-fallback')!;
    expect(c.pr).toEqual({ number: 8544, url: 'https://github.com/python/cpython/pull/8544', base: 'master' });
    expect(c.outcome).toMatchObject({ daysLive: 88, fix: { sha: 'd03b7757811ae51277f8ed399a9a0fd78dfd3425' } });
  });

  it('says so when the change is one commit from a pull request about something else', () => {
    const c = getCase('twisted-repr-qualname')!;
    expect(c.pr!.number).toBe(1570);
    expect(c.happened).toContain('one commit from pull request #1570');
  });

  it('gives the same number of days in the story as in the timeline', () => {
    const told = CASES.flatMap((c) => {
      const days = c.outcome.type === 'held' ? null : c.outcome.daysLive;
      return [...c.happened.matchAll(/(\d+) days/g)].map((m) => ({ id: c.id, told: Number(m[1]), days }));
    });
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((t) => t.told !== t.days)).toEqual([]);
  });

  it('follows every rule of the case builder in every bundled case', () => {
    expect(CASES.flatMap((c) => problemsWith(c).map((p) => `${c.id}: ${p}`))).toEqual([]);
  });
});

describe('the case rules', () => {
  type Bug = GameCase & { diagnosis: NonNullable<GameCase['diagnosis']>; outcome: { type: 'revert' | 'hotfix' } };
  type Clean = GameCase & { outcome: { type: 'held' } };

  const linesOf = (c: GameCase) => c.files.flatMap((f) => f.hunks.flatMap((h) => h.lines.map((l) => ({ path: f.path, ...l }))));
  const unchanged = (c: GameCase) => linesOf(c).find((l) => l.t === 'ctx')!;
  const tappable = (c: GameCase) => c.files.flatMap((f) => f.hunks.flatMap((h) => h.lines.map((l) => refFor(f.path, l))));
  const bug = () => structuredClone(CASES.find((c) => c.kind === 'bug' && unchanged(c))!) as Bug;
  const clean = () => structuredClone(CASES.find((c) => c.kind === 'clean')!) as Clean;

  function breaksBug(problem: string, name: string, change: (c: Bug) => void) {
    it(`reject a bug case ${name}`, () => {
      const c = bug();
      expect(problemsWith(c)).toEqual([]);
      change(c);
      expect(problemsWith(c)).toEqual([problem]);
    });
  }
  function breaksClean(problem: string, name: string, change: (c: Clean) => void) {
    it(`reject a clean case ${name}`, () => {
      const c = clean();
      expect(problemsWith(c)).toEqual([]);
      change(c);
      expect(problemsWith(c)).toEqual([problem]);
    });
  }

  it('use the same limits, option count and quote length as the builder', async () => {
    const builder = await Bun.file(`${import.meta.dir}/../../tools/build_cases.py`).text();
    const limits = /^LIMITS = (\{.*\})$/m.exec(builder);
    expect(JSON.parse(limits![1])).toEqual(TEXT_LIMITS);
    const categories = /^CATEGORIES = \{([^}]*)\}/m.exec(builder)![1].match(/[a-z-]+/g);
    expect([...categories!].sort()).toEqual(ALL_CATEGORIES.map(String).sort());
    expect(builder).toContain(`len(d["options"]) == 3`);
    expect(builder).toContain(`len(x) <= ${MAX_OPTION} for x in d["options"]`);
    expect(builder).toContain(`len(a["quote"]) >= ${MIN_QUOTE}`);
  });

  breaksBug('answer line cannot be tapped', 'whose answer is the old side of an unchanged line', (c) => {
    const { path, o } = unchanged(c);
    c.answer = [{ path, side: 'old', line: o! }];
  });
  breaksBug('near line cannot be tapped', 'whose near line is the old side of an unchanged line', (c) => {
    const { path, o } = unchanged(c);
    c.near = [{ path, side: 'old', line: o! }];
  });
  breaksBug('answer line cannot be tapped', 'whose answer is not in the diff', (c) => {
    c.answer[0].line = 10_000_000;
  });
  breaksBug('answer line cannot be tapped', 'whose answer is in a file that is not shown', (c) => {
    c.answer[0].path = 'not/shown.py';
  });
  breaksBug('needs one to four answer lines', 'without an answer', (c) => {
    c.answer = [];
  });
  breaksBug('needs one to four answer lines', 'with five answers', (c) => {
    c.answer = tappable(c).slice(0, 5);
  });
  it('accept a bug case with four answers and the new side of an unchanged line', () => {
    const c = bug();
    const { path, n } = unchanged(c);
    const line: LineRef = { path, side: 'new', line: n! };
    c.answer = [line, ...tappable(c).filter((ref) => !sameRef(ref, line)).slice(0, 3)];
    expect(c.answer).toHaveLength(4);
    expect(problemsWith(c)).toEqual([]);
  });
  breaksBug('answer line is listed twice', 'with the same answer line twice', (c) => {
    c.answer = [c.answer[0], { ...c.answer[0] }];
  });
  breaksBug('near line is listed twice', 'with the same near line twice', (c) => {
    const [line] = tappable(c);
    c.near = [line, { ...line }];
  });

  breaksBug('no diagnosis', 'without a diagnosis', (c) => {
    (c as GameCase).diagnosis = null;
  });
  breaksBug('no diagnosis question', 'with an empty diagnosis question', (c) => {
    c.diagnosis.question = ' ';
  });
  breaksBug('needs three options', 'with two options', (c) => {
    c.diagnosis = { ...c.diagnosis, options: ['one way', 'or other'], correct: 0 };
  });
  breaksBug('needs three options', 'with four options', (c) => {
    c.diagnosis = { ...c.diagnosis, options: ['aaaa', 'bbbb', 'cccc', 'dddd'], correct: 0 };
  });
  breaksBug('repeated option', 'with the same option twice', (c) => {
    c.diagnosis = { ...c.diagnosis, options: ['aaaa', 'aaaa ', 'cccc'], correct: 2 };
  });
  breaksBug('empty option', 'with an empty option', (c) => {
    c.diagnosis = { ...c.diagnosis, options: ['aaaa', '  ', 'cccc'], correct: 0 };
  });
  breaksBug('option is too long', 'with an option over the limit', (c) => {
    c.diagnosis = { ...c.diagnosis, options: ['a'.repeat(151), 'b'.repeat(150), 'c'.repeat(150)], correct: 1 };
  });
  breaksBug('correct is not an option', 'whose correct option does not exist', (c) => {
    c.diagnosis.correct = 3;
  });
  breaksBug('length gives the correct option away', 'whose correct option is much the longest', (c) => {
    c.diagnosis = { ...c.diagnosis, options: ['a'.repeat(16), 'b'.repeat(10), 'c'.repeat(10)], correct: 0 };
  });
  it('accept a correct option exactly half as long again as the middle one', () => {
    const c = bug();
    c.diagnosis = { ...c.diagnosis, options: ['a'.repeat(15), 'b'.repeat(10), 'c'.repeat(10)], correct: 0 };
    expect(problemsWith(c)).toEqual([]);
  });

  breaksBug('bad category', 'without a category', (c) => {
    c.category = null;
  });
  breaksBug('bad category', 'with a made-up category', (c) => {
    c.category = 'typo' as Category;
  });
  breaksBug('bug has no fix', 'that was never fixed', (c) => {
    (c as GameCase).outcome = clean().outcome;
  });
  breaksBug('fix has no real quote', 'without a quote', (c) => {
    Object.assign(c.outcome, { quote: '' });
  });
  breaksBug('fix has no real quote', 'with a quote of 14 characters', (c) => {
    Object.assign(c.outcome, { quote: 'x'.repeat(14) });
  });
  breaksBug('bad fix diff', 'whose fix shows no code', (c) => {
    Object.assign(c.outcome, { files: [] });
  });
  breaksBug('bad fix commit', 'whose fix links to another repository', (c) => {
    const { fix } = c.outcome as unknown as { fix: CommitRef };
    fix.url = `https://github.com/someone/else/commit/${fix.sha}`;
  });
  breaksBug('days live does not match the dates', 'with the wrong number of days live', (c) => {
    const outcome = c.outcome as unknown as { daysLive: number };
    outcome.daysLive += 1;
  });
  it('reject a bug case that was fixed before it was made', () => {
    const c = bug();
    (c.outcome as unknown as { fix: CommitRef }).fix.date = '1999-01-01T00:00:00Z';
    expect(problemsWith(c)).toContain('fix is older than the original');
  });

  breaksClean('clean case has a category', 'with a category', (c) => {
    c.category = 'edge-case';
  });
  breaksClean('clean case has a diagnosis', 'with a diagnosis', (c) => {
    c.diagnosis = bug().diagnosis;
  });
  breaksClean('clean case has answer lines', 'with an answer', (c) => {
    c.answer = [refFor(c.files[0].path, c.files[0].hunks[0].lines[0])];
  });
  breaksClean('clean case has near lines', 'with near lines', (c) => {
    c.near = [refFor(c.files[0].path, c.files[0].hunks[0].lines[0])];
  });
  breaksClean('clean case did not hold', 'that was reverted', (c) => {
    (c as GameCase).outcome = bug().outcome as GameCase['outcome'];
  });
  breaksClean('clean case did not survive two years', 'checked a year after it was merged', (c) => {
    const merged = Date.parse(c.original.date);
    Object.assign(c.outcome, { checked: new Date(merged + 365 * DAY_MS).toISOString().slice(0, 10) });
  });

  breaksBug('repository has no licence entry', 'from a repository without a licence entry', (c) => {
    c.repo = 'someone/unlicensed';
    for (const ref of [c.original, (c.outcome as unknown as { fix: CommitRef }).fix]) {
      ref.url = `https://github.com/${c.repo}/commit/${ref.sha}`;
    }
  });
  breaksBug('licence differs from the licence entry', 'that names another licence', (c) => {
    c.license = 'Proprietary';
  });
  for (const field of TEXT_FIELDS) {
    breaksBug(`${field} is empty`, `with an empty ${field}`, (c) => {
      c[field] = ' \n';
    });
    breaksBug(`${field} is too long`, `whose ${field} is one character over the limit`, (c) => {
      c[field] = 'x'.repeat(TEXT_LIMITS[field] + 1);
    });
    breaksBug(`${field} has an em dash`, `with an em dash in its ${field}`, (c) => {
      c[field] = 'one \u2014 two';
    });
  }
  it('accept text of exactly the limit, counting an emoji as one character', () => {
    const c = bug();
    for (const field of TEXT_FIELDS) c[field] = '\u{1F41B}'.repeat(TEXT_LIMITS[field]);
    expect(problemsWith(c)).toEqual([]);
  });
  breaksBug('bad link', 'with a link that is not https', (c) => {
    c.links = [{ label: 'Issue', url: 'http://example.com' }];
  });
  breaksBug('bad pull request link', 'with a pull request link that is not https', (c) => {
    c.pr = { number: 1, url: 'javascript:alert(1)', base: 'main' };
  });
  breaksBug('bad difficulty', 'with a difficulty of 4', (c) => {
    c.difficulty = 4 as GameCase['difficulty'];
  });
  for (const since of [0, 1.5, '2']) {
    breaksBug('bad since', `with since ${JSON.stringify(since)}`, (c) => {
      c.since = since as number;
    });
  }
  breaksBug('bad diff', 'whose file header miscounts the added lines', (c) => {
    c.files[0].add += 1;
  });
  breaksClean('bad diff', 'that shows no code', (c) => {
    c.files = [];
  });
});
