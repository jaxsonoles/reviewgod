/// <reference types="bun" />
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, dailyCases, LAUNCH_DAY, SCHEDULE_VERSION, SEASON_DAYS } from '../lib/game/daily';
import type { Difficulty, GameCase } from '../lib/game/types';
import { checkSchedule, compareSchedules, earliestDate, MARGIN_DAYS, type Schedule } from './check_schedule';

const ROOT = join(import.meta.dirname, '..');

const POOL = Array.from({ length: 60 }, (_, i) => ({
  id: `case-${String(i).padStart(2, '0')}`,
  kind: i % 3 === 0 ? 'clean' : 'bug',
  difficulty: ((i % 5 % 3) + 1) as Difficulty,
  since: 1,
  files: [{ hunks: [{ scope: 'def old()' }] }],
})) as unknown as GameCase[];

const extra = (since: number) => ({ ...POOL[1], id: 'new-case', since });
const edited = (id: string, change: Partial<GameCase>) => POOL.map((c) => (c.id === id ? { ...c, ...change } : c));

function schedule(cases: GameCase[], change: Partial<Schedule> = {}): Schedule {
  return {
    launchDay: LAUNCH_DAY,
    seasonDays: SEASON_DAYS,
    version: SCHEDULE_VERSION,
    deal: (day) => dailyCases(day, cases).map((c) => c.id),
    ...change,
  };
}

/** The day `n` days after launch. */
const day = (n: number) => addDays(LAUNCH_DAY, n);

// Some tests here start git and bun several times, which takes seconds on a slow or busy machine.
setDefaultTimeout(30_000);
const compare = (cases: GameCase[], today: string) => compareSchedules(schedule(POOL), schedule(cases), today);

describe('comparing the shifts dealt before and after a change', () => {
  it('passes when only texts of a case change', () => {
    const texts = POOL.map((c) => ({ ...c, happened: 'new text', files: [] }));
    const report = compare(texts, day(10));
    expect(report.ok).toBe(true);
    expect(report.text).toContain(`${SEASON_DAYS} days compared, ${day(0)} to ${day(SEASON_DAYS - 1)}`);
  });

  it('fails when a difficulty changes, and names the first day, both packs and every day that differs', () => {
    const harder = edited('case-05', { difficulty: 3 });
    const differs = Array.from({ length: SEASON_DAYS }, (_, n) => day(n)).filter(
      (d) => schedule(POOL).deal(d).join() !== schedule(harder).deal(d).join(),
    );
    expect(differs.length).toBeGreaterThan(0);

    const { ok, text } = compare(harder, day(10));
    expect(ok).toBe(false);
    expect(text).toContain(`First day that differs: ${differs[0]}`);
    expect(text).toContain(`before: ${schedule(POOL).deal(differs[0]).join(', ')}\n`);
    expect(text).toContain(`after:  ${schedule(harder).deal(differs[0]).join(', ')}\n`);
    expect(text).toContain(`Days that differ: ${differs.length} `);
  });

  it('fails when a case is removed', () => {
    expect(compare(POOL.slice(1), day(10)).ok).toBe(false);
  });

  it('fails when a case joins a season that has begun, and says which season is free', () => {
    const { ok, text } = compare([...POOL, extra(1)], day(10));
    expect(ok).toBe(false);
    expect(text).toContain('"since": 2 or later');
  });

  it('passes when cases are added for a later season', () => {
    expect(compare([...POOL, extra(2)], day(10)).ok).toBe(true);
    expect(compare([...POOL, extra(3)], day(SEASON_DAYS)).ok).toBe(true);
  });

  it('gives an update three days to reach players', () => {
    // In plain numbers, so a margin that is changed by accident does not go unnoticed.
    expect(compare([...POOL, extra(2)], day(SEASON_DAYS - 4)).ok).toBe(true);
    expect(compare([...POOL, extra(2)], day(SEASON_DAYS - 3)).ok).toBe(false);
  });

  it('tells a developer of a game that is not public yet to move the launch day first', () => {
    const { ok, text } = compare(POOL.slice(1), day(10));
    expect(ok).toBe(false);
    expect(text).toContain(`move LAUNCH_DAY (${LAUNCH_DAY}) to the real launch day first`);
  });

  it('counts a season as begun from the margin before its first day', () => {
    const free = compare([...POOL, extra(2)], day(SEASON_DAYS - MARGIN_DAYS - 1));
    const late = compare([...POOL, extra(2)], day(SEASON_DAYS - MARGIN_DAYS));
    expect(free.ok).toBe(true);
    expect(late.ok).toBe(false);
    expect(late.text).toContain('"since": 3 or later');
    expect(late.text).toMatch(new RegExp(`First day that differs: ${day(SEASON_DAYS)}`));
  });

  it('still protects a season that is over', () => {
    const { ok, text } = compare([...POOL, extra(1)], day(SEASON_DAYS * 3));
    expect(ok).toBe(false);
    expect(text).toContain(`${day(0)} to ${day(SEASON_DAYS * 4 - 1)}`);
  });

  it('protects a day of the current season that is still to come', () => {
    const last = day(SEASON_DAYS - 1);
    const other = schedule(POOL, { deal: (d) => (d === last ? ['other'] : schedule(POOL).deal(d)) });
    const { ok, text } = compareSchedules(schedule(POOL), other, day(0));
    expect(ok).toBe(false);
    expect(text).toContain(`Days that differ: 1 `);
    expect(text).toContain(`First day that differs: ${last}`);
  });

  it('fails when the same cases come in another order, and says so', () => {
    const turned = schedule(POOL, { deal: (d) => schedule(POOL).deal(d).reverse() });
    const { ok, text } = compareSchedules(schedule(POOL), turned, day(0));
    expect(ok).toBe(false);
    expect(text).toContain('(same cases, other order)');
  });

  it('lists days in a row as one range', () => {
    const changed = [day(2), day(3), day(4), day(9)];
    const other = schedule(POOL, { deal: (d) => (changed.includes(d) ? [] : schedule(POOL).deal(d)) });
    const { text } = compareSchedules(schedule(POOL), other, day(0));
    expect(text).toContain(`  ${day(2)} to ${day(4)}, ${day(9)}\n`);
    expect(text).toContain('after:  no cases');
  });

  it('does not let a new SCHEDULE_VERSION excuse a re-dealt season', () => {
    const next = SCHEDULE_VERSION + 1;
    const bumped = compareSchedules(schedule(POOL), schedule(POOL.slice(1), { version: next }), day(10));
    expect(bumped.ok).toBe(false);
    expect(bumped.text).toContain(`SCHEDULE_VERSION went from ${SCHEDULE_VERSION} to ${next}`);
    expect(compareSchedules(schedule(POOL), schedule(POOL, { version: next }), day(10)).ok).toBe(true);
  });
});

