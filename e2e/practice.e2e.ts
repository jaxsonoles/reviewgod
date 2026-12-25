import type { Page } from '@playwright/test';
import { CASES, CATEGORY_LABELS } from '../lib/game/cases';
import {
  button,
  dayWith,
  decide,
  decisionFor,
  diagnose,
  expect,
  goTo,
  heading,
  LABEL,
  madeReview,
  openQueue,
  readSave,
  row,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

const { day, pack } = dayWith(['caught', 'got-through', 'false-alarm']);
const library = CASES.filter((c) => !pack.includes(c));
const bug = library.find((c) => c.diagnosis && decisionFor(c, 'caught'))!;
const clean = library.find((c) => c.kind === 'clean' && c.difficulty === 1)!;
const repos = [...new Set(CASES.map((c) => c.repo))].sort();

/** A player who let one bug through and approved one clean change, both in Practice. */
const played = () =>
  savedGame({
    reviews: [madeReview(bug, 'got-through', { day, mode: 'practice' }), madeReview(clean, 'clean-approve', { day, mode: 'practice' })],
  });

/** Every case row of the open list. */
const rows = (page: Page) => page.getByRole('link', { name: /(Not reviewed yet|Reviewed: [\w ]+)\.$/ });

/** Opens a filter and picks an option by hand. */
async function filter(page: Page, name: string, option: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(`^${name}: `) }).click();
  await page.getByRole('menuitemradio', { name: option, exact: true }).click();
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(button(page, `${name}: ${option}`)).toBeVisible();
}

test('the filters narrow the library, work together, and clear', async ({ page }) => {
  await seed(page, played());
  await page.goto('/practice');
  await expect(rows(page)).toHaveCount(CASES.length);

  await filter(page, 'Status', 'Reviewed');
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, bug)).toHaveAccessibleName(new RegExp(`Reviewed: ${LABEL['got-through']}\\.$`));
  await expect(row(page, clean)).toHaveAccessibleName(new RegExp(`Reviewed: ${LABEL['clean-approve']}\\.$`));

  await filter(page, 'Status', 'Not reviewed');
  await expect(rows(page)).toHaveCount(CASES.length - 2);
  await expect(row(page, bug)).toBeHidden();

  await filter(page, 'Difficulty', 'Hard');
  const hard = CASES.filter((c) => c.difficulty === 3 && c !== bug && c !== clean).length;
  await expect(rows(page)).toHaveCount(hard);
  await expect(text(page, `${hard} of ${CASES.length} cases`, true)).toBeVisible();

  await button(page, 'Clear').click();
  await expect(rows(page)).toHaveCount(CASES.length);
  await expect(button(page, 'Status: All')).toBeVisible();
});

test('filters that leave nothing say which ones are on', async ({ page }) => {
  await seed(page, played());
  await page.goto('/practice');
  await filter(page, 'Status', 'Reviewed');
  await filter(page, 'Repository', repos.find((r) => r !== bug.repo && r !== clean.repo)!);
  await expect(text(page, 'No cases match')).toBeVisible();
  await expect(text(page, /Active filters: Status: Reviewed, Repository: /)).toBeVisible();
  await button(page, 'Clear filters').click();
  await expect(rows(page)).toHaveCount(CASES.length);
});

test('categories are offered only for bugs the player has reviewed, so the menu spoils nothing', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Category: / }).click();
  await expect(page.getByRole('menuitemradio')).toHaveText(['All categories']);

  await seed(page, played());
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Category: / }).click();
  await expect(page.getByRole('menuitemradio')).toHaveText(['All categories', CATEGORY_LABELS[bug.category!]]);
  await page.getByRole('menuitemradio', { name: CATEGORY_LABELS[bug.category!], exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, bug)).toBeVisible();
});

test('every repository in the filter can be reached, down to the last one', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/practice');
  const trigger = page.getByRole('button', { name: /^Repository: / });
  await trigger.click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitemradio')).toHaveText(['All repositories', ...repos]);
  // The menu stays on the screen, and each option scrolls into it.
  const screen = page.viewportSize()!;
  const box = (await menu.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(screen.height);
  const list = (await menu.getByRole('menuitemradio').first().locator('xpath=ancestor::*[contains(@style, "max-height")]').boundingBox())!;
  for (const repo of repos) {
    const option = menu.getByRole('menuitemradio', { name: repo, exact: true });
    await option.scrollIntoViewIfNeeded();
    const at = (await option.boundingBox())!;
    expect(at.y, `${repo} can be scrolled into the menu`).toBeGreaterThanOrEqual(list.y - 1);
    expect(at.y + at.height, `${repo} can be scrolled into the menu`).toBeLessThanOrEqual(list.y + list.height + 1);
  }

  const last = repos.at(-1)!;
  await menu.getByRole('menuitemradio', { name: last, exact: true }).click();
  await expect(rows(page)).toHaveCount(CASES.filter((c) => c.repo === last).length);
});

test('"Next unreviewed" never opens a page of today’s shift, starts easy, and moves on', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await goTo(page, 'Practice');
  await button(page, 'Next unreviewed case').click();
  const seen: string[] = [];
  for (let i = 0; i < 3; i++) {
    await button(page, 'Approve').click();
    await expect(heading(page, 'Timeline')).toBeVisible();
    await expect.poll(async () => (await readSave(page)).state.reviews.length).toBe(i + 1);
    const last = (await readSave(page)).state.reviews[i];
    expect(last.mode).toBe('practice');
    const item = CASES.find((c) => c.id === last.caseId)!;
    expect(pack).not.toContain(item);
    expect(item.difficulty).toBe(1);
    seen.push(last.caseId);
    await button(page, 'Next unreviewed').click();
  }
  expect(new Set(seen).size).toBe(3);
});

test('a page of today’s shift opened from Practice counts for the shift', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await goTo(page, 'Practice');
  await expect(row(page, pack[0])).toContainText('In today’s shift');
  await row(page, pack[0]).click();
  await expect(text(page, 'Pull request 1 of 5')).toBeVisible();
  await button(page, 'Approve').click();
  await expect.poll(async () => (await readSave(page)).state.reviews.map((r) => r.mode)).toEqual(['shift']);
});

test('a retry can go better, but earns nothing and does not rewrite the first attempt', async ({ page }) => {
  await seed(page, played());
  await page.goto('/practice');
  await row(page, bug).click();
  await expect(heading(page, 'It got through', 1)).toBeVisible();
  await button(page, 'Retry').click();
  await expect(text(page, 'Retry, no points')).toBeVisible();
  await decide(page, bug, decisionFor(bug, 'caught')!);
  await diagnose(page, bug, true);
  await expect(heading(page, 'Caught it', 1)).toBeVisible();
  await expect(text(page, 'Practice retry, no points').first()).toBeVisible();

  await button(page, 'Practice').click();
  await expect(row(page, bug)).toHaveAccessibleName(/Reviewed: Got through\.$/);
  await goTo(page, 'You');
  await expect(text(page, '100 / 500 pts')).toBeVisible();
});
