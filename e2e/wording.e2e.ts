import type { Page } from '@playwright/test';
import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import {
  button,
  caseWith,
  decide,
  decisionFor,
  expect,
  expectReviewing,
  heading,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

// What the game tells a player to do must hold without seeing colours (WCAG 1.4.1) and without a touch screen (1.3.3).

const item = caseWith(['caught'], (c) => c.diagnosis !== null);
const { question, options, correct } = item.diagnosis!;

async function openQuestion(page: Page): Promise<void> {
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await decide(page, item, decisionFor(item, 'caught')!);
  await expect(heading(page, question)).toBeVisible();
}

test('a wrong answer is told in words which one was right', async ({ page }) => {
  await openQuestion(page);
  await page.getByRole('radio', { name: options[(correct + 1) % options.length] }).click();
  await expect(text(page, `Not quite. The right answer is “${options[correct]}”.`, true)).toBeVisible();
});

test('nothing in the page tells the right option from the others before the answer', async ({ page }) => {
  await openQuestion(page);
  const radios = page.getByRole('radio');
  await expect(radios).toHaveCount(options.length);
  // The options are the same but for their letter and their words.
  const drawn = await radios.evaluateAll((all) =>
    all.map((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      for (const text of copy.querySelectorAll('div')) if (!text.childElementCount) text.textContent = '';
      return copy.outerHTML;
    })
  );
  expect(new Set(drawn).size).toBe(1);
  await expect(page.getByText(/right answer/i)).toHaveCount(0);
  for (const option of options) await expect(page.getByText(option, { exact: true })).toHaveCount(1);
});

test('the introduction explains the signs of the diff, and asks no one to tap', async ({ page }) => {
  await page.goto('/welcome');
  for (let i = 0; i < 2; i++) await button(page, 'Next').click();
  await expect(heading(page, 'Block the line, or approve', 1)).toBeVisible();
  await expect(text(page, 'green lines with a plus (+) were added, red lines with a minus (-) were removed')).toBeVisible();
  await expect(text(page, 'Spot a bug? Pick that line')).toBeVisible();
  await expect(text(page, 'Picked line:')).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(/\btap/i);
});

test('the guided review explains the signs, and asks no one to tap', async ({ page }) => {
  await page.goto('/tutorial');
  await expectReviewing(page, CASES.find((c) => c.id === TUTORIAL_CASE_ID)!);
  const said = [await page.locator('body').innerText()];
  await button(page, 'Next').click();
  await expect(text(page, 'Green lines with a plus (+) were added. Red lines with a minus (-) were removed')).toBeVisible();
  said.push(await page.locator('body').innerText());
  await button(page, 'Next').click();
  await expect(text(page, 'Pick the line you think is wrong.')).toBeVisible();
  said.push(await page.locator('body').innerText());
  await page.getByRole('button', { name: /^Line \d+, added/ }).first().click();
  await expect(text(page, 'or pick another line')).toBeVisible();
  said.push(await page.locator('body').innerText());
  expect(said.join('\n')).not.toMatch(/\btap/i);
});

test('the review tells how to block a line in words for any input', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
  await expect(text(page, 'Found a bug? Pick its line. If not, approve.')).toBeVisible();
});
