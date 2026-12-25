import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import type { SavedShift } from '@/lib/game/daily';
import type { Review } from '@/lib/game/stats';
import type { GameSettings, PersistedGameState } from '@/lib/game/store';
import type { DiffLine, GameCase, LineRef } from '@/lib/game/types';
import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import { addDays, dailyCases, LAUNCH_DAY } from '../lib/game/daily';
import { judge, points, type Decision, type Verdict } from '../lib/game/scoring';

export { expect };

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/** The player's time zone, unless a test picks another. Not UTC, so mixing up UTC and local days would show. */
export const HOME_ZONE = 'America/New_York';

/** The moment a clock in `zone` shows `time` on `day`, whatever zone this machine is in. */
export function zonedTime(day: string, time: string, zone: string): Date {
  const wanted = Date.parse(`${day}T${time}Z`);
  const shown = (at: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(at);
    const get = (type: string) => parts.find((p) => p.type === type)?.value;
    return Date.parse(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}Z`);
  };
  return new Date(wanted + (wanted - shown(wanted)));
}

// ---------------------------------------------------------------------------
// Cases and answers, from the bundle the game ships, so new cases never break a test
// ---------------------------------------------------------------------------

function lineAt(item: GameCase, ref: LineRef): DiffLine {
  const lines = item.files.filter((f) => f.path === ref.path).flatMap((f) => f.hunks.flatMap((h) => h.lines));
  const line = lines.find((l) => (ref.side === 'old' ? l.t === 'del' && l.o === ref.line : l.t !== 'del' && l.n === ref.line));
  if (!line) throw new Error(`${item.id} has no line ${ref.side}:${ref.line} in ${ref.path}`);
  return line;
}

export const refOf = (path: string, l: DiffLine): LineRef =>
  l.t === 'del' ? { path, side: 'old', line: l.o ?? 0 } : { path, side: 'new', line: l.n ?? 0 };

const KIND = { ctx: 'unchanged', add: 'added', del: 'removed' } as const;

/** What a screen reader calls a line of the diff. */
export function lineName(item: GameCase, ref: LineRef): string {
  const l = lineAt(item, ref);
  return `Line ${l.t === 'del' ? l.o : l.n}, ${KIND[l.t]}: ${l.s.trim() || 'blank'}`;
}

/** Every changed line. These are never folded away, so a player can always tap them. */
export function changedLines(item: GameCase): LineRef[] {
  return item.files.flatMap((f) => f.hunks.flatMap((h) => h.lines.filter((l) => l.t !== 'ctx').map((l) => refOf(f.path, l))));
}

/** The first changed line that gives `verdict` and has a name no other line shares, or undefined. */
export function lineFor(item: GameCase, verdict: Verdict): LineRef | undefined {
  const names = item.files.flatMap((f) => f.hunks.flatMap((h) => h.lines.map((l) => lineName(item, refOf(f.path, l)))));
  return changedLines(item).find((ref) => {
    if (judge(item, { type: 'request-changes', at: ref }) !== verdict) return false;
    const name = lineName(item, ref);
    return names.filter((n) => n === name).length === 1;
  });
}

const APPROVALS: readonly Verdict[] = ['got-through', 'clean-approve'];

/** A decision that leads to `verdict` on this case, or undefined when there is none. */
export function decisionFor(item: GameCase, verdict: Verdict): Decision | undefined {
  if (APPROVALS.includes(verdict)) {
    const approve: Decision = { type: 'approve' };
    return judge(item, approve) === verdict ? approve : undefined;
  }
  const at = lineFor(item, verdict);
  return at && { type: 'request-changes', at };
}

/** The first case that allows every one of these verdicts, tutorial case excluded. */
export function caseWith(verdicts: Verdict[], also: (c: GameCase) => boolean = () => true): GameCase {
  const hit = CASES.find((c) => c.id !== TUTORIAL_CASE_ID && verdicts.every((v) => decisionFor(c, v)) && also(c));
  if (!hit) throw new Error(`No case allows ${verdicts.join(' and ')}`);
  return hit;
}

export interface Planned {
  item: GameCase;
  decision: Decision;
  verdict: Verdict;
}

/** Gives every page of a pack its own way to go: `wanted` in any order, then the right answer for the rest. */
function assign(pack: GameCase[], wanted: Verdict[]): Planned[] | null {
  const plan = new Map<GameCase, Verdict>();
  const place = (i: number): boolean => {
    if (i === wanted.length) return true;
    for (const c of pack) {
      if (plan.has(c) || !decisionFor(c, wanted[i])) continue;
      plan.set(c, wanted[i]);
      if (place(i + 1)) return true;
      plan.delete(c);
    }
    return false;
  };
  if (!place(0)) return null;
  const out: Planned[] = [];
  for (const item of pack) {
    const verdict = plan.get(item) ?? (item.kind === 'bug' ? 'caught' : 'clean-approve');
    const decision = decisionFor(item, verdict);
    if (!decision) return null;
    out.push({ item, decision, verdict });
  }
  return out;
}

export interface Day {
  day: string;
  pack: GameCase[];
  plan: Planned[];
}

/** The first day, soon after launch, whose shift can be played with all of these verdicts in it. */
export function dayWith(wanted: Verdict[], also: (plan: Planned[]) => boolean = () => true): Day {
  for (let i = 2; i < 60; i++) {
    const day = addDays(LAUNCH_DAY, i);
    const pack = dailyCases(day);
    const plan = assign(pack, wanted);
    if (plan && also(plan)) return { day, pack, plan };
  }
  throw new Error(`No shift in the first 60 days allows ${wanted.join(', ')}`);
}

/** The day most tests are played on. */
export const TODAY: string = dayWith(['caught', 'got-through', 'false-alarm']).day;

// ---------------------------------------------------------------------------
// Saved progress
// ---------------------------------------------------------------------------

export const SAVE_KEY = 'got-through-game';
export const SAVE_VERSION = 3;

export interface StoredSave {
  state: PersistedGameState;
  version: number;
}

/** A finished review as the game would have saved it, scored by the game's own engine. */
export function madeReview(
  item: GameCase,
  verdict: Verdict,
  { day, at, mode = 'shift', hintUsed = false, diagnosisCorrect = null, run }: Partial<Review> & { day: string; at?: number }
): Review {
  const decision = decisionFor(item, verdict);
  if (!decision) throw new Error(`${item.id} cannot end as ${verdict}`);
  return {
    caseId: item.id,
    day,
    mode,
    at: at ?? zonedTime(day, '09:00:00', HOME_ZONE).getTime(),
    seconds: 60,
    ...(run ? { run } : {}),
    decision,
    verdict,
    hintUsed,
    diagnosisCorrect,
    points: points(item, verdict, { hintUsed, diagnosisCorrect }),
  };
}

export function packOf(day: string): SavedShift {
  return { day, ids: dailyCases(day).map((c) => c.id), scheduleVersion: 1 };
}

/** A save of a player who is past the introduction. */
export function savedGame(
  state: Partial<Omit<PersistedGameState, 'settings'>> & { settings?: Partial<GameSettings> } = {}
): StoredSave {
  const { settings, ...rest } = state;
  return {
    state: {
      reviews: [],
      shift: null,
      packs: [],
      earned: {},
      onCall: { run: null, best: null },
      replacedAt: 0,
      editedAt: {},
      ...rest,
      settings: { haptics: true, theme: 'system', onboarded: true, ...settings },
    },
    version: SAVE_VERSION,
  };
}

/** Puts a save in the browser before the game is opened. Text is stored as it is, damaged or not. */
export async function seed(page: Page, save: StoredSave | string): Promise<void> {
  // Any file of the site gives access to its storage without starting the game.
  await page.goto('/manifest.json');
  const text = typeof save === 'string' ? save : JSON.stringify(save);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [SAVE_KEY, text] as const);
}

export async function rawSave(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), SAVE_KEY);
}

export async function readSave(page: Page): Promise<StoredSave> {
  const text = await rawSave(page);
  if (text === null) throw new Error('Nothing is saved');
  return JSON.parse(text) as StoredSave;
}

/** Waits until storage holds exactly these reviews, as "case verdict", in any order. */
export async function expectSaved(page: Page, reviews: { item: GameCase; verdict: Verdict }[]): Promise<void> {
  const wanted = reviews.map((r) => `${r.item.id} ${r.verdict}`).sort();
  await expect
    .poll(async () => (await readSave(page)).state.reviews.map((r) => `${r.caseId} ${r.verdict}`).sort())
    .toEqual(wanted);
}

// ---------------------------------------------------------------------------
// A slow machine
// ---------------------------------------------------------------------------

/** How many times slower than this machine the browser runs, from `CPU_SLOWDOWN`. For finding tests that race. */
async function slowDown(page: Page): Promise<void> {
  const rate = Number(process.env.CPU_SLOWDOWN ?? 1);
  if (rate === 1) return;
  const browser = await page.context().newCDPSession(page);
  await browser.send('Emulation.setCPUThrottlingRate', { rate });
}

// ---------------------------------------------------------------------------
// The test itself: a fixed clock, a fixed time zone, and no unexpected errors
// ---------------------------------------------------------------------------

/** Uncaught errors and console errors of every page in the context. A test may expect some of them. */
export class ErrorLog {
  private readonly seen: string[] = [];
  private readonly expected: RegExp[] = [];

  watch(context: BrowserContext): void {
    context.on('weberror', (e) => this.seen.push(String(e.error())));
    context.on('console', (m) => {
      if (m.type() === 'error') this.seen.push(`${m.text()} (${m.location().url})`);
    });
  }

  allow(pattern: RegExp): void {
    this.expected.push(pattern);
  }

  unexpected(): string[] {
    return this.seen.filter((text) => !this.expected.some((p) => p.test(text)));
  }
}

interface Options {
  /** the local day the game is opened on */
  day: string;
  /** the local time the game is opened at */
  time: string;
}

export const test = base.extend<Options & { errors: ErrorLog }>({
  day: [TODAY, { option: true }],
  time: ['10:00:00', { option: true }],
  timezoneId: HOME_ZONE,
  locale: 'en-US',
  // Animations only slow the tests down. The verdicts, texts and points are the same without them.
  contextOptions: async ({ contextOptions }, use) => use({ ...contextOptions, reducedMotion: 'reduce' }),
  // Only the offline tests need the service worker, which downloads the whole game on every first visit.
  serviceWorkers: 'block',
  errors: [
    async ({ context, day, time, timezoneId }, use) => {
      const errors = new ErrorLog();
      errors.watch(context);
      // The clock runs on from here, so nothing the game waits for hangs.
      await context.clock.install({ time: zonedTime(day, time, timezoneId ?? HOME_ZONE) });
      await use(errors);
      expect(errors.unexpected(), 'uncaught errors and console errors').toEqual([]);
    },
    { auto: true },
  ],
  page: async ({ page }, use) => {
    await slowDown(page);
    await use(page);
  },
});

// ---------------------------------------------------------------------------
// Playing
// ---------------------------------------------------------------------------

/** The headline of each verdict, as the player reads it. */
export const HEADLINE: Record<Verdict, string> = {
  caught: 'Caught it',
  close: 'Close enough to stop it',
  'wrong-line': 'Right call, wrong line',
  'got-through': 'It got through',
  'clean-approve': 'Approved clean',
  'false-alarm': 'False alarm',
};

/** The short word for each verdict, on list rows. */
export const LABEL: Record<Verdict, string> = {
  caught: 'Caught',
  close: 'Close',
  'wrong-line': 'Wrong line',
  'got-through': 'Got through',
  'clean-approve': 'Approved clean',
  'false-alarm': 'False alarm',
};

export const heading = (page: Page, name: string, level?: number): Locator =>
  page.getByRole('heading', { name, exact: true, level });

export const button = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true });

/** Text the player can see. Screens further back in the history stay in the page, out of sight. */
export const text = (page: Page, value: string | RegExp, exact = false): Locator =>
  page.getByText(value, { exact }).filter({ visible: true });

/** A commit title as plain words, the way list rows are announced. */
export const plainTitle = (title: string): string => (title.split('`').length % 2 === 1 ? title.replaceAll('`', '') : title);

/** The row of a case in any list. */
export function row(page: Page, item: GameCase): Locator {
  return page.getByRole('link').filter({ hasText: item.repo }).and(page.getByRole('link', { name: plainTitle(item.title).replace(/[.\s]+$/, '') }));
}

/** Whether nothing lies over it, and it is where a finger can get at it. */
export const isFree = (part: Locator) =>
  part.evaluate((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    // Not in the very corner, which can be round.
    const [x, y] = [Math.min(8, (right - left) / 4), Math.min(8, (bottom - top) / 4)];
    return [[left + x, top + y], [right - x, bottom - y], [(left + right) / 2, (top + bottom) / 2]].every(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return !!hit && (el.contains(hit) || hit.contains(el));
    });
  });

/**
 * Makes the text of every page opened from now on larger. The size is set on `<html>`, so what is in rem grows, but
 * media queries do not see it: a layout that follows the text size of the browser itself stays as it was. For that there
 * is `setBrowserText`.
 */
export async function growText(page: Page, percent: number): Promise<void> {
  await page.addInitScript((size) => {
    const grow = () => document.documentElement?.style.setProperty('font-size', size);
    grow();
    document.addEventListener('DOMContentLoaded', grow);
  }, `${percent}%`);
}

/**
 * Makes the text larger as a player does it: in the settings of the browser. Media queries follow it. Works at once, also
 * in a page that is open.
 */
export async function setBrowserText(page: Page, percent: number): Promise<void> {
  const browser = await page.context().newCDPSession(page);
  await browser.send('Page.enable');
  await browser.send('Page.setFontSizes', { fontSizes: { standard: Math.round(0.16 * percent), fixed: Math.round(0.13 * percent) } });
}

/**
 * What is wrong with how a notice, a button or another small part is drawn: words broken in two, texts that are cut off,
 * and parts outside its box or the screen.
 */
export const flaws = (part: Locator) =>
  part.evaluate((el) => {
    const out: string[] = [];
    // The box with the border is the part itself or the first thing in it. Without a border it is the part itself.
    const card = ([el, ...el.querySelectorAll('*')].find((e) => parseFloat(getComputedStyle(e).borderTopWidth) > 0) ?? el).getBoundingClientRect();
    const outside = ({ left, top, right, bottom }: DOMRect) =>
      left < Math.max(0, card.left) - 0.5 || right > Math.min(innerWidth, card.right) + 0.5 || top < card.top - 0.5 || bottom > card.bottom + 0.5;
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = texts.currentNode as Text;
      const box = node.parentElement!;
      if (!node.data.trim()) continue;
      if (node.data.trim().length > 4 && box.getBoundingClientRect().width < 2 * parseFloat(getComputedStyle(box).fontSize)) out.push(`"${node.data}" has a box a few letters wide at most`);
      if (box.scrollWidth > box.clientWidth + 1) out.push(`"${node.data}" is cut off`);
      for (const word of node.data.matchAll(/[^\s-]+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const boxes = [...range.getClientRects()];
        if (new Set(boxes.map((b) => Math.round(b.top))).size > 1) out.push(`"${word[0]}" is broken in two`);
        if (boxes.some(outside)) out.push(`"${word[0]}" sticks out`);
      }
    }
    for (const part of el.querySelectorAll('*')) if (outside(part.getBoundingClientRect())) out.push(`${part.getAttribute('aria-label') ?? part.tagName} sticks out`);
    return [...new Set(out)];
  });

/** One more tab of the same browser, sharing its storage with the others. */
export async function openTab(context: BrowserContext): Promise<Page> {
  const tab = await context.newPage();
  await slowDown(tab);
  return tab;
}

/** Opens the queue and waits until the saved progress is on it. */
export async function openQueue(page: Page): Promise<void> {
  await page.goto('/');
  await expect(heading(page, 'Today’s shift')).toBeVisible();
  await expect(text(page, /^\d of \d reviewed$/)).toBeVisible();
}

/** Opens one of the four main screens the way a player does, from the tabs or the sidebar. */
export async function goTo(page: Page, name: 'Queue' | 'Practice' | 'Post-mortems' | 'You'): Promise<void> {
  await page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
  await expect(heading(page, name === 'You' ? 'Performance review' : name, 1)).toBeVisible();
}

export function diffLine(page: Page, item: GameCase, ref: LineRef): Locator {
  return page.getByRole('button', { name: lineName(item, ref), exact: true });
}

/** Waits for the review screen of this case. */
export async function expectReviewing(page: Page, item: GameCase): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: plainTitle(item.title) })).toBeVisible();
  await expect(button(page, 'Approve')).toBeVisible();
}

/** Taps a line and requests changes, or approves. */
export async function decide(page: Page, item: GameCase, decision: Decision): Promise<void> {
  await expectReviewing(page, item);
  if (decision.type === 'approve') return button(page, 'Approve').click();
  await diffLine(page, item, decision.at).click();
  const { side, line } = decision.at;
  await expect(text(page, `Blocking on ${side === 'old' ? 'removed ' : ''}line ${line}`)).toBeVisible();
  await button(page, 'Request changes').click();
}

/** Answers the question after a hit. Points are promised only on an attempt that counts. */
export async function diagnose(page: Page, item: GameCase, right: boolean, { counted = true } = {}): Promise<void> {
  const q = item.diagnosis;
  if (!q) throw new Error(`${item.id} has no diagnosis`);
  await expect(heading(page, q.question)).toBeVisible();
  const intro = counted ? 'Good spot. One more question for 50 bonus points.' : 'Good spot. One more question: what breaks?';
  await expect(text(page, intro, true)).toBeVisible();
  const pick = right ? q.correct : (q.correct + 1) % q.options.length;
  await page.getByRole('radio', { name: q.options[pick] }).click();
  const praise = counted ? 'Right. +50 points.' : 'Right.';
  await expect(text(page, right ? praise : `Not quite. The right answer is “${q.options[q.correct]}”.`, true)).toBeVisible();
  await button(page, 'See what happened').click();
}

export async function expectVerdict(page: Page, verdict: Verdict, score: number): Promise<void> {
  await expect(heading(page, HEADLINE[verdict], 1)).toBeVisible();
  await expect(text(page, score > 0 ? `+${score} points` : 'No points this time', true)).toBeVisible();
}

export interface Played extends Planned {
  hintUsed: boolean;
  diagnosisCorrect: boolean | null;
  points: number;
}

/** Plays the open review to its verdict screen, and checks that the verdict and the points are the engine's. */
export async function play(
  page: Page,
  planned: Planned,
  { hint = false, diagnosis = true }: { hint?: boolean; diagnosis?: boolean } = {}
): Promise<Played> {
  const { item, decision, verdict } = planned;
  await expectReviewing(page, item);
  if (hint) {
    await button(page, 'Ask a teammate').click();
    await expect(text(page, item.hint)).toBeVisible();
  }
  await decide(page, item, decision);
  const asked = (verdict === 'caught' || verdict === 'close') && item.diagnosis !== null;
  if (asked) await diagnose(page, item, diagnosis);
  const diagnosisCorrect = asked ? diagnosis : null;
  const score = points(item, verdict, { hintUsed: hint, diagnosisCorrect });
  await expectVerdict(page, verdict, score);
  return { ...planned, hintUsed: hint, diagnosisCorrect, points: score };
}

/** Plays every page of an open shift, from its first review to the button that leads to the report. */
export async function playShift(page: Page, plan: Planned[]): Promise<Played[]> {
  const played: Played[] = [];
  for (const [i, planned] of plan.entries()) {
    played.push(await play(page, planned));
    if (i < plan.length - 1) await button(page, 'Next pull request').click();
  }
  return played;
}
