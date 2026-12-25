/// <reference types="bun" />
// Compares the shifts the game deals before and after a change, and fails when a shift that players may
// already have been dealt would change. Usage: bun tools/check_schedule.ts [commit to compare with]
// Without a commit, it compares the files on disk with the point where the branch left origin/master.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { addDays, dayIndex } from '../lib/game/daily';

/**
 * Days an update may need to reach players. A season that starts within this many days counts as begun, so a
 * change that is merged late or installed late does not re-deal a season someone is already playing.
 */
export const MARGIN_DAYS = 3;

/** One side of the comparison: the schedule code and the cases of one version of the project. */
export interface Schedule {
  launchDay: string;
  seasonDays: number;
  version: number;
  /** The case ids of a day, in the order they are played. */
  deal: (day: string) => string[];
}

export interface Report {
  ok: boolean;
  text: string;
}

/** The date in the time zone where a day starts first (UTC+14), which is the newest day anyone is playing. */
export function earliestDate(now: Date): string {
  return new Date(now.getTime() + 14 * 3_600_000).toISOString().slice(0, 10);
}

function seasonOn(day: string, s: Schedule): number {
  return Math.floor((dayIndex(day) - dayIndex(s.launchDay)) / s.seasonDays) + 1;
}

/** Writes days in order as ranges: "2026-12-16 to 2026-12-19, 2026-12-22". */
function ranges(days: string[]): string {
  const out: string[][] = [];
  for (const day of days) {
    const last = out.at(-1);
    if (last && addDays(last[last.length - 1], 1) === day) last.push(day);
    else out.push([day]);
  }
  return out.map((r) => (r.length === 1 ? r[0] : `${r[0]} to ${r[r.length - 1]}`)).join(', ');
}

/**
 * Deals every day from launch to the end of the current season on both sides. `today` is the date from
 * `earliestDate`. The whole current season counts, not only its days so far, because a season is dealt as one.
 */
export function compareSchedules(base: Schedule, head: Schedule, today: string): Report {
  const newest = addDays(today, MARGIN_DAYS);
  // Nobody has been dealt a shift of a game that has not launched. A change that moves LAUNCH_DAY to or from a
  // day still to come is the release change (#87), so it passes, also less than the margin before that day.
  if (base.launchDay !== head.launchDay) {
    const later = [base.launchDay, head.launchDay].sort()[1];
    if (later > today) {
      return {
        ok: true,
        text: `LAUNCH_DAY moves from ${base.launchDay} to ${head.launchDay}. ${later} is still to come, so this counts as a game that has not launched: no shift is protected, and none was compared.`,
      };
    }
  } else if (head.launchDay > newest) {
    return { ok: true, text: `The game launches on ${head.launchDay}. No shift is protected yet, so none was compared.` };
  }

  const first = [base.launchDay, head.launchDay].sort()[0];
  const ends = [base, head].map((s) => addDays(s.launchDay, seasonOn(newest, s) * s.seasonDays - 1));
  const last = ends.sort()[1];

  const changed: { day: string; before: string[]; after: string[] }[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) {
    const before = base.deal(day);
    const after = head.deal(day);
    if (before.join() !== after.join()) changed.push({ day, before, after });
  }

  const compared = `${dayIndex(last) - dayIndex(first) + 1} days compared, ${first} to ${last}`;
  if (changed.length === 0) return { ok: true, text: `No shift changes in the current season or before it (${compared}).` };

  const { day, before, after } = changed[0];
  const sameCases = [...before].sort().join() === [...after].sort().join();
  const lines = [
    'This change re-deals shifts that players may already have been dealt.',
    '',
    `First day that differs: ${day}${sameCases ? ' (same cases, other order)' : ''}`,
    `  before: ${before.join(', ') || 'no cases'}`,
    `  after:  ${after.join(', ') || 'no cases'}`,
    '',
    `Days that differ: ${changed.length} (${compared})`,
    `  ${ranges(changed.map((c) => c.day))}`,
    '',
    `A new case needs "since": ${seasonOn(newest, head) + 1} or later. A season counts as begun ${MARGIN_DAYS} days before it starts.`,
    'Changing the difficulty or kind of a case, removing one, or changing the schedule code must leave these days as they are.',
    `If the game is not public yet, move LAUNCH_DAY (${head.launchDay}) to the real launch day first, in a change of its own. Until that day is still to come, its first season counts as dealt.`,
  ];
  if (base.launchDay !== head.launchDay) lines.push(`LAUNCH_DAY moved from ${base.launchDay} to ${head.launchDay}, which renumbers every shift.`);
  if (base.version !== head.version) {
    lines.push(`SCHEDULE_VERSION went from ${base.version} to ${head.version}. That does not make it safe: players who have not updated still get the old shifts.`);
  }
  return { ok: false, text: lines.join('\n') };
}

function git(root: string, args: string[]): string {
  const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(res.stderr || String(res.error ?? '')).trim()}`);
  return res.stdout;
}

/** Loads the schedule code in `root` together with the cases next to it. */
async function load(root: string): Promise<Schedule> {
  const daily = await import(pathToFileURL(join(root, 'lib', 'game', 'daily.ts')).href);
  const { LAUNCH_DAY, SEASON_DAYS, SCHEDULE_VERSION, dailyCases } = daily;
  if (!LAUNCH_DAY || !SEASON_DAYS || !SCHEDULE_VERSION || !dailyCases) {
    throw new Error('lib/game/daily.ts must export LAUNCH_DAY, SEASON_DAYS, SCHEDULE_VERSION and dailyCases on both sides');
  }
  return {
    launchDay: LAUNCH_DAY,
    seasonDays: SEASON_DAYS,
    version: SCHEDULE_VERSION,
    deal: (day) => dailyCases(day).map((c: { id: string }) => c.id),
  };
}

/** Compares the files in `root` with those of `ref`, each dealt by its own code from its own cases. */
export async function checkSchedule(root: string, ref: string | undefined, now: Date): Promise<Report> {
  const base = ref ?? git(root, ['merge-base', 'origin/master', 'HEAD']).trim();
  const dir = mkdtempSync(join(tmpdir(), 'got-through-schedule-'));
  try {
    const files = git(root, ['ls-tree', '-r', '-z', '--name-only', base, '--', 'lib/game', 'content/cases.json'])
      .split('\0')
      .filter((f) => f && !f.endsWith('.test.ts'));
    if (!files.includes('lib/game/daily.ts')) throw new Error(`There is no lib/game/daily.ts in ${base}.`);
    for (const file of files) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), git(root, ['show', `${base}:${file}`]));
    }
    return compareSchedules(await load(dir), await load(root), earliestDate(now));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const report = await checkSchedule(join(import.meta.dirname, '..'), process.argv[2], new Date());
    console.log(report.text);
    process.exitCode = report.ok ? 0 : 1;
  } catch (err) {
    console.error(`The schedule could not be checked. ${err instanceof Error ? err.message : err}`);
    process.exitCode = 2;
  }
}
