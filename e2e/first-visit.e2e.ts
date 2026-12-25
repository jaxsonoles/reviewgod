import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import type { Page } from '@playwright/test';
import {
  button,
  decisionFor,
  diagnose,
  diffLine,
  expect,
  expectReviewing,
  goTo,
  heading,
  HEADLINE,
  lineFor,
  openQueue,
  play,
  rawSave,
  readSave,
  row,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

const tutorial = CASES.find((c) => c.id === TUTORIAL_CASE_ID)!;

/** Reads the introduction to its last page and starts the guided review. */
async function startTutorial(page: Page): Promise<void> {
  await page.goto('/');
  for (const title of ['First day on the team', 'Some of them broke things', 'Block the line, or approve']) {
    await expect(heading(page, title, 1)).toBeVisible();
    await button(page, 'Next').click();
  }
  await expect(heading(page, 'Try one together', 1)).toBeVisible();
  await button(page, 'Start').click();
  await expect(text(page, 'Step 1 of 6')).toBeVisible();
}

/** A queue nobody has played on: no reviews, no points, no streak, no uptime. */
async function expectUntouched(page: Page): Promise<void> {
  await expect(text(page, '0 of 5 reviewed', true)).toBeVisible();
  await expect(text(page, '0 / 500 pts')).toBeVisible();
  await expect(text(page, '0 days', true)).toBeVisible();
  await expect(text(page, 'No data yet')).toBeVisible();
  const { state } = await readSave(page);
  expect(state.reviews).toEqual([]);
  expect(state.earned).toEqual({});
  expect(state.onCall).toEqual({ run: null, best: null });
}

test('a new player reads the introduction, plays the guided review and lands on an untouched queue', async ({ page }) => {
  await startTutorial(page);
  await expectReviewing(page, tutorial);
  await button(page, 'Next').click();
  await expect(text(page, 'Step 2 of 6')).toBeVisible();
  await button(page, 'Next').click();
  await expect(text(page, 'Step 3 of 6')).toBeVisible();

  await diffLine(page, tutorial, lineFor(tutorial, 'caught')!).click();
  await expect(text(page, 'Step 4 of 6')).toBeVisible();
  await button(page, 'Request changes').click();
  await expect(text(page, 'Step 5 of 6')).toBeVisible();
  await diagnose(page, tutorial, true, { counted: false });

  await expect(text(page, 'Step 6 of 6')).toBeVisible();
  await expect(heading(page, HEADLINE.caught, 1)).toBeVisible();
  await expect(text(page, 'Tutorial, no points').first()).toBeVisible();
  await button(page, 'Open the queue').click();
  await expect(heading(page, 'Queue', 1)).toBeVisible();
  await expectUntouched(page);

  await page.reload();
  await expect(heading(page, 'Queue', 1)).toBeVisible();
});

test('missing the bug in the guided review, with a hint, costs nothing either', async ({ page }) => {
  await startTutorial(page);
  await button(page, 'Ask a teammate').click();
  await expect(text(page, tutorial.hint)).toBeVisible();
  await button(page, 'Approve').click();
  await expect(heading(page, HEADLINE['got-through'], 1)).toBeVisible();
  await expect(text(page, 'Nothing in this tutorial was saved.')).toBeVisible();
  await button(page, 'Open the queue').click();
  await expectUntouched(page);
});

test('the case of the guided review still counts as a first attempt in Practice', async ({ page }) => {
  await startTutorial(page);
  await button(page, 'Ask a teammate').click();
  await button(page, 'Approve').click();
  await button(page, 'Open the queue').click();
  await goTo(page, 'Practice');
  await expect(row(page, tutorial)).toHaveAccessibleName(/Not reviewed yet\.$/);
  await row(page, tutorial).click();
  // A fresh start: the hint asked for in the tutorial is not held against the player.
  await expect(button(page, 'Ask a teammate')).toBeVisible();
  const { points } = await play(page, { item: tutorial, verdict: 'caught', decision: decisionFor(tutorial, 'caught')! });
  expect(points).toBeGreaterThan(0);
  await expect.poll(async () => (await readSave(page)).state.reviews.map((r) => [r.caseId, r.points, r.hintUsed])).toEqual([[tutorial.id, points, false]]);
});

test('skipping the introduction is remembered', async ({ page }) => {
  await page.goto('/');
  await button(page, 'Skip').click();
  await expectUntouched(page);
  await page.reload();
  await expect(heading(page, 'Queue', 1)).toBeVisible();
  await expect(heading(page, 'First day on the team')).toBeHidden();
});

test('the guided review can be skipped at the very first step', async ({ page }) => {
  await startTutorial(page);
  await button(page, 'Skip the tutorial').click();
  await expect(heading(page, 'Queue', 1)).toBeVisible();
  await expectUntouched(page);
});

test('a player who closes the game during the guided review is met by the introduction again', async ({ page }) => {
  await startTutorial(page);
  await page.goto('/');
  await expect(heading(page, 'First day on the team', 1)).toBeVisible();
});

test('the introduction can be read backwards', async ({ page }) => {
  await page.goto('/');
  await expect(button(page, 'Back')).toBeHidden();
  await button(page, 'Next').click();
  await expect(text(page, '2 of 4', true)).toBeVisible();
  await button(page, 'Back').click();
  await expect(heading(page, 'First day on the team', 1)).toBeVisible();
});

test('a player with a save goes straight to the queue', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await expect(page).toHaveURL('/');
  await expect(heading(page, 'First day on the team')).toBeHidden();
});

test('replaying the tutorial from the You page leaves the save as it was', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await goTo(page, 'You');
  const before = await rawSave(page);
  await text(page, 'Replay the tutorial').click();
  await expectReviewing(page, tutorial);
  await button(page, 'Approve').click();
  await expect(heading(page, HEADLINE['got-through'], 1)).toBeVisible();
  await button(page, 'Done').click();
  await expect(heading(page, 'Performance review', 1)).toBeVisible();
  expect(await rawSave(page)).toBe(before);
});

// With reduced motion on, the text of the introduction used to stay at "visibility: hidden" when the page was
// loaded directly or reloaded. Only Skip and Next were left on the screen.
test('the introduction can be read after a reload', async ({ page }) => {
  await page.goto('/');
  await expect(heading(page, 'First day on the team', 1)).toBeVisible();
  await page.reload();
  await expect(heading(page, 'First day on the team', 1)).toBeVisible();
});
