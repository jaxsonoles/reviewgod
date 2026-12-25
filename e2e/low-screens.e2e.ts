import type { Locator, Page } from '@playwright/test';
import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import { button, caseWith, changedLines, decisionFor, diffLine, expect, expectReviewing, heading, HEADLINE, madeReview, savedGame, seed, TODAY, test, text } from './helpers';

// 320×256 is a 1280×1024 window at 400% zoom (WCAG 1.4.10), 320×180 one of 1280×720, 844×390 a phone on its side. Two
// bars pinned to the edges of those would leave next to nothing between them, so there they scroll with the page.

const item = caseWith(['caught'], (c) => c.diagnosis !== null && c.outcome.type !== 'held');
const caught = decisionFor(item, 'caught')!;
if (caught.type !== 'request-changes') throw new Error('Expected a line to block');
const { question, options, correct } = item.diagnosis!;

const back = (page: Page) => button(page, 'Back to Practice');

async function openReview(page: Page): Promise<void> {
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
}

/** The part of the height of the screen, from 0 to 1, in which what is around `inside` scrolls. */
const scrollShare = (inside: Locator) =>
  inside.evaluate((el) => {
    let p = el.parentElement;
    while (p && !(/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1)) p = p.parentElement;
    if (!p) return 0;
    const { top, bottom } = p.getBoundingClientRect();
    return (Math.min(bottom, innerHeight) - Math.max(top, 0)) / innerHeight;
  });

/** Turns the wheel over the middle of the screen until `target` is all in sight and nothing lies over it. */
async function wheelTo(page: Page, target: Locator): Promise<void> {
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await expect(async () => {
    await page.mouse.wheel(0, 2000);
    await expect(target).toBeInViewport({ ratio: 1, timeout: 250 });
  }).toPass();
  await target.click({ trial: true });
}

