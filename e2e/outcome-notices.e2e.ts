import type { Locator, Page } from '@playwright/test';
import type { Verdict } from '../lib/game/scoring';
import { commendations } from '../lib/game/commendations';
import { RANKS, rankFor } from '../lib/game/stats';
import { button, caseWith, dayWith, decide, decisionFor, expect, expectReviewing, growText, heading, HEADLINE, isFree, madeReview, savedGame, seed, test, text } from './helpers';

// What a review earned or broke is told under the verdict. It never lies over the verdict, never leaves by itself and
// never takes the focus (WCAG 2.2.1).

const { day } = dayWith(['caught']);
test.use({ day });

const missed = caseWith(['got-through'], (c) => c.outcome.type !== 'held');
// An old bug, whose catch earns a medal.
const old = caseWith(['caught'], (c) => c.outcome.type !== 'held' && c.outcome.daysLive > 366);
const next = rankFor(0).next!;
// One good review short of the next rank.
const almost = { ...madeReview(caseWith(['got-through'], (c) => c !== missed && c !== old), 'got-through', { day, mode: 'practice' }), points: next.min - 50 };

const pager = (page: Page) => page.getByRole('status').filter({ hasText: 'Your pager just went off' });
const medal = (page: Page) => page.getByRole('link', { name: /^Commendation earned: / });
const promotion = (page: Page) => button(page, 'See your new rank');

interface Way {
  what: string;
  item: typeof old;
  verdict: Verdict;
  /** every control in the notices, in the order in which they are read */
  controls: (page: Page) => Locator[];
}
const WAYS: Way[] = [
  { what: 'the pager', item: missed, verdict: 'got-through', controls: (page) => [button(page, 'Dismiss the page')] },
  {
    what: 'a promotion and a commendation',
    item: old,
    verdict: 'caught',
    controls: (page) => [promotion(page), medal(page), button(page, 'Dismiss the commendation')],
  },
];

/** Plays to the verdict with the clock of the page stopped, so that only `page.clock.runFor` lets time pass. */
async function toVerdict(page: Page, { item, verdict }: Way): Promise<void> {
  await seed(page, savedGame({ reviews: verdict === 'caught' ? [almost] : [] }));
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await decide(page, item, decisionFor(item, verdict)!);
  if (verdict === 'caught' && item.diagnosis) {
    await page.getByRole('radio').nth(item.diagnosis.correct).click();
    await button(page, 'See what happened').click();
  }
  // It is hidden until its animation starts, and a role does not find what is hidden.
  await expect(page.locator('h1', { hasText: HEADLINE[verdict] })).toBeAttached();
  await page.clock.runFor(50);
}

/** Whether all of the words of the verdict can be seen, with every animation `at` ms after its start, or at its end. */
const verdictIsFree = (page: Page, verdict: Verdict, at: number | null) =>
  page.locator('h1', { hasText: HEADLINE[verdict] }).evaluate((el, at) => {
    for (const a of document.getAnimations()) {
      if (!Number.isFinite(a.effect?.getComputedTiming().endTime)) continue;
      if (at === null) a.finish();
      else {
        a.pause();
        a.currentTime = at;
      }
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    // What lies over it is found also while it is see-through, but not the heading itself while it is hidden.
    return [...range.getClientRects()].every(({ left, top, right, bottom }) =>
      [left + 2, (left + right) / 2, right - 2].every((x) =>
        [top + 2, (top + bottom) / 2, bottom - 2].every((y) => {
          const hit = document.elementFromPoint(x, y);
          return !!hit && (el.contains(hit) || hit.contains(el));
        })
      )
    );
  }, at);

for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`on a screen of ${viewport.width}×${viewport.height}, with animations`, () => {
    test.use({ viewport, contextOptions: { reducedMotion: 'no-preference' } });

    for (const way of WAYS) {
      test(`nothing lies over the verdict with ${way.what}`, async ({ page }) => {
        await toVerdict(page, way);
        for (const at of [0, 100, 200, 300, 400, 500, 600, 700]) expect(await verdictIsFree(page, way.verdict, at), `${at} ms into the animations`).toBe(true);
        for (let s = 0; s <= 10; s++) {
          expect(await verdictIsFree(page, way.verdict, null), `${s} s after the verdict`).toBe(true);
          await page.clock.runFor(1000);
        }
        await expect(heading(page, HEADLINE[way.verdict], 1)).toBeInViewport({ ratio: 1 });
        for (const control of way.controls(page)) await expect(control).toBeVisible();
      });
    }
  });
}

for (const way of WAYS) {
  test(`the notices stay, and Tab gets to all of their controls, with ${way.what}`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'Phones have no keyboard to play with');
    await toVerdict(page, way);
    await page.clock.runFor(60_000);
    // The verdict has the focus, and the notices are what is read next.
    await expect(heading(page, HEADLINE[way.verdict], 1)).toBeFocused();
    for (const control of way.controls(page)) {
      await page.keyboard.press('Tab');
      await expect(control).toBeFocused();
      await page.clock.runFor(60_000);
      await expect(control).toBeFocused();
      await control.hover();
      await page.clock.runFor(60_000);
      await expect(control).toBeFocused();
    }
  });
}

