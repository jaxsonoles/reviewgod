import type { Page } from '@playwright/test';
import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import { isGood, type Verdict } from '../lib/game/scoring';
import type { GameCase } from '@/lib/game/types';
import {
  button,
  caseWith,
  decide,
  decisionFor,
  diagnose,
  expect,
  expectReviewing,
  expectSaved,
  goTo,
  heading,
  LABEL,
  madeReview,
  openQueue,
  play,
  readSave,
  row,
  savedGame,
  seed,
  test,
  text,
  TODAY,
  type Played,
} from './helpers';

/** The order of the run in progress, as cases. */
async function runOrder(page: Page): Promise<GameCase[]> {
  await expect.poll(async () => (await readSave(page)).state.onCall.run?.order.length ?? 0).toBeGreaterThan(0);
  const { run } = (await readSave(page)).state.onCall;
  return run!.order.map((id) => CASES.find((c) => c.id === id)!);
}

const budget = (page: Page, left: number) => page.getByRole('img', { name: `Error budget: ${left} of 3 left`, exact: true });

const answer = (item: GameCase, good: boolean) => {
  const wanted: Verdict[] = item.kind === 'bug' ? (good ? ['caught', 'close'] : ['got-through']) : good ? ['clean-approve'] : ['false-alarm'];
  const verdict = wanted.find((v) => decisionFor(item, v))!;
  return { item, verdict, decision: decisionFor(item, verdict)! };
};

test('a run goes on until the third mistake, then reports what happened', async ({ page }) => {
  test.slow();
  await seed(page, savedGame());
  await openQueue(page);
  await button(page, 'Take the pager').click();
  await expect(budget(page, 3)).toBeVisible();
  const order = await runOrder(page);
  expect(order.map((c) => c.id)).not.toContain(TUTORIAL_CASE_ID);

  const played: Played[] = [];
  let left = 3;
  for (const [i, good] of [true, false, true, false, false].entries()) {
    await expect(text(page, `Page ${i + 1}`, true)).toBeVisible();
    await expect(budget(page, left)).toBeVisible();
    const done = await play(page, answer(order[i], good));
    expect(isGood(done.verdict)).toBe(good);
    if (!good) left -= 1;
    await expect(budget(page, left)).toBeVisible();
    played.push(done);
    if (left > 0) await button(page, 'Next page').click();
  }
  await expect(button(page, 'Next page')).toBeHidden();
  await button(page, 'See how the run went').click();

  const points = played.reduce((n, p) => n + p.points, 0).toLocaleString('en-US');
  await expect(heading(page, 'Out of error budget')).toBeVisible();
  await expect(text(page, 'You handled 5 pages first.')).toBeVisible();
  await expect(text(page, 'of 5', true)).toBeVisible();
  await expect(text(page, `Best run: 2 handled well, ${points} pts`)).toBeVisible();
  for (const p of played) await expect(row(page, p.item)).toHaveAccessibleName(new RegExp(`Reviewed: ${LABEL[p.verdict]}\\.$`));
  await expectSaved(page, played);

  // The run stays over, and the best run stays, after a reload.
  await page.reload();
  await expect(heading(page, 'Out of error budget')).toBeVisible();
  await expect(text(page, `Best run: 2 handled well, ${points} pts`)).toBeVisible();
  // It is not a shift: nothing of the day's queue is done, and there is no streak.
  await openQueue(page);
  await expect(text(page, '0 of 5 reviewed', true)).toBeVisible();
  await expect(text(page, '0 days', true)).toBeVisible();
});

