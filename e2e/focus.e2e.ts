import {
  button,
  dayWith,
  decide,
  diffLine,
  expect,
  expectReviewing,
  heading,
  HEADLINE,
  madeReview,
  openQueue,
  plainTitle,
  play,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

// Every step of a review takes away what had the focus. It must land on the new step, or a screen reader starts again
// from the top of the page.

const { day, plan } = dayWith(['caught'], ([first]) => first.verdict === 'caught' && first.item.diagnosis !== null);
test.use({ day });
const { item, decision } = plan[0];

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test.describe(reducedMotion === 'reduce' ? 'without animations' : 'with animations', () => {
    test.use({ contextOptions: { reducedMotion } });

    test('the focus follows a review from the list to the next pull request', async ({ page }) => {
      await seed(page, savedGame());
      await openQueue(page);
      await page.getByRole('link', { name: /^Pull request 1\./ }).click();
      await expect(heading(page, plainTitle(item.title), 1)).toBeFocused();

      await button(page, 'Ask a teammate').click();
      await expect(text(page, item.hint, true)).toBeFocused();

      await decide(page, item, decision);
      const { question, options, correct } = item.diagnosis!;
      await expect(heading(page, question)).toBeFocused();

      await page.getByRole('radio', { name: options[correct] }).click();
      await button(page, 'See what happened').click();
      await expect(heading(page, HEADLINE.caught, 1)).toBeFocused();

      await button(page, 'Next pull request').click();
      await expect(heading(page, plainTitle(plan[1].item.title), 1)).toBeFocused();
    });
  });
}

test('a review that was made before opens on its verdict', async ({ page }) => {
  await seed(page, savedGame({ reviews: [madeReview(item, 'caught', { day, mode: 'practice' })] }));
  await page.goto('/postmortems');
  await page.getByRole('link', { name: /Reviewed: Caught\.$/ }).click();
  await expect(heading(page, HEADLINE.caught, 1)).toBeFocused();
  // Trying again is a new review.
  await button(page, 'Retry').click();
  await expect(heading(page, plainTitle(item.title), 1)).toBeFocused();
});

test('a hint that is already there does not take the focus', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  const first = page.getByRole('link', { name: /^Pull request 1\./ });
  await first.click();
  await button(page, 'Ask a teammate').click();
  await expect(text(page, item.hint)).toBeVisible();
  await page.goBack();
  await expect(first).toBeVisible();
  await expect(heading(page, 'Queue', 1)).toBeFocused();
  // A hint never takes the focus from something else, so nothing may have it for what comes now.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  // The title gets the focus last in any case. A screen reader would still start on the hint, so every stop counts.
  await page.evaluate(() => {
    const stops: string[] = [];
    document.addEventListener('focusin', (e) => stops.push((e.target as HTMLElement).innerText));
    Object.assign(window, { stops });
  });
  await page.goForward();
  await expect(text(page, item.hint)).toBeVisible();
  await expect(heading(page, plainTitle(item.title), 1)).toBeFocused();
  const stops = await page.evaluate(() => (window as unknown as { stops: string[] }).stops);
  expect(stops).toContain(plainTitle(item.title));
  expect(stops).not.toContain(item.hint);
});

test.describe('while the teammate is typing', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('the hint leaves a player alone who has moved on', async ({ page }) => {
    if (decision.type !== 'request-changes') throw new Error('Expected a line to block');
    await seed(page, savedGame());
    await page.goto(`/review/${item.id}`);
    await expectReviewing(page, item);
    await diffLine(page, item, decision.at).click();
    await button(page, 'Ask a teammate').click();
    await expect(text(page, 'is typing')).toBeVisible();
    const comment = page.getByLabel('Comment for the author, optional');
    await comment.focus();
    await expect(text(page, item.hint)).toBeVisible();
    // Longer than a hint keeps trying to take the focus.
    await page.waitForTimeout(1200);
    await expect(comment).toBeFocused();
  });

  // Picking a line leaves the focus on nothing, so it does not show that the player has gone on.
  for (const way of ['a click', 'the keyboard'] as const) {
    test(`the hint leaves a player alone who has picked a line with ${way}`, async ({ page, isMobile }) => {
      test.skip(isMobile && way === 'the keyboard', 'Phones have no keyboard to play with');
      if (decision.type !== 'request-changes') throw new Error('Expected a line to block');
      await seed(page, savedGame());
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      // The teammate goes on typing until the line is picked, however slow this machine is.
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await button(page, 'Ask a teammate').click();
      await expect(text(page, 'is typing')).toBeVisible();
      if (way === 'a click') await diffLine(page, item, decision.at).click();
      else {
        await page.keyboard.press('j');
        await page.keyboard.press('Enter');
      }
      const comment = page.getByLabel('Comment for the author, optional');
      await expect(comment).toBeVisible();
      await expect(text(page, 'is typing')).toBeVisible();
      await page.clock.resume();
      await expect(text(page, item.hint)).toBeVisible();
      // Longer than a hint keeps trying to take the focus.
      await page.waitForTimeout(1500);
      await expect(text(page, item.hint, true)).not.toBeFocused();
      await page.keyboard.press('Tab');
      await expect(comment).toBeFocused();
    });
  }
});

test('a window that gets narrow or wide leaves the focus where it was', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones have no window to resize');
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await play(page, plan[0]);
  await expect(heading(page, HEADLINE.caught, 1)).toBeFocused();
  await button(page, 'Next unreviewed').focus();
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.getByRole('button', { name: 'Back to Practice' })).toBeVisible();
  await expect(heading(page, HEADLINE.caught, 1)).toBeVisible();
  await expect(heading(page, HEADLINE.caught, 1)).not.toBeFocused();
});
