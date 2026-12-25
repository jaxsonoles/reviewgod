import type { Page } from '@playwright/test';
import {
  button,
  caseWith,
  dayWith,
  decide,
  decisionFor,
  expect,
  goTo,
  heading,
  madeReview,
  openQueue,
  packOf,
  plainTitle,
  play,
  savedGame,
  seed,
  test,
} from './helpers';

const { day, plan } = dayWith(['caught'], ([first]) => first.verdict === 'caught' && first.item.diagnosis !== null);
test.use({ day });
const { item, decision } = plan[0];
const reviewTitle = `Review: ${plainTitle(item.title)} - Got Through`;

const TABS = [
  ['Queue', 'Queue'],
  ['Practice', 'Practice'],
  ['Post-mortems', 'Post-mortems'],
  ['You', 'Performance review'],
] as const;

const onNothing = (page: Page): Promise<boolean> => page.evaluate(() => document.activeElement === document.body);

/** One main part, one h1 inside it, headings that skip no level, and landmarks that are not inside each other. */
async function expectSound(page: Page, where: string): Promise<void> {
  await expect(page.getByRole('main'), where).toHaveCount(1);
  await expect(page.getByRole('main').getByRole('heading', { level: 1 }), where).toHaveCount(1);
  const found = await page.evaluate(() => {
    const seen = (el: Element) => el.checkVisibility({ visibilityProperty: true });
    const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(seen).map((h) => Number(h.tagName[1]));
    return {
      ones: levels.filter((l) => l === 1).length,
      jumps: levels.filter((l, i) => l > (levels[i - 1] ?? 0) + 1),
      nested: document.querySelectorAll('main main, main nav, nav main, nav nav').length,
      ids: [...document.querySelectorAll('#content')].filter(seen).length,
    };
  });
  expect(found, where).toEqual({ ones: 1, jumps: [], nested: 0, ids: 1 });
}

test('every address has its title in the page as it is sent, and keeps it', async ({ page, errors }) => {
  errors.allow(/404/);
  await seed(page, savedGame({ reviews: [madeReview(item, 'caught', { day })], shift: packOf(day), packs: [packOf(day)] }));
  for (const [path, title, h1] of [
    ['/', 'Queue'],
    ['/practice', 'Practice'],
    ['/postmortems', 'Post-mortems'],
    ['/you', 'Performance review'],
    ['/about', 'How cases are made'],
    ['/licenses', 'Licences'],
    ['/oncall', 'On call'],
    ['/report', 'Shift report', /^Shift \d+ report$/],
    ['/tutorial', 'Tutorial', /./],
    ['/welcome', 'Welcome', 'First day on the team'],
    [`/review/${plan[1].item.id}`, `Review: ${plainTitle(plan[1].item.title)}`, plainTitle(plan[1].item.title)],
    ['/no-such-page', 'Page not found', 'Nothing at this address'],
  ] as const) {
    const sent = (await (await page.goto(path))!.text()).match(/<title[^>]*>([^<]*)<\/title>/)![1];
    const plain = await page.evaluate((html) => new DOMParser().parseFromString(html, 'text/html').body.textContent, sent);
    expect(plain, path).toBe(`${title} - Got Through`);
    await expect(page.getByRole('heading', { level: 1, name: h1 ?? title, exact: true })).toBeVisible();
    await expect(page, path).toHaveTitle(`${title} - Got Through`);
    await expectSound(page, path);
  }
});

test('the title, the landmarks and the current page follow the navigation', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  const nav = page.getByRole('navigation', { name: 'Main', exact: true });
  for (const [name, title] of [...TABS.slice(1), TABS[0]]) {
    await goTo(page, name);
    await expect(page).toHaveTitle(`${title} - Got Through`);
    await expect(page.getByRole('navigation')).toHaveCount(1);
    await expect(nav.getByRole('link')).toHaveCount(4);
    await expect(nav.locator('[aria-current]')).toHaveCount(1);
    await expect(nav.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[role="tab"], [role="tablist"]')).toHaveCount(0);
    await expectSound(page, name);
  }
});

test('a review keeps one title from start to end, which gives nothing away', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await page.getByRole('link', { name: /^Pull request 1\./ }).click();
  await expect(heading(page, plainTitle(item.title), 1)).toBeVisible();
  await expect(page).toHaveTitle(reviewTitle);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expectSound(page, 'review');

  await decide(page, item, decision);
  await expect(heading(page, item.diagnosis!.question, 1)).toBeVisible();
  await expect(page).toHaveTitle(reviewTitle);
  await expectSound(page, 'question');
  await page.getByRole('radio').first().click();
  await button(page, 'See what happened').click();
  await expect(heading(page, 'Caught it', 1)).toBeVisible();
  await expect(page).toHaveTitle(reviewTitle);
  await expectSound(page, 'outcome');

  // The queue was under the review all along.
  await page.goBack();
  await expect(heading(page, 'Queue', 1)).toBeVisible();
  await expect(page).toHaveTitle('Queue - Got Through');
  await expectSound(page, 'back in the queue');
});