for (const viewport of [{ width: 320, height: 256 }, { width: 320, height: 180 }]) {
  test.describe(`on a screen of ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });
    // Phones have no wheel. There the browser scrolls the same box with a finger.
    test.skip(({ isMobile }) => isMobile, 'Turns the wheel of a mouse');

    test('a review and its outcome have at least half of the screen, and every action is reached by scrolling', async ({ page }) => {
      await openReview(page);
      const line = diffLine(page, item, caught.at);
      expect(await scrollShare(line), 'the diff').toBeGreaterThanOrEqual(0.5);
      await wheelTo(page, button(page, 'Approve'));
      await expect(button(page, 'Request changes')).toBeInViewport({ ratio: 1 });

      await line.click();
      await expect(page.getByLabel('Comment for the author, optional')).toBeVisible();
      await wheelTo(page, button(page, 'Request changes'));
      await expect(text(page, /^Blocking on /)).toBeInViewport({ ratio: 1 });
      await button(page, 'Request changes').click();

      // Each step starts at its top, however far down the last one was left.
      await expect(heading(page, question)).toBeVisible();
      await expect(back(page)).toBeInViewport({ ratio: 1 });
      expect(await scrollShare(heading(page, question)), 'the question').toBeGreaterThanOrEqual(0.5);
      await page.getByRole('radio', { name: options[correct] }).click();
      await wheelTo(page, button(page, 'See what happened'));
      await button(page, 'See what happened').click();

      await expect(heading(page, HEADLINE.caught, 1)).toBeVisible();
      await expect(back(page)).toBeInViewport({ ratio: 1 });
      await expect(heading(page, HEADLINE.caught, 1)).toBeInViewport({ ratio: 0.5 });
      expect(await scrollShare(page.locator('[id^="dl-o"]').first()), 'the outcome').toBeGreaterThanOrEqual(0.5);
      await wheelTo(page, button(page, 'Next unreviewed'));
      await expect(button(page, 'Practice')).toBeInViewport({ ratio: 1 });
      await button(page, 'Next unreviewed').click();
      await expect(button(page, 'Ask a teammate')).toBeVisible();
      await expect(back(page)).toBeInViewport({ ratio: 1 });
    });

    test('Tab brings each action into sight', async ({ page }) => {
      await openReview(page);
      for (const name of ['Approve', 'Back to Practice']) {
        for (let i = 0; i < 40 && !(await button(page, name).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
        await expect(button(page, name)).toBeFocused();
        await expect(button(page, name)).toBeInViewport({ ratio: 1 });
      }
    });

    test('the tutorial shows its next step before the code, and the code when asked', async ({ page }) => {
      await page.goto('/tutorial');
      const tutorial = CASES.find((c) => c.id === TUTORIAL_CASE_ID)!;
      await expectReviewing(page, tutorial);
      const line = diffLine(page, tutorial, changedLines(tutorial)[0]);
      expect(await scrollShare(line), 'the diff').toBeGreaterThanOrEqual(0.5);
      await button(page, 'Next').click();
      await expect(text(page, /^Step 2 of 6$/)).toBeInViewport({ ratio: 1 });
      await button(page, 'Next').click();
      await expect(text(page, /^Step 3 of 6$/)).toBeInViewport({ ratio: 1 });
      await button(page, 'Show the code').click();
      await expect(line).toBeInViewport({ ratio: 1 });
    });
  });
}

for (const viewport of [{ width: 844, height: 390 }, { width: 320, height: 256 }]) {
  test.describe(`the tutorial on a screen of ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    for (const early of [false, true]) {
      test(`says what to press, next to the button, once a line is picked${early ? ' before its turn' : ''}`, async ({ page }) => {
        const tutorial = CASES.find((c) => c.id === TUTORIAL_CASE_ID)!;
        await page.goto('/tutorial');
        await expectReviewing(page, tutorial);
        const line = diffLine(page, tutorial, changedLines(tutorial)[0]);
        if (early) await line.click();
        await button(page, 'Next').click();
        // The steps that are only read come first in any case.
        await expect(text(page, /^Step 2 of 6$/)).toBeInViewport({ ratio: 1 });
        await button(page, 'Next').click();
        if (!early) {
          await button(page, 'Show the code').click();
          await line.click();
        }
        const look = async () => {
          await expect(text(page, /^Press Request changes to block/).last()).toBeInViewport({ ratio: 1 });
          for (const name of ['Request changes', 'Approve']) {
            await expect(button(page, name)).toBeInViewport({ ratio: 1 });
            await button(page, name).click({ trial: true });
          }
        };
        await look();
        // Again for another line.
        await diffLine(page, tutorial, changedLines(tutorial)[1]).click();
        await look();
        await button(page, 'Request changes').click();
        await expect(text(page, /^Step [56] of 6$/)).toBeInViewport({ ratio: 1 });
      });
    }
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test.describe(`on a phone held upright, ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    test('the bars stay where they are, before and after the verdict', async ({ page }) => {
      await openReview(page);
      const stay = async (actions: string[], inside: Locator) => {
        for (const scrolled of [false, true]) {
          if (scrolled) await inside.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          expect(await back(page).boundingBox()).toMatchObject({ x: 8, y: 6, width: 44, height: 44 });
          for (const name of actions) {
            const box = (await button(page, name).boundingBox())!;
            expect(box.y + box.height, name).toBe(viewport.height - 12);
          }
        }
        await expect(inside).toBeInViewport();
      };
      await stay(['Approve', 'Request changes'], diffLine(page, item, caught.at));
      await button(page, 'Approve').click();
      await expect(heading(page, HEADLINE['got-through'], 1)).toBeVisible();
      await stay(['Practice', 'Next unreviewed'], page.locator('[id^="dl-o"]').last());
    });
  });
}

test.describe('on a phone held upright, 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('with text twice as large in the settings of the browser the bars scroll with the page', async ({ page }) => {
    const browser = await page.context().newCDPSession(page);
    await browser.send('Page.enable');
    await browser.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
    await openReview(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('32px');
    await expect(button(page, 'Approve')).not.toBeInViewport();
    expect(await scrollShare(diffLine(page, item, caught.at))).toBe(1);
    await button(page, 'Approve').scrollIntoViewIfNeeded();
    await expect(button(page, 'Approve')).toBeInViewport({ ratio: 1 });
    await expect(back(page)).not.toBeInViewport();
  });

  test('turning the phone keeps the comment, the focus and the answer', async ({ page }) => {
    const turn = async (side: boolean) => {
      await page.setViewportSize(side ? { width: 844, height: 390 } : { width: 390, height: 844 });
      const last = button(page, 'Approve').or(button(page, 'See what happened'));
      if (await button(page, 'Approve').count()) await expect.poll(() => scrollShare(last), 'the bar scrolls on a low screen').toBe(side ? 1 : 0);
    };
    await openReview(page);
    await diffLine(page, item, caught.at).click();
    const comment = page.getByLabel('Comment for the author, optional');
    await comment.fill('Look at');
    for (const side of [true, false, true]) {
      await turn(side);
      await expect(comment).toBeFocused();
      await page.keyboard.type(' this');
    }
    await expect(comment).toHaveValue('Look at this this this');
    await button(page, 'Request changes').click();
    await page.getByRole('radio', { name: options[(correct + 1) % options.length] }).click();
    await turn(false);
    await expect(text(page, `Not quite. The right answer is “${options[correct]}”.`, true)).toBeVisible();
    await button(page, 'See what happened').click();
    await expect(heading(page, HEADLINE.caught, 1)).toBeVisible();
  });

  test('a player who is far down the page stays there when the bars let go, and when they are pinned again', async ({ page }) => {
    await seed(page, savedGame({ reviews: [madeReview(item, 'caught', { day: TODAY, mode: 'practice' })] }));
    await page.goto(`/review/${item.id}`);
    const line = page.locator('[id^="dl-o"]').first();
    await line.evaluate((el) => {
      const scrolled = new Promise((done) => document.addEventListener('scroll', done, { capture: true, once: true }));
      el.scrollIntoView({ block: 'center' });
      return scrolled.then(() => {});
    });
    // The place is noted a moment after the last bit of scrolling.
    await page.clock.runFor(500);
    for (const height of [450, 844, 450]) {
      await page.setViewportSize({ width: 390, height });
      await expect.poll(() => scrollShare(button(page, 'Retry'))).toBe(height === 450 ? 1 : 0);
      await expect(line).toBeInViewport();
      await page.clock.runFor(500);
    }
    // On its side the text wraps in another way, so the place is not the same to the pixel.
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(heading(page, HEADLINE.caught, 1)).not.toBeInViewport();
    await expect(button(page, 'Retry')).not.toBeInViewport();
  });
});

test.describe('on a phone on its side', () => {
  test.use({ viewport: { width: 844, height: 390 } });

  test('a review that was made before opens at its top, with its bars in the page', async ({ page }) => {
    await seed(page, savedGame({ reviews: [madeReview(item, 'caught', { day: TODAY, mode: 'practice' })] }));
    await page.goto(`/review/${item.id}`);
    await expect(heading(page, HEADLINE.caught, 1)).toBeInViewport({ ratio: 1 });
    await expect(back(page)).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Retry')).not.toBeInViewport();
    await button(page, 'Retry').click();
    await expectReviewing(page, item);
    await expect(back(page)).toBeInViewport({ ratio: 1 });
  });
});
