import type { Page } from '@playwright/test';
import {
  button,
  caseWith,
  dayWith,
  diffLine,
  expect,
  expectReviewing,
  goTo,
  lineFor,
  madeReview,
  openQueue,
  packOf,
  row,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

// react-native-web drops accessibilityState and accessibilityHint. These tests read what the browser tells a screen
// reader instead, so they fail if a state or a hint does not get that far.

const item = caseWith(['caught', 'wrong-line']);
const target = lineFor(item, 'wrong-line')!;
const other = lineFor(item, 'caught')!;

const BLOCKS = 'Leaves a blocking comment on this line';
const UNBLOCKS = 'Removes your comment from this line';
const PICK_FIRST = 'Pick a line in the diff first';

const lines = (page: Page, pressed?: boolean) => page.getByRole('button', { name: /^Line \d+, /, pressed });

async function openReview(page: Page): Promise<void> {
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
}

test('a line says whether you are blocking it, and what pressing it does', async ({ page }) => {
  await openReview(page);
  const all = await lines(page).count();
  await expect(lines(page, true)).toHaveCount(0);
  await expect(lines(page, false)).toHaveCount(all);
  await expect(diffLine(page, item, target)).toHaveAccessibleDescription(BLOCKS);

  await diffLine(page, item, target).click();
  await expect(lines(page, true)).toHaveCount(1);
  await expect(diffLine(page, item, target).and(lines(page, true))).toHaveAccessibleDescription(UNBLOCKS);
  await expect(diffLine(page, item, other).and(lines(page, false))).toHaveAccessibleDescription(BLOCKS);

  await diffLine(page, item, target).click();
  await expect(lines(page, true)).toHaveCount(0);
  await expect(diffLine(page, item, target)).toHaveAccessibleDescription(BLOCKS);
});

test('all lines share two descriptions, which are never shown or read as text of the page', async ({ page }) => {
  await openReview(page);
  await diffLine(page, item, target).click();
  const used = await lines(page).evaluateAll((all) => [...new Set(all.map((el) => el.getAttribute('aria-describedby')))]);
  expect(used).toHaveLength(2);
  await expect(text(page, BLOCKS)).toHaveCount(0);
  await expect(text(page, UNBLOCKS)).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toContain('comment on this line');
});

test('every description belongs to one text, also with earlier screens still in the page', async ({ page }) => {
  const second = caseWith(['caught'], (c) => c.id !== item.id);
  await seed(page, savedGame());
  await openQueue(page);
  await goTo(page, 'Practice');
  for (const c of [item, second]) {
    await row(page, c).click();
    await expectReviewing(page, c);
    const broken = await page.evaluate(() =>
      [...document.querySelectorAll('[aria-describedby]')]
        .flatMap((el) => el.getAttribute('aria-describedby')!.split(' '))
        .filter((id) => document.querySelectorAll(`[id="${id}"]`).length !== 1)
    );
    expect(broken).toEqual([]);
    await expect(lines(page).filter({ visible: true }).first()).toHaveAccessibleDescription(BLOCKS);
    await page.goBack();
  }
});

test('the header of a file says whether the file is open', async ({ page }) => {
  await openReview(page);
  const header = (expanded: boolean) =>
    page.getByRole('button', { name: `${item.files[0].path}, `, expanded });
  await expect(header(true)).toBeVisible();
  await header(true).click();
  await expect(header(false)).toBeVisible();
  await expect(header(true)).toHaveCount(0);
  await header(false).click();
  await expect(header(true)).toBeVisible();
});

test('Request changes says why it is off, until a line is picked', async ({ page }) => {
  await openReview(page);
  const request = button(page, 'Request changes');
  await expect(request).toBeDisabled();
  await expect(request).toHaveAccessibleDescription(PICK_FIRST);

  // Tab skips a button that is off. A screen reader still comes to it while reading the page, if the browser keeps it
  // in the tree it hands over.
  const browser = await page.context().newCDPSession(page);
  const { nodes } = await browser.send('Accessibility.getFullAXTree');
  const found = nodes.filter((n) => n.name?.value === 'Request changes' && n.role?.value === 'button');
  expect(found.map((n) => [n.ignored, n.description?.value])).toEqual([[false, PICK_FIRST]]);

  await diffLine(page, item, target).click();
  await expect(request).toBeEnabled();
  await expect(request).toHaveAccessibleDescription('');
});

test.describe('the report of a finished shift', () => {
  const { day, plan } = dayWith(['caught']);
  test.use({ day });

  test('Share says that its text gives no answers away', async ({ page }) => {
    const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
    await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
    await page.goto('/report');
    await expect(button(page, 'Share')).toHaveAccessibleDescription('Copies a summary without spoilers');
  });
});
