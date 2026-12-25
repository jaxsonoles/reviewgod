import type { Locator, Page } from '@playwright/test';
import {
  button,
  caseWith,
  dayWith,
  decisionFor,
  diffLine,
  expect,
  expectReviewing,
  expectSaved,
  expectVerdict,
  heading,
  lineName,
  openQueue,
  play,
  savedGame,
  seed,
  test,
  text,
} from './helpers';
import licenses from '../content/licenses.json';
import { points } from '../lib/game/scoring';

test.skip(({ isMobile }) => isMobile, 'Phones have no keyboard to play with');

const { day, plan } = dayWith(['caught'], ([first]) => first.verdict === 'caught' && first.item.diagnosis !== null);
test.use({ day });

/** The name of what has the focus, or null when nothing has. */
const focused = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return !el || el === document.body ? null : (el.getAttribute('aria-label') ?? el.innerText).replace(/\s+/g, ' ').trim();
  });

const hasFocus = (target: Locator): Promise<boolean> => target.evaluate((el) => el === document.activeElement);

/** Presses Tab until `target` has the focus. A trap, or a control that Tab never reaches, fails here. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < 80; i++) {
    if (await hasFocus(target)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}. The focus is on ${await focused(page)}`);
}

/** Everything Tab stops at, once around the page, from the first control. */
async function tabStops(page: Page): Promise<string[]> {
  const stops: string[] = [];
  const first = await page.evaluateHandle(() => document.activeElement);
  for (let i = 0; i < 80; i++) {
    const name = await focused(page);
    if (name !== null) stops.push(name);
    await page.keyboard.press('Tab');
    if (await first.evaluate((el) => el === document.activeElement)) return stops;
  }
  throw new Error('Tab never came around');
}

test('one page of the shift can be reviewed from the queue to the next page without a mouse', async ({ page }) => {
  const { item, decision } = plan[0];
  if (decision.type !== 'request-changes') throw new Error('Expected a line to block');
  await seed(page, savedGame());
  await openQueue(page);
  await tabTo(page, button(page, 'Start review'));
  await page.keyboard.press('Enter');
  await expectReviewing(page, item);

  // j moves down one line at a time, so the number of presses is the place of the line on the screen.
  const names = await page.getByRole('button', { name: /^Line \d+, / }).evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
  const target = lineName(item, decision.at);
  // One too far and one back, to use k as well.
  for (let i = 0; i <= names.indexOf(target) + 1; i++) await page.keyboard.press('j');
  await page.keyboard.press('k');
  await page.keyboard.press('c');
  await expect(text(page, new RegExp(`^Blocking on (removed )?line ${decision.at.line}$`))).toBeVisible();

  // The keys of the diff are plain letters inside the comment.
  const comment = page.getByLabel('Comment for the author, optional');
  await tabTo(page, comment);
  await page.keyboard.type('jacks check k');
  await expect(comment).toHaveValue('jacks check k');
  await expect(diffLine(page, item, decision.at)).toBeVisible();

  await tabTo(page, button(page, 'Request changes'));
  await page.keyboard.press('Enter');
  const { question, options, correct } = item.diagnosis!;
  await expect(heading(page, question)).toBeVisible();
  await tabTo(page, page.getByRole('radio', { name: options[correct] }));
  await page.keyboard.press('Enter');
  await tabTo(page, button(page, 'See what happened'));
  await page.keyboard.press('Enter');
  await expectVerdict(page, 'caught', points(item, 'caught', { hintUsed: false, diagnosisCorrect: true }));
  await expectSaved(page, [plan[0]]);
  await tabTo(page, button(page, 'Next pull request'));
  await page.keyboard.press('Enter');
  await expectReviewing(page, plan[1].item);
});

test('Tab goes around the review screen, and meets Request changes before Approve', async ({ page }) => {
  const item = caseWith(['caught']);
  const decision = decisionFor(item, 'caught')!;
  if (decision.type !== 'request-changes') throw new Error('Expected a line to block');
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
  await diffLine(page, item, decision.at).click();
  await page.getByRole('button', { name: /^Back to / }).focus();
  const stops = await tabStops(page);
  expect(stops.slice(0, 4)).toEqual(['Back to Practice', 'Ask a teammate', 'Request changes', 'Approve']);
  expect(stops).toContain('Wrap long lines');
  expect(stops).toContain('Comment for the author, optional');
  // The lines themselves are reached with j and k, or Tab would stop at every one of them.
  expect(stops.filter((s) => /^Line \d+/.test(s))).toEqual([]);
});