test('a review that does not exist is titled so', async ({ page, errors }) => {
  errors.allow(/404/);
  // The server's page and the game's page differ, see addresses.e2e.ts.
  errors.allow(/React error #418/);
  await seed(page, savedGame());
  await page.goto('/review/no-such-case');
  await expect(heading(page, 'No pull request here', 1)).toBeVisible();
  await expect(page).toHaveTitle('No pull request here - Got Through');
  await expectSound(page, 'no such case');
});

test('the first Tab offers to skip the navigation', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones have no keyboard to play with');
  await seed(page, savedGame());
  await openQueue(page);
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toHaveCount(1);
  await expect(skip).not.toBeInViewport();
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(skip).not.toBeInViewport();
  await expect(page).toHaveURL('/');
  await page.keyboard.press('Tab');
  expect(await page.getByRole('main').evaluate((el) => el !== document.activeElement && el.contains(document.activeElement))).toBe(true);
  // Only there for the jump: a click on plain text must not put the focus on the whole screen.
  await expect(page.getByRole('main')).not.toHaveAttribute('tabindex');

  // It leads to the screen on top, not to one further back in the history.
  await page.getByRole('link', { name: /^Pull request 1\./ }).click();
  await expect(heading(page, plainTitle(item.title), 1)).toBeFocused();
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
});

test('the focus goes to the title of a screen that opens, but not of a page that loads', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  expect(await onNothing(page)).toBe(true);
  for (const [name, title] of [...TABS.slice(1), TABS[0]]) {
    await goTo(page, name);
    await expect(heading(page, title, 1)).toBeFocused();
  }
  await goTo(page, 'You');
  await page.getByRole('link', { name: /^How cases are made/ }).click();
  await expect(heading(page, 'How cases are made', 1)).toBeFocused();
});

test('the focus goes to the title of a screen that comes back', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  // By the button at the top and by the button of the browser, for each kind of screen that can lie over another.
  await goTo(page, 'You');
  for (const back of [() => page.getByRole('button', { name: /^Back to / }).click(), () => page.goBack()]) {
    await page.getByRole('link', { name: /^How cases are made/ }).click();
    await expect(heading(page, 'How cases are made', 1)).toBeFocused();
    await back();
    await expect(heading(page, 'Performance review', 1)).toBeFocused();
  }
  await goTo(page, 'Practice');
  for (const back of [() => page.getByRole('button', { name: /^Back to / }).click(), () => page.goBack()]) {
    await page.getByRole('link', { name: new RegExp(`^${item.repo}: `) }).first().click();
    await expect(button(page, 'Approve')).toBeVisible();
    await back();
    await expect(heading(page, 'Practice', 1)).toBeFocused();
  }
});

test('the focus goes to the title of the first page as well, once the player has left it and come back', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/oncall');
  await expect(heading(page, 'On call', 1)).toBeVisible();
  expect(await onNothing(page)).toBe(true);
  await button(page, 'Take the pager').click();
  await expect(button(page, 'Approve')).toBeVisible();
  await page.goBack();
  await expect(heading(page, 'On call', 1)).toBeFocused();
});

test('the focus goes to the verdict of a review that comes back from under the You page', async ({ page }) => {
  const old = caseWith(['caught'], (c) => c.outcome.type !== 'held' && c.outcome.daysLive > 366);
  await seed(page, savedGame());
  await page.goto(`/review/${old.id}`);
  await play(page, { item: old, verdict: 'caught', decision: decisionFor(old, 'caught')! });
  await page.getByRole('link', { name: /^Commendation earned: / }).click();
  await expect(heading(page, 'Performance review', 1)).toBeFocused();
  await page.goBack();
  await expect(heading(page, 'Caught it', 1)).toBeFocused();
});

test('a dialog gives the focus back to what opened it, not to the title', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  // Opened, and then come back to: both ways in which the title of this screen takes the focus.
  await goTo(page, 'You');
  await page.getByRole('link', { name: /^How cases are made/ }).click();
  await expect(heading(page, 'How cases are made', 1)).toBeFocused();
  await page.goBack();
  await expect(heading(page, 'Performance review', 1)).toBeFocused();
  await button(page, 'Reset').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(button(page, 'Reset')).toBeFocused();
  // Longer than a title keeps trying to take the focus.
  await page.waitForTimeout(1200);
  await expect(button(page, 'Reset')).toBeFocused();
});

test('a page that is loaded again leaves the first Tab to the skip link', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones have no keyboard to play with');
  await seed(page, savedGame());
  await openQueue(page);
  await goTo(page, 'Practice');
  await expect(heading(page, 'Practice', 1)).toBeFocused();
  await page.reload();
  await expect(button(page, 'Next unreviewed case')).toBeVisible();
  // Longer than a title keeps trying to take the focus.
  await page.waitForTimeout(1200);
  expect(await onNothing(page)).toBe(true);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
});

test('a new player who skips the introduction lands on the title of the queue', async ({ page }) => {
  // The queue is at the address the page was loaded at, but the player was somewhere else in between.
  await page.goto('/');
  await expect(page).toHaveTitle('Welcome - Got Through');
  await button(page, 'Skip').click();
  await expect(heading(page, 'Queue', 1)).toBeFocused();
  await expect(page).toHaveTitle('Queue - Got Through');
});

test('a window that gets narrow or wide has one navigation and keeps the screen as it was', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones have no window to resize');
  await seed(page, savedGame());
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Difficulty: / }).click();
  await page.getByRole('menuitemradio', { name: 'Easy', exact: true }).click();
  await expect(button(page, 'Difficulty: Easy')).toBeVisible();
  for (const width of [700, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    // The sidebar has the name of the game, the bar at the bottom does not.
    await expect(page.getByText('Got Through', { exact: true })).toBeVisible({ visible: width > 900 });
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(1);
    await expect(button(page, 'Difficulty: Easy')).toBeVisible();
    await expect(heading(page, 'Practice', 1)).not.toBeFocused();
    await expectSound(page, `${width} wide`);
  }
});