describe('the launch day', () => {
  const launching = (launchDay: string, cases = POOL) => schedule(cases, { launchDay });

  it('protects nothing until the margin before launch', () => {
    expect(compare(POOL.slice(1), day(-MARGIN_DAYS - 1)).ok).toBe(true);
    expect(compare(POOL.slice(1), day(-MARGIN_DAYS)).ok).toBe(false);
  });

  it('may move to or from a day that is still to come, however close', () => {
    const moved = compareSchedules(schedule(POOL), launching(day(11), POOL.slice(1)), day(10));
    expect(moved.ok).toBe(true);
    expect(moved.text).toContain(`from ${LAUNCH_DAY} to ${day(11)}`);
    expect(compareSchedules(launching(day(11)), schedule(POOL), day(10)).ok).toBe(true);
  });

  it('may not move once both days have come', () => {
    const moved = { ...launching(day(10)), deal: (d: string) => schedule(POOL).deal(addDays(d, -10)) };
    const { ok, text } = compareSchedules(schedule(POOL), moved, day(10));
    expect(ok).toBe(false);
    expect(text).toContain(`LAUNCH_DAY moved from ${LAUNCH_DAY} to ${day(10)}`);
    expect(text).toContain(`First day that differs: ${LAUNCH_DAY}`);
  });
});

it('takes the date from the time zone where a day starts first', () => {
  expect(earliestDate(new Date('2027-01-12T09:59:59Z'))).toBe('2027-01-12');
  expect(earliestDate(new Date('2027-01-12T10:00:00Z'))).toBe('2027-01-13');
});