test('a notice that is dismissed gives the focus back to the verdict, and stays away', async ({ page, isMobile }) => {
  const [first, second] = WAYS;
  await toVerdict(page, first);
  await expect(pager(page)).toBeVisible();
  await button(page, 'Dismiss the page').press('Enter');
  await expect(pager(page)).toHaveCount(0);
  await expect(heading(page, HEADLINE[first.verdict], 1)).toBeFocused();

  await toVerdict(page, second);
  await button(page, 'Dismiss the commendation').press('Enter');
  await expect(medal(page)).toHaveCount(0);
  await expect(heading(page, HEADLINE[second.verdict], 1)).toBeFocused();
  await expect(promotion(page)).toBeVisible();
  if (isMobile) return;
  // Also when the window gets narrow or wide, which draws the page anew.
  for (const width of [700, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(button(page, 'Back to Practice').filter({ hasText: 'Practice' })).toBeVisible();
    await expect(promotion(page)).toBeVisible();
    await expect(medal(page)).toHaveCount(0);
  }
});

test('a promotion leaves the focus on the verdict, and opens only when asked', async ({ page }) => {
  const way = WAYS[1];
  await toVerdict(page, way);
  const verdict = heading(page, HEADLINE[way.verdict], 1);
  await expect(verdict).toBeFocused();
  for (let i = 0; i < 20; i++) {
    await page.clock.runFor(500);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(verdict).toBeFocused();
  }
  await expect(text(page, next.title, true)).toBeVisible();

  await promotion(page).press('Enter');
  const dialog = page.getByRole('dialog', { name: next.title, exact: true });
  await expect(dialog).toBeVisible();
  await expect(button(page, 'Back to work')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await page.clock.runFor(1000);
  await expect(promotion(page)).toBeFocused();
});

/** The longest titles a card can have. */
const longest = (all: { title: string }[]) => all.map((one) => one.title).reduce((a, b) => (b.length > a.length ? b : a));
const LONGEST = { rank: longest(RANKS), medal: longest(commendations([])) };

/** What is wrong with how a notice is drawn: words broken in two, texts that are cut off, and parts outside its box or the screen. */
const flaws = (notice: Locator) =>
  notice.evaluate((el) => {
    const out: string[] = [];
    // The box with the border is the notice itself or the first thing in it.
    const card = [el, ...el.querySelectorAll('*')].find((e) => parseFloat(getComputedStyle(e).borderTopWidth) > 0)!.getBoundingClientRect();
    const outside = ({ left, top, right, bottom }: DOMRect) =>
      left < Math.max(0, card.left) - 0.5 || right > Math.min(innerWidth, card.right) + 0.5 || top < card.top - 0.5 || bottom > card.bottom + 0.5;
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = texts.currentNode as Text;
      const box = node.parentElement!;
      if (!node.data.trim()) continue;
      if (box.getBoundingClientRect().width < 2 * parseFloat(getComputedStyle(box).fontSize)) out.push(`"${node.data}" has a box a few letters wide at most`);
      if (box.scrollWidth > box.clientWidth + 1) out.push(`"${node.data}" is cut off`);
      for (const word of node.data.matchAll(/[^\s-]+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const boxes = [...range.getClientRects()];
        if (new Set(boxes.map((b) => Math.round(b.top))).size > 1) out.push(`"${word[0]}" is broken in two`);
        if (boxes.some(outside)) out.push(`"${word[0]}" sticks out`);
      }
    }
    for (const part of el.querySelectorAll('*')) if (outside(part.getBoundingClientRect())) out.push(`${part.getAttribute('aria-label') ?? part.tagName} sticks out`);
    return [...new Set(out)];
  });

for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }]) {
  for (const { size, how, set } of [
    { size: 150, how: 'on the page', set: growText },
    { size: 200, how: 'on the page', set: growText },
    // As a player does it. This one also reaches the media queries, so the bars scroll with the page.
    {
      size: 200,
      how: 'in the browser',
      set: async (page: Page, percent: number) => {
        const browser = await page.context().newCDPSession(page);
        await browser.send('Page.enable');
        await browser.send('Page.setFontSizes', { fontSizes: { standard: (16 * percent) / 100 } });
      },
    },
  ]) {
    test.describe(`with text of ${size}%, set ${how}, on a screen of ${viewport.width}×${viewport.height}`, () => {
      test.use({ viewport });

      for (const way of WAYS.slice(0, 1)) {
        test(`${way.what}: all of it is readable, inside its box and in reach`, async ({ page }) => {
          await set(page, size);
          await toVerdict(page, way);
          expect(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe((16 * size) / 100);
          const notices = page.getByRole('status');
          await expect(notices).toHaveCount(way.verdict === 'caught' ? 2 : 1);
          const check = async () => {
            for (const notice of await notices.all()) expect.soft(await flaws(notice), (await notice.innerText()).slice(0, 40)).toEqual([]);
          };
          await check();
          if (way.verdict === 'caught') {
            // It takes many reviews to earn the longest titles, so here they are only put in the place of the others.
            await text(page, next.title, true).evaluate((el, title) => void (el.textContent = title), LONGEST.rank);
            await medal(page).getByText(/./).last().evaluate((el, title) => void (el.textContent = title), LONGEST.medal);
            await check();
          }
          for (const control of way.controls(page)) {
            await control.scrollIntoViewIfNeeded();
            await expect.soft(control).toBeInViewport({ ratio: 1, timeout: 2000 });
            expect.soft(await isFree(control), `${control} can be reached`).toBe(true);
          }
        });
      }
    });
  }
}
