import type { Page } from '@playwright/test';
import { CASES } from '../lib/game/cases';
import {
  button,
  caseWith,
  dayWith,
  decide,
  decisionFor,
  expect,
  expectReviewing,
  goTo,
  heading,
  HOME_ZONE,
  madeReview,
  openQueue,
  openTab,
  plainTitle,
  play,
  readSave,
  row,
  savedGame,
  seed,
  test,
  text,
  zonedTime,
} from './helpers';

test.skip(({ isMobile }) => isMobile, 'Nothing here depends on the size of the screen');

const { day, pack } = dayWith(['caught', 'got-through', 'false-alarm']);
test.use({ day });
const [first] = pack;
const library = caseWith([], (c) => !pack.includes(c));
const bug = caseWith(['caught'], (c) => c.diagnosis !== null && !pack.includes(c));

/** The time of day stands still at this moment. So a slow machine adds nothing to the time of a review. */
const stopAt = (page: Page, time: string) => page.clock.setFixedTime(zonedTime(day, time, HOME_ZONE));

/** What the tab keeps outside the save: open reviews, and the run an on-call page was opened in. */
const notes = (page: Page): Promise<string[]> =>
  page.evaluate(() => Object.keys(sessionStorage).filter((k) => /^got-through-(attempt|oncall):/.test(k)));

/** Waits until the clock of the review runs: it starts with the page, and the focus goes to the title after that. */
async function expectStarted(page: Page, item: (typeof CASES)[number]): Promise<void> {
  await expectReviewing(page, item);
  await expect(heading(page, plainTitle(item.title), 1)).toBeFocused();
}

/** Asks for the hint of the open review and reads for ten minutes. */
async function readWithHint(page: Page, item: (typeof CASES)[number]): Promise<void> {
  await expectStarted(page, item);
  await button(page, 'Ask a teammate').click();
  await expect(text(page, item.hint)).toBeVisible();
  await stopAt(page, '10:10:00');
}

/** Resets from the You screen. Its button is there before the page has loaded, but the record is not. */
async function resetEverything(page: Page): Promise<void> {
  await expect(text(page, /^\d+ of \d+$/).first()).toBeVisible();
  await button(page, 'Reset').click();
  await button(page, 'Reset everything').click();
  await expect(heading(page, 'First day on the team', 1)).toBeVisible();
  await expect.poll(async () => (await readSave(page)).state.replacedAt).toBeGreaterThan(0);
}

/** The open review has no hint used, and its clock started at this moment, 10:10 if there is none. */
async function expectFresh(page: Page, item: (typeof CASES)[number], since = '10:10'): Promise<void> {
  await expectStarted(page, item);
  await expect(button(page, 'Ask a teammate')).toBeVisible();
  await stopAt(page, `${since}:30`);
  await button(page, 'Approve').click();
  await expect.poll(async () => (await readSave(page)).state.reviews.map((r) => [r.caseId, r.hintUsed, r.seconds])).toEqual([[item.id, false, 30]]);
}

test('after a reset a pull request opens without its old hint and time', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await stopAt(page, '10:00:00');
  await button(page, 'Take the pager').click();
  await expect(text(page, 'Page 1', true)).toBeVisible();
  await expect(button(page, 'Approve')).toBeVisible();
  await page.goBack();
  await row(page, first).click();
  await readWithHint(page, first);
  await page.goBack();
  await goTo(page, 'You');
  // Two open reviews, and the run of one of them.
  await expect.poll(() => notes(page)).toHaveLength(3);

  await resetEverything(page);
  expect(await notes(page)).toEqual([]);
  // Nor do they come back with a reload.
  await page.reload();
  await button(page, 'Skip').click();
  await expect(text(page, '0 of 5 reviewed', true)).toBeVisible();
  expect(await notes(page)).toEqual([]);
  await row(page, first).click();
  await expectFresh(page, first);
});

// The notice of a commendation opens the You screen on top of the review, which stays in the page.
test.describe('a review that is left under the You screen', () => {
  const medal = caseWith(['caught'], (c) => c.outcome.type !== 'held' && c.outcome.daysLive > 366 && !pack.includes(c));
  const startedAt = zonedTime(day, '09:00:00', HOME_ZONE).getTime();
  const run = { id: 'run-1', startedAt, order: [medal.id, library.id] };

  /** Finishes a review, goes to You from the notice, resets there, and waits for twenty minutes. */
  async function resetOnTop(page: Page, kind: 'library' | 'on-call'): Promise<void> {
    await seed(page, savedGame({ onCall: { run: kind === 'on-call' ? run : null, best: null } }));
    await page.goto(`/review/${medal.id}${kind === 'on-call' ? '?mode=oncall' : ''}`);
    await expect(text(page, kind === 'on-call' ? 'Page 1' : 'From the library', true)).toBeVisible();
    await stopAt(page, '10:00:00');
    await play(page, { item: medal, verdict: 'caught', decision: decisionFor(medal, 'caught')! });
    await page.getByRole('link', { name: /^Commendation earned: / }).click();
    await resetEverything(page);
    await stopAt(page, '10:20:00');
  }

  for (const kind of ['library', 'on-call'] as const) {
    test(`does not start over out of sight, ${kind}`, async ({ page }) => {
      await resetOnTop(page, kind);
      await page.reload();
      await expect(heading(page, 'First day on the team', 1)).toBeVisible();
      expect(await notes(page)).toEqual([]);
    });

    test(`starts over when the player comes back to it, ${kind}`, async ({ page }) => {
      await resetOnTop(page, kind);
      await page.goBack();
      await expectFresh(page, medal, '10:20');
    });
  }
});

