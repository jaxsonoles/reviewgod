import type { Page } from '@playwright/test';
import licenses from '../content/licenses.json';
import { CASES } from '../lib/game/cases';
import type { GameCase, LineRef } from '@/lib/game/types';
import {
  button,
  changedLines,
  dayWith,
  diffLine,
  expect,
  expectReviewing,
  heading,
  lineName,
  madeReview,
  openQueue,
  packOf,
  play,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

test.skip(({ isMobile }) => !isMobile, 'About the phone layout');

const { day, plan } = dayWith(['caught', 'got-through', 'false-alarm']);

/** Anything a player would have to scroll sideways for, or could not read at all. Code that does not wrap has its own scroller. */
async function sticksOut(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > width) out.push(`the page is ${document.documentElement.scrollWidth} wide`);
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!own || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || (box.right <= width + 1 && box.left >= -1)) continue;
      let scroller = el.parentElement;
      while (scroller && !(/auto|scroll/.test(getComputedStyle(scroller).overflowX) && scroller.scrollWidth > scroller.clientWidth)) scroller = scroller.parentElement;
      if (!scroller) out.push(`${el.textContent?.trim().slice(0, 60)} (${Math.round(box.left)} to ${Math.round(box.right)})`);
    }
    return out;
  });
}

test('no screen scrolls sideways', async ({ page }) => {
  test.slow();
  const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
  await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)], onCall: { run: null, best: { good: 12, points: 12345 } } }));
  for (const [path, title] of [
    ['/', 'Queue'],
    ['/practice', 'Practice'],
    ['/postmortems', 'Post-mortems'],
    ['/you', 'Performance review'],
    ['/report', undefined],
    ['/oncall', 'On call'],
    ['/about', undefined],
    ['/licenses', undefined],
  ] as const) {
    await page.goto(path);
    await expect(title ? heading(page, title, 1) : page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await sticksOut(page), path).toEqual([]);
  }
});

// One long web address without a space was enough to push the dialog, and Close with it, off both sides of the screen.
for (const width of [412, 320]) {
  test(`every licence, the longest too, fits a screen ${width} wide with Close on it`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width, height: width === 320 ? 568 : 839 });
    await seed(page, savedGame());
    await page.goto('/licenses');
    // The longest first: its text is the one a player scrolls most in.
    const repos = Object.entries(licenses)
      .sort(([, a], [, b]) => b.text.length - a.text.length)
      .map(([repo]) => repo);
    for (const repo of repos) {
      await button(page, `View the ${repo} licence`).tap();
      const dialog = page.getByRole('dialog', { name: repo, exact: true });
      await expect(dialog).toBeVisible();
      // The dialog grows as it comes in. What counts is where that ends.
      await dialog.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.finish()));
      await expect.soft(button(page, 'Close'), repo).toBeInViewport({ ratio: 1, timeout: 1000 });
      expect.soft(await sticksOut(page), repo).toEqual([]);
      // The box of the dialog itself: a few pixels over the side hide its edge and nothing else, so nothing above sees it.
      const over = await dialog.evaluate((el) => {
        const boxes = [el, ...el.children].map((e) => e.getBoundingClientRect());
        return { left: Math.min(0, ...boxes.map((b) => b.left)), right: Math.max(0, ...boxes.map((b) => b.right - window.innerWidth)) };
      });
      expect.soft(over, repo).toEqual({ left: 0, right: 0 });
      // Nor is any of the text hidden at the side of its own box.
      const hidden = await dialog.evaluate((el) =>
        Math.max(...[...el.querySelectorAll('*')].filter((e) => getComputedStyle(e).overflowY === 'auto').map((e) => e.scrollWidth - e.clientWidth))
      );
      expect.soft(hidden, repo).toBe(0);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
  });
}

test('the introduction does not scroll sideways', async ({ page }) => {
  await page.goto('/');
  for (const title of ['First day on the team', 'Some of them broke things', 'Block the line, or approve', 'Try one together']) {
    await expect(heading(page, title, 1)).toBeVisible();
    expect(await sticksOut(page), title).toEqual([]);
    if (title !== 'Try one together') await button(page, 'Next').click();
  }
});

test('neither a review nor its outcome scrolls sideways', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await button(page, 'Start review').click();
  await expectReviewing(page, plan[0].item);
  expect(await sticksOut(page), 'review').toEqual([]);
  await play(page, plan[0]);
  expect(await sticksOut(page), 'outcome').toEqual([]);
});

const indentOf = (item: GameCase, ref: LineRef): number => {
  const lines = item.files.filter((f) => f.path === ref.path).flatMap((f) => f.hunks.flatMap((h) => h.lines));
  const line = lines.find((l) => (ref.side === 'old' ? l.t === 'del' && l.o === ref.line : l.t !== 'del' && l.n === ref.line))!;
  return line.s.trim() ? line.s.length - line.s.trimStart().length : 0;
};

test('the deepest-indented changed line of the library keeps more than half of the screen for its code', async ({ page }) => {
  const deepest = CASES.flatMap((item) => changedLines(item).map((ref) => ({ item, ref, indent: indentOf(item, ref) })))
    .filter(({ item, ref }) => changedLines(item).filter((r) => lineName(item, r) === lineName(item, ref)).length === 1)
    .sort((a, b) => b.indent - a.indent)[0];
  // Unwrapped, this much indentation alone would push the code off a phone.
  expect(deepest.indent).toBeGreaterThan(30);
  await seed(page, savedGame());
  await page.goto(`/review/${deepest.item.id}`);
  await expectReviewing(page, deepest.item);
  const line = diffLine(page, deepest.item, deepest.ref);
  await line.scrollIntoViewIfNeeded();
  const code = await line.evaluate((row) => {
    const texts = [...row.querySelectorAll<HTMLElement>('[dir="auto"]')].filter((el) => !el.closest('[aria-hidden="true"]') && el.textContent?.trim());
    const { left, right } = texts[0].getBoundingClientRect();
    return { left, right };
  });
  const { width } = page.viewportSize()!;
  expect(code.right).toBeLessThanOrEqual(width);
  expect((code.right - code.left) / width).toBeGreaterThan(0.5);
});

test('turning wrapping off scrolls the code inside its own box, not the page', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await button(page, 'Start review').click();
  await expectReviewing(page, plan[0].item);
  const wrap = button(page, 'Wrap long lines');
  await expect(wrap).toHaveAttribute('aria-pressed', 'true');
  await wrap.click();
  await expect(wrap).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await sticksOut(page)).toEqual([]);
});

test('Approve and Request changes stay in reach at the bottom, large enough for a thumb', async ({ page }) => {
  const { item, decision } = plan.find((p) => p.verdict === 'caught')!;
  if (decision.type !== 'request-changes') throw new Error('Expected a line to block');
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
  const check = async () => {
    for (const name of ['Approve', 'Request changes']) {
      await expect(button(page, name)).toBeInViewport({ ratio: 1 });
      const box = (await button(page, name).boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(44);
    }
  };
  await check();
  await diffLine(page, item, decision.at).tap();
  await expect(text(page, /^Blocking on /)).toBeVisible();
  await check();
  // Both can really be tapped: nothing lies over them.
  await button(page, 'Request changes').tap({ trial: true });
  await button(page, 'Approve').tap({ trial: true });
});