describe('checking a branch against a commit', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  function git(dir: string, ...args: string[]) {
    const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false'];
    const res = spawnSync('git', [...who, ...args], { cwd: dir, encoding: 'utf8' });
    if (res.status !== 0) throw new Error(res.stderr);
  }

  const setCases = (dir: string, cases: GameCase[]) => writeFileSync(join(dir, 'content', 'cases.json'), JSON.stringify({ cases, retired: [] }));

  function setCode(dir: string, from: string, to: string) {
    const file = join(dir, 'lib', 'game', 'daily.ts');
    const source = readFileSync(file, 'utf8');
    expect(source).toContain(from);
    writeFileSync(file, source.replace(from, to));
  }

  /** A repository with this project's schedule code and the test cases, committed as origin/master. */
  function project(): string {
    const dir = mkdtempSync(join(tmpdir(), 'got-through-check-schedule-'));
    dirs.push(dir);
    for (const sub of ['lib/game', 'content', 'tools']) mkdirSync(join(dir, sub), { recursive: true });
    for (const file of ['daily.ts', 'cases.ts', 'rng.ts', 'types.ts']) copyFileSync(join(ROOT, 'lib', 'game', file), join(dir, 'lib', 'game', file));
    copyFileSync(join(ROOT, 'tools', 'check_schedule.ts'), join(dir, 'tools', 'check_schedule.ts'));
    setCases(dir, POOL);
    git(dir, 'init', '-q');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'base');
    git(dir, 'update-ref', 'refs/remotes/origin/master', 'HEAD');
    return dir;
  }

  const now = new Date(`${day(10)}T00:00:00Z`);

  it('reads the cases of both sides from their own files', async () => {
    const dir = project();
    setCases(dir, POOL.slice(1));
    git(dir, 'commit', '-q', '-a', '-m', 'remove a case');
    const report = await checkSchedule(dir, 'HEAD^1', now);
    expect(report.ok).toBe(false);
    expect(report.text).toContain(`before: ${schedule(POOL).deal(LAUNCH_DAY).join(', ')}\n`);
    expect(report.text).toContain(`after:  ${schedule(POOL.slice(1)).deal(LAUNCH_DAY).join(', ')}\n`);
  });

  it('compares with the point where the branch left origin/master when no commit is named', async () => {
    const dir = project();
    git(dir, 'checkout', '-q', '-b', 'other');
    setCases(dir, POOL.slice(1));
    git(dir, 'commit', '-q', '-a', '-m', 'master moves on');
    git(dir, 'update-ref', 'refs/remotes/origin/master', 'HEAD');
    git(dir, 'reset', '-q', '--hard', 'HEAD^1');
    setCases(dir, [...POOL, extra(2)]);
    expect(await checkSchedule(dir, undefined, now)).toMatchObject({ ok: true });
  });

  it('deals each side with its own code, so a change to the code that re-deals a season fails too', async () => {
    const dir = project();
    setCode(dir, '`season:${season}`', '`season-v2:${season}`');
    setCode(dir, `SCHEDULE_VERSION = ${SCHEDULE_VERSION}`, `SCHEDULE_VERSION = ${SCHEDULE_VERSION + 1}`);
    const report = await checkSchedule(dir, 'HEAD', now);
    expect(report.ok).toBe(false);
    expect(report.text).toContain('SCHEDULE_VERSION went from');
  });

  it('passes a change to the code that starts in a later season', async () => {
    const dir = project();
    setCode(dir, '`season:${season}`', '`season${season > 1 ? "-v2" : ""}:${season}`');
    setCode(dir, `SCHEDULE_VERSION = ${SCHEDULE_VERSION}`, `SCHEDULE_VERSION = ${SCHEDULE_VERSION + 1}`);
    expect(await checkSchedule(dir, 'HEAD', now)).toMatchObject({ ok: true });
  });

  it('exits with 0 for no change, 1 for a change and 2 when it cannot compare', () => {
    const dir = project();
    // The command reads the real clock, so the game of this test launched yesterday, whenever the test runs:
    // the launch day has come everywhere, and there is one season to deal, not one more for every month that passes.
    const launched = addDays(earliestDate(new Date()), -1);
    setCode(dir, `LAUNCH_DAY = '${LAUNCH_DAY}'`, `LAUNCH_DAY = '${launched}'`);
    git(dir, 'commit', '-q', '-a', '-m', 'launched');
    const run = (ref: string) => spawnSync(process.execPath, ['tools/check_schedule.ts', ref], { cwd: dir, encoding: 'utf8' });
    expect(run('HEAD').status).toBe(0);
    setCases(dir, POOL.slice(1));
    const changed = run('HEAD');
    expect(changed.status).toBe(1);
    expect(changed.stdout).toContain(`First day that differs: ${launched}`);
    const lost = run('no-such-commit');
    expect(lost.status).toBe(2);
    expect(lost.stderr).toContain('The schedule could not be checked.');
  });
});
