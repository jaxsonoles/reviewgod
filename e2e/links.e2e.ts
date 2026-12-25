import type { Locator, Page } from '@playwright/test';
import { button, dayWith, decisionFor, expect, expectReviewing, madeReview, openQueue, packOf, savedGame, seed, test } from './helpers';

const { day, plan } = dayWith(['got-through'], ([first]) => first.verdict === 'got-through' && first.item.pr !== null);
test.use({ day });

/** Opens a new tab with `act`, and answers with its address. Nothing is asked from the internet. */
async function newTab(page: Page, act: () => Promise<void>): Promise<string> {
  await page.context().route('https://github.com/**', (route) => route.fulfill({ contentType: 'text/html', body: 'GitHub' }));
  const [tab] = await Promise.all([page.context().waitForEvent('page'), act()]);
  await tab.waitForLoadState();
  const url = tab.url();
  await tab.close();
  return url;
}

const addresses = (links: Locator) => links.evaluateAll((all) => all.map((el) => `${el.tagName} ${el.getAttribute('href')}`));

test('every pull request in the queue is a real link to its review', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  const rows = page.getByRole('link', { name: /^Pull request \d\./ });
  expect(await addresses(rows)).toEqual(plan.map(({ item }, i) => `A /review/${item.id}?mode=shift&pos=${i + 1}`));

  // A middle click opens a tab of its own, and leaves the queue where it was.
  const url = await newTab(page, () => rows.nth(1).click({ button: 'middle' }));
  expect(new URL(url).pathname).toBe(`/review/${plan[1].item.id}`);
  await expect(page).toHaveURL('/');

  // A plain click stays in the game, without loading the page again.
  await page.evaluate(() => Object.assign(window, { stayed: true }));
  await rows.nth(1).click();
  await expectReviewing(page, plan[1].item);
  expect(await page.evaluate(() => 'stayed' in window)).toBe(true);
});

test('the sources of a case are real links that open in a new tab', async ({ page }) => {
  const { item } = plan[0];
  await seed(page, savedGame({ reviews: [madeReview(item, 'got-through', { day })], shift: packOf(day), packs: [packOf(day)] }));
  await page.goto(`/review/${item.id}?mode=shift&pos=1`);
  const sources = page.getByRole('link', { name: /, opens in your browser$/ });
  await expect(sources.first()).toBeVisible();
  const fix = item.outcome.type === 'held' ? [] : [item.outcome.fix.url];
  // Not every source is on GitHub, and an address that is in the case twice is shown once.
  const wanted = [...new Set([item.pr!.url, item.original.url, ...fix, ...item.links.map((l) => l.url)])];
  expect(await addresses(sources)).toEqual(wanted.map((url) => `A ${url}`));
  for (const el of await sources.all()) {
    await expect(el).toHaveAttribute('href', /^https:\/\/[^/]+\//);
    await expect(el).toHaveAttribute('target', '_blank');
    await expect(el).toHaveAttribute('rel', 'noopener noreferrer');
  }

  const first = sources.first();
  expect(await newTab(page, () => first.click())).toBe(item.pr!.url);
  expect(await newTab(page, () => first.click({ button: 'middle' }))).toBe(item.pr!.url);
  expect(await newTab(page, () => first.press('Enter'))).toBe(item.pr!.url);
  // The game itself stayed where it was.
  await expect(page).toHaveURL(new RegExp(`/review/${item.id}`));
});

test('the links of the You page have addresses', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/you');
  await expect(button(page, 'Reset')).toBeVisible();
  const link = (name: RegExp) => page.getByRole('link', { name });
  await expect(link(/^Replay the tutorial/)).toHaveAttribute('href', '/tutorial');
  await expect(link(/^How cases are made/)).toHaveAttribute('href', '/about');
  await expect(link(/^Licences/)).toHaveAttribute('href', '/licenses');
  const report = link(/^Report a problem/);
  await expect(report).toHaveAttribute('target', '_blank');
  expect(await newTab(page, () => report.press('Enter'))).toMatch(/^https:\/\/github\.com\/.+\/issues\/new\?/);
});

test('the sidebar is made of real links', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones have tabs instead');
  await seed(page, savedGame());
  await openQueue(page);
  expect(await addresses(page.getByRole('navigation').getByRole('link'))).toEqual(['A /', 'A /practice', 'A /postmortems', 'A /you']);
});

// A review by its link in a new tab must be the same review as in the first tab.
test('a pull request opened in a new tab still counts for the shift', async ({ page }) => {
  const { item } = plan[0];
  expect(decisionFor(item, 'got-through')).toEqual({ type: 'approve' });
  await seed(page, savedGame());
  await openQueue(page);
  const href = await page.getByRole('link', { name: /^Pull request 1\./ }).getAttribute('href');
  await page.goto(href!);
  await expectReviewing(page, item);
  await expect(page.getByText(`Pull request 1 of ${plan.length}`)).toBeVisible();
});