test('Escape drops the picked line, and Enter on a button presses that button, not the line', async ({ page }) => {
  const item = caseWith(['caught']);
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
  await page.keyboard.press('j');
  await page.keyboard.press('c');
  await expect(text(page, /^Blocking on /)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(text(page, 'Found a bug? Pick its line. If not, approve.')).toBeVisible();
  await expect(button(page, 'Request changes')).toBeDisabled();

  await page.keyboard.press('j');
  await tabTo(page, button(page, 'Ask a teammate'));
  await page.keyboard.press('Enter');
  await expect(text(page, item.hint)).toBeVisible();
  await expect(text(page, /^Blocking on /)).toBeHidden();
});

test('a question that cannot be undone keeps the focus until it is answered, and gives it back', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/you');
  const reset = button(page, 'Reset');
  await tabTo(page, reset);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 5; i++) {
    await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(reset).toBeFocused();
});

test('a filter can be opened, chosen and closed from the keyboard', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/practice');
  await tabTo(page, page.getByRole('button', { name: /^Difficulty: / }));
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const easy = menu.getByRole('menuitemradio', { name: 'Easy', exact: true });
  for (let i = 0; i < 5 && !(await hasFocus(easy)); i++) await page.keyboard.press('ArrowDown');
  await expect(easy).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  const chosen = button(page, 'Difficulty: Easy');
  await expect(chosen).toBeFocused();
});

test('Enter opens a pull request from the list', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await tabTo(page, page.getByRole('link', { name: /^Pull request 2\./ }));
  await page.keyboard.press('Enter');
  await expectReviewing(page, plan[1].item);
});

test('Enter opens a screen from the sidebar', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await tabTo(page, page.getByRole('navigation').getByRole('link', { name: 'Practice', exact: true }));
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Practice', 1)).toBeVisible();
});

test('Enter opens a screen from the You page', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/you');
  await tabTo(page, page.getByRole('link', { name: /^How cases are made/ }));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/about');
});

test('Enter opens the You page from a medal', async ({ page }) => {
  const item = caseWith(['caught'], (c) => c.outcome.type !== 'held' && c.outcome.daysLive > 366);
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await play(page, { item, verdict: 'caught', decision: decisionFor(item, 'caught')! });
  const medal = page.getByRole('link', { name: /^Commendation earned: / });
  await expect(medal).toBeVisible();
  // The notice leaves after a few seconds, too soon to look for it with Tab.
  await medal.focus();
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Performance review', 1)).toBeVisible();
});

test('the focus moves to the verdict when a review is sent', async ({ page }) => {
  const item = caseWith(['got-through']);
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
  await tabTo(page, button(page, 'Approve'));
  await page.keyboard.press('Enter');
  await expect(heading(page, 'It got through', 1)).toBeVisible();
  await expect.poll(() => focused(page)).toBe('It got through');
});

/** Whether the first or the last letter of the licence is inside the box that scrolls it. */
const inView = (box: Locator, end: 'first' | 'last'): Promise<boolean> =>
  box.evaluate((el, end) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) if (walker.currentNode.textContent?.trim()) texts.push(walker.currentNode as Text);
    const node = end === 'first' ? texts[0] : texts[texts.length - 1];
    const at = end === 'first' ? node.data.search(/\S/) : node.data.trimEnd().length - 1;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    const letter = range.getBoundingClientRect();
    const view = el.getBoundingClientRect();
    return letter.height > 0 && letter.top >= view.top && letter.bottom <= view.bottom;
  }, end);

test('the longest licence can be read to its last line, and closed, without a mouse', async ({ page }) => {
  const [repo] = Object.entries(licenses).sort(([, a], [, b]) => b.text.length - a.text.length)[0];
  await seed(page, savedGame());
  await page.goto('/licenses');
  const view = button(page, `View the ${repo} licence`);
  const licence = page.getByRole('dialog').getByRole('region', { name: 'Licence text' });
  const original = button(page, 'Open the original');
  const close = button(page, 'Close');
  await tabTo(page, view);
  await page.keyboard.press('Enter');
  // The text is what the dialog is for, and the first thing in it, so reading starts right away.
  await expect(licence).toBeFocused();

  const top = () => licence.evaluate((el) => el.scrollTop);
  expect(await inView(licence, 'first')).toBe(true);
  expect(await inView(licence, 'last')).toBe(false);
  await page.keyboard.press('ArrowDown');
  await expect.poll(top).toBeGreaterThan(0);
  await page.keyboard.press('Home');
  await expect.poll(top).toBe(0);
  await page.keyboard.press('PageDown');
  await expect.poll(top).toBeGreaterThan(100);
  await page.keyboard.press('End');
  await expect.poll(() => inView(licence, 'last')).toBe(true);
  await page.keyboard.press('Home');
  await expect.poll(() => inView(licence, 'first')).toBe(true);

  // Tab goes around the dialog and comes back to the text, and Shift+Tab goes the other way.
  for (const stop of [original, close, licence]) {
    await page.keyboard.press('Tab');
    await expect(stop).toBeFocused();
  }
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(view).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(licence).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(view).toBeFocused();
});