test('a page reviewed before the run earns nothing, and the rows add up to the points of the run', async ({ page }) => {
  const seen = caseWith(['caught', 'got-through'], (c) => c.difficulty === 3 && c.diagnosis !== null);
  const fresh = caseWith(['clean-approve']);
  const later = caseWith(['got-through'], (c) => c !== seen);
  await seed(
    page,
    savedGame({
      reviews: [madeReview(seen, 'got-through', { day: TODAY, mode: 'practice' })],
      onCall: { run: { id: 'run-1', startedAt: 1, order: [seen.id, fresh.id, later.id] }, best: null },
    })
  );
  await page.goto(`/review/${seen.id}?mode=oncall&run=run-1`);
  await expect(text(page, 'Page 1', true)).toBeVisible();
  await decide(page, seen, decisionFor(seen, 'caught')!);
  await diagnose(page, seen, true, { counted: false });
  await expect(heading(page, 'Caught it', 1)).toBeVisible();
  await expect(text(page, 'Seen before, no points').first()).toBeVisible();
  await button(page, 'Next page').click();
  const done = await play(page, answer(fresh, true));
  await button(page, 'Take a break').click();

  await expect(text(page, `2 pages handled, 2 went well, ${done.points} points from first attempts.`)).toBeVisible();
  await expect(row(page, seen).getByText('Seen before', { exact: true })).toBeVisible();
  await expect(row(page, seen).getByText('0 pts', { exact: true })).toBeVisible();
  await expect(row(page, fresh).getByText(`${done.points} pts`, { exact: true })).toBeVisible();
  await expect(row(page, fresh).getByText('Seen before')).toBeHidden();
});

test('a run can be left and picked up at the same page, with the same budget', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/oncall');
  await button(page, 'Take the pager').click();
  const order = await runOrder(page);
  await play(page, answer(order[0], false));
  await button(page, 'Take a break').click();
  await expect(text(page, '1 page handled, 0 went well')).toBeVisible();
  await page.reload();
  await expect(budget(page, 2)).toBeVisible();
  await button(page, 'Continue the run').click();
  await expect(text(page, 'Page 2', true)).toBeVisible();
  await expectReviewing(page, order[1]);
});

test('starting over asks first, and a new run has a full budget', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/oncall');
  await button(page, 'Take the pager').click();
  const order = await runOrder(page);
  await play(page, answer(order[0], true));
  await button(page, 'Take a break').click();
  await button(page, 'Start over').click();
  await button(page, 'Keep this run').click();
  await expect(text(page, 'Run in progress')).toBeVisible();
  await button(page, 'Start over').click();
  await button(page, 'Start a new run').click();
  await expect(text(page, 'Page 1', true)).toBeVisible();
  await expect(budget(page, 3)).toBeVisible();
  const { state } = await readSave(page);
  expect(state.onCall.run!.order[0]).not.toBe(order[0].id);
  expect(state.onCall.best?.good).toBe(1);
});

test('the report of a run can be shared without giving anything away', async ({ page }) => {
  await page.addInitScript(() => {
    const shared: string[] = [];
    Object.assign(window, { shared });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void shared.push(t) }, configurable: true });
    delete (Navigator.prototype as { share?: unknown }).share;
  });
  await seed(page, savedGame());
  await page.goto('/oncall');
  await button(page, 'Take the pager').click();
  const order = await runOrder(page);
  for (let i = 0; i < 3; i++) {
    await play(page, answer(order[i], false));
    await button(page, i < 2 ? 'Next page' : 'See how the run went').click();
  }
  await button(page, 'Share').click();
  await expect(button(page, 'Copied to clipboard')).toBeVisible();
  const [shared] = await page.evaluate(() => (window as unknown as { shared: string[] }).shared);
  expect(shared.split('\n').slice(0, 3)).toEqual(['Got Through, on call', '0 of 3 handled well', 'Error budget left: 0 of 3']);
  for (const item of order.slice(0, 3)) {
    expect(shared).not.toContain(item.title);
    expect(shared).not.toContain(item.repo);
  }
});

test('on call can be started from Practice too', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await goTo(page, 'Practice');
  await button(page, 'Take the pager').click();
  await expect(text(page, 'Page 1', true)).toBeVisible();
});