test.describe('a reset in another tab', () => {
  test('starts an open review over, and its old hint and time do not come back', async ({ page, context }) => {
    await seed(page, savedGame());
    const other = await openTab(context);
    await other.goto(`/review/${library.id}`);
    await stopAt(other, '10:00:00');
    await other.reload();
    await readWithHint(other, library);
    await other.reload();
    await expect(text(other, library.hint)).toBeVisible();

    await page.goto('/you');
    await resetEverything(page);
    await expect(button(other, 'Ask a teammate')).toBeVisible();
    expect(await notes(other)).toEqual([]);
    await expectFresh(other, library);
  });

  test('does not save the answer that waits at its question', async ({ page, context }) => {
    await seed(page, savedGame());
    const other = await openTab(context);
    await other.goto(`/review/${bug.id}`);
    await decide(other, bug, decisionFor(bug, 'caught')!);
    await expect(heading(other, bug.diagnosis!.question)).toBeVisible();

    await page.goto('/you');
    await resetEverything(page);
    await expectReviewing(other, bug);
    await other.goto('/practice');
    await expect(heading(other, 'First day on the team', 1)).toBeVisible();
    expect((await readSave(page)).state.reviews).toEqual([]);
  });

  test('is noticed by a tab that was on another page and comes back', async ({ page, context }) => {
    await seed(page, savedGame());
    const other = await openTab(context);
    await other.goto(`/review/${library.id}`);
    await stopAt(other, '10:00:00');
    await other.reload();
    await readWithHint(other, library);
    // A file of the site, without the game in it.
    await other.goto('/manifest.json');
    expect(await notes(other)).toHaveLength(1);

    await page.goto('/you');
    await resetEverything(page);
    await other.goto(`/review/${library.id}`);
    await expectFresh(other, library);
  });
});

// The clock of the device that made the export was ahead, or nothing was played there. Neither is a reset.
for (const [what, reviews] of [
  ['of a device whose clock is ahead', [madeReview(first, first.kind === 'bug' ? 'got-through' : 'clean-approve', { day, at: zonedTime(day, '11:00:00', HOME_ZONE).getTime() })]],
  ['without reviews', []],
] as const) {
  test(`an import ${what} leaves the hint of an open review used`, async ({ page, context }) => {
    await seed(page, savedGame());
    const other = await openTab(context);
    await other.goto(`/review/${library.id}`);
    await stopAt(other, '10:00:00');
    await other.reload();
    await readWithHint(other, library);

    await page.goto('/you');
    await expect(text(page, /^\d+ of \d+$/).first()).toBeVisible();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Import').click()]);
    await chooser.setFiles({ name: 'got-through.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(savedGame({ reviews: [...reviews] }))) });
    await button(page, 'Replace it').click();
    await expect.poll(async () => (await readSave(page)).state.replacedAt).toBeGreaterThan(0);

    // With a reload it does not matter whether that tab has heard of the import yet.
    await other.reload();
    await expectStarted(other, library);
    await expect(text(other, library.hint)).toBeVisible();
    await stopAt(other, '10:10:30');
    await button(other, 'Approve').click();
    await expect
      .poll(async () => (await readSave(other)).state.reviews.filter((r) => r.caseId === library.id).map((r) => [r.hintUsed, r.seconds]))
      .toEqual([[true, 630]]);
  });
}

test('Practice shows how many are reviewed only once the save has loaded', async ({ page, browser, baseURL }) => {
  // Without scripts the page stays as it is before the save has loaded.
  const still = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const before = await still.newPage();
  await before.goto('/practice');
  await expect(text(before, /^Every case in the library\./)).toBeVisible();
  await expect(before.getByText(/\d+ of \d+/)).toHaveCount(0);
  await still.close();

  await page.addInitScript(() => {
    const counts = ((window as unknown as { counts: string[] }).counts = [] as string[]);
    new MutationObserver(() => {
      const [count] = document.body?.textContent?.match(/\d+ of \d+ reviewed\. Retries/) ?? [];
      if (count && counts.at(-1) !== count) counts.push(count);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await seed(page, savedGame({ reviews: [madeReview(library, library.kind === 'bug' ? 'got-through' : 'clean-approve', { day, mode: 'practice' })] }));
  await page.goto('/practice');
  await expect(text(page, `1 of ${CASES.length} reviewed`)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { counts: string[] }).counts)).toEqual([`1 of ${CASES.length} reviewed. Retries`]);
});
