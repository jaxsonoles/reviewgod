import type { Locator, Page } from '@playwright/test';
import licenses from '../content/licenses.json';
import { rankFor } from '../lib/game/stats';
import { button, caseWith, dayWith, expect, expectReviewing, growText, isFree, madeReview, savedGame, seed, setBrowserText, test, type StoredSave } from './helpers';

// Every dialog on low screens: 320×256 is a 1280×1024 window at 400% zoom (WCAG 1.4.10), 844×390 a phone on its side.

const { day } = dayWith(['caught']);
test.use({ day });

type Role = 'dialog' | 'alertdialog';
interface Kind {
  what: string;
  role: Role;
  title: string;
  /** every button in it */
  buttons: string[];
  /** what has the focus once it is open */
  first: string;
  /** what opened it, and gets the focus back */
  opener: string | null;
  /** the `sm:max-w-*` of it, in pixels */
  widest: number;
  /** whether its text needs to scroll at 320×256 */
  long?: true;
  save?: StoredSave;
  open: (page: Page) => Promise<void>;
}

const [longest] = Object.entries(licenses).sort(([, a], [, b]) => b.text.length - a.text.length)[0];
const clean = caseWith(['clean-approve']);
const next = rankFor(0).next!;
// One good review short of the next rank.
const almost = { ...madeReview(caseWith(['got-through']), 'got-through', { day, mode: 'practice' }), points: next.min - 50 };

const press = async (page: Page, path: string, name: string) => {
  await page.goto(path);
  await button(page, name).focus();
  await page.keyboard.press('Enter');
};

const KINDS: Kind[] = [
  {
    what: 'a licence',
    role: 'dialog',
    title: longest,
    widest: 672,
    buttons: ['Open the original', 'Close'],
    first: 'Licence text',
    opener: `View the ${longest} licence`,
    open: (page) => press(page, '/licenses', `View the ${longest} licence`),
  },
  {
    what: 'a promotion',
    role: 'dialog',
    title: next.title,
    widest: 448,
    buttons: ['Back to work', 'Close'],
    first: 'Back to work',
    opener: 'See your new rank',
    save: savedGame({ reviews: [almost] }),
    open: async (page) => {
      await page.goto(`/review/${clean.id}`);
      await expectReviewing(page, clean);
      await button(page, 'Approve').click();
      await button(page, 'See your new rank').focus();
      await page.keyboard.press('Enter');
    },
  },
  {
    what: 'the question before a reset',
    role: 'alertdialog',
    title: 'Reset all progress?',
    widest: 512,
    long: true,
    buttons: ['Keep my progress', 'Reset everything'],
    first: 'Keep my progress',
    opener: 'Reset',
    open: (page) => press(page, '/you', 'Reset'),
  },
  {
    what: 'the question before an import',
    role: 'alertdialog',
    title: 'Replace your progress?',
    widest: 512,
    long: true,
    buttons: ['Keep my progress', 'Replace it'],
    first: 'Keep my progress',
    opener: null,
    open: async (page) => {
      await page.goto('/you');
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Import').click()]);
      await chooser.setFiles({ name: 'got-through.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(savedGame({ reviews: [almost] }))) });
    },
  },
  {
    what: 'the question before a new run',
    role: 'alertdialog',
    title: 'Start a new run?',
    widest: 512,
    buttons: ['Keep this run', 'Start a new run'],
    first: 'Keep this run',
    opener: 'Start over',
    open: async (page) => {
      await page.goto('/oncall');
      await button(page, 'Take the pager').click();
      await button(page, 'Approve').click();
      await button(page, 'Take a break').click();
      await button(page, 'Start over').focus();
      await page.keyboard.press('Enter');
    },
  },
];

async function opened(page: Page, kind: Kind): Promise<Locator> {
  await seed(page, kind.save ?? savedGame());
  await kind.open(page);
  const dialog = page.getByRole(kind.role, { name: kind.title, exact: true });
  await expect(dialog).toBeVisible();
  // The dialog grows as it comes in. What counts is where that ends.
  await page.evaluate(() => document.getAnimations().forEach((a) => Number.isFinite(a.effect?.getComputedTiming().endTime) && a.finish()));
  return dialog;
}

const focusedName = (page: Page) =>
  page.evaluate(() => (document.activeElement?.getAttribute('aria-label') ?? (document.activeElement as HTMLElement | null)?.innerText ?? '').trim());

/** The boxes in the dialog with more in them than they show, by their names. */
const scrollers = (dialog: Locator) =>
  dialog.evaluate((el) =>
    [el, ...el.querySelectorAll<HTMLElement>('*')]
      .filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight)
      .map((e) => e.getAttribute('aria-label') ?? 'no name')
  );

for (const { width, height } of [{ width: 320, height: 256 }, { width: 844, height: 390 }]) {
  for (const theme of ['light', 'dark'] as const) {
    test.describe(`on a screen of ${width}×${height}, ${theme}`, () => {
      test.use({ viewport: { width, height }, colorScheme: theme });

      for (const kind of KINDS) {
        test(`${kind.what} shows its title and all of its buttons`, async ({ page }) => {
          const dialog = await opened(page, kind);
          const parts = [dialog.getByText(kind.title, { exact: true }), ...kind.buttons.map((name) => dialog.getByRole('button', { name, exact: true }))];
          await expect(dialog.getByRole('button')).toHaveCount(kind.buttons.length);
          const check = async () => {
            for (const part of parts) {
              await expect(part).toBeInViewport({ ratio: 1, timeout: 2000 });
              expect(await isFree(part), `${await part.textContent()} can be reached`).toBe(true);
            }
          };
          await check();
          const box = (await dialog.locator('visible=true').first().boundingBox())!;
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.y + box.height).toBeLessThanOrEqual(height);
          expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
          expect(await focusedName(page)).toBe(kind.first);

          // At most one box scrolls, never the whole dialog, and a screen reader hears what it is.
          const long = await scrollers(dialog);
          if (kind.what === 'a licence') expect(long).toEqual(['Licence text']);
          else expect(long).toEqual(kind.long && height === 256 ? ['Details'] : []);
          if (long.length) {
            // The keyboard gets to it, reads it to its end, and the title and the buttons stay where they are.
            const body = dialog.getByLabel(long[0], { exact: true });
            for (let i = 0; i < 4 && (await focusedName(page)) !== long[0]; i++) await page.keyboard.press('Shift+Tab');
            await expect(body).toBeFocused();
            const left = () => body.evaluate((el) => Math.floor(el.scrollHeight - el.clientHeight - el.scrollTop));
            expect(await left()).toBeGreaterThan(0);
            expect(await body.evaluate((el) => el.clientHeight), 'a line and a half at least').toBeGreaterThanOrEqual(30);
            await page.keyboard.press('ArrowDown');
            await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
            await page.keyboard.press('End');
            await expect.poll(left).toBeLessThanOrEqual(0);
            await check();
          }

          await page.keyboard.press('Escape');
          await expect(dialog).toBeHidden();
          if (kind.opener) await expect(button(page, kind.opener)).toBeFocused();
        });
      }
    });
  }
}

// `growText` only makes what is in rem larger. In the browser of a player the media queries change too, and a layout for
// low screens then starts on higher ones, so each size is tried both ways.
const [ON_PAGE, IN_BROWSER] = [{ how: 'on the page', set: growText }, { how: 'in the browser', set: setBrowserText }];
for (const { width, height, percent, how, set } of [
  { width: 320, height: 480, percent: 125, ...IN_BROWSER },
  { width: 320, height: 480, percent: 200, ...ON_PAGE },
  { width: 320, height: 480, percent: 200, ...IN_BROWSER },
  { width: 390, height: 844, percent: 200, ...IN_BROWSER },
  { width: 568, height: 320, percent: 200, ...ON_PAGE },
  { width: 568, height: 320, percent: 200, ...IN_BROWSER },
  { width: 844, height: 390, percent: 150, ...ON_PAGE },
  { width: 844, height: 390, percent: 150, ...IN_BROWSER },
]) {
  test.describe(`with text of ${percent}%, set ${how}, on a screen of ${width}×${height}`, () => {
    test.use({ viewport: { width, height } });

    for (const kind of KINDS) {
      test(`${kind.what} can be read and answered`, async ({ page }) => {
        await set(page, percent);
        const dialog = await opened(page, kind);
        const title = dialog.getByRole('heading', { name: kind.title, exact: true });
        expect(await title.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe((16 * percent) / 100);

        // As it opens: the title, and at least a line and a half of the text, or all of a shorter one.
        await expect(title).toBeInViewport({ ratio: 1 });
        expect(await isFree(title), 'nothing lies over the title').toBe(true);
        const cross = kind.buttons.includes('Close') ? (await dialog.getByRole('button', { name: 'Close', exact: true }).boundingBox())! : null;
        const words = await title.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return [...range.getClientRects()].map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
        });
        const under = (w: (typeof words)[number]) =>
          cross && w.right > cross.x && w.left < cross.x + cross.width && w.bottom > cross.y && w.top < cross.y + cross.height;
        expect(words.filter(under), 'the title does not run under the cross').toEqual([]);
        // Nor would a longer one, whose lines are as long as they can be.
        const lines = await title.evaluate((el) => {
          const { left, top, right, bottom } = el.getBoundingClientRect();
          return { left, top, right: right - parseFloat(getComputedStyle(el).paddingRight), bottom };
        });
        expect(under(lines), 'a full line of the title ends before the cross').toBeFalsy();
        const about = await dialog.getAttribute('aria-describedby');
        const body = kind.what === 'a licence' ? dialog.getByRole('region', { name: 'Licence text' }) : page.locator(`[id="${about}"]`);
        const seen = await body.evaluate((el) => {
          const own = el.getBoundingClientRect();
          let [top, bottom] = [Math.max(0, own.top), Math.min(innerHeight, own.bottom)];
          for (let p = el.parentElement; p; p = p.parentElement) {
            if (getComputedStyle(p).overflowY === 'visible') continue;
            const box = p.getBoundingClientRect();
            [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
          }
          const line = parseFloat(getComputedStyle(el).lineHeight) || 18;
          const hit = document.elementFromPoint((own.left + own.right) / 2, top + line / 2);
          return { enough: bottom - top >= Math.min(own.height - 1, 1.5 * line), free: !!hit && el.contains(hit) };
        });
        expect(seen).toEqual({ enough: true, free: true });

        // Each button, by scrolling inside the dialog if need be.
        for (const name of kind.buttons) {
          const one = dialog.getByRole('button', { name, exact: true });
          await one.scrollIntoViewIfNeeded();
          await expect(one, name).toBeInViewport({ ratio: 1 });
          expect(await isFree(one), `${name} can be reached`).toBe(true);
          // Its words fit in it.
          const spill = await one.evaluate((el) => {
            const own = el.getBoundingClientRect();
            const parts = [...el.querySelectorAll('*')].map((e) => e.getBoundingClientRect());
            return Math.max(...parts.flatMap((p) => [own.left - p.left, own.top - p.top, p.right - own.right, p.bottom - own.bottom]));
          });
          expect(spill, `${name} fits its button`).toBeLessThanOrEqual(1);
        }
        const outside = await dialog.evaluate((el) =>
          [el, ...el.querySelectorAll('*')].filter((e) => {
            const { left, right } = e.getBoundingClientRect();
            return left < 0 || right > innerWidth;
          }).length
        );
        expect(outside).toBe(0);
        const box = (await dialog.locator('visible=true').first().boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
        expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      });
    }
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`on a screen of ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    for (const kind of KINDS) {
      test(`${kind.what} is in the middle of the screen, and no wider than it says`, async ({ page }) => {
        const dialog = await opened(page, kind);
        // The box a player sees has a border. The one around it, if there is one, does not count.
        const { x, y, width, height } = await dialog.evaluate((el) =>
          [el, ...el.querySelectorAll('*')].find((e) => parseFloat(getComputedStyle(e).borderTopWidth) > 0)!.getBoundingClientRect().toJSON()
        );
        expect(width).toBeLessThanOrEqual(kind.widest);
        // The space on both sides of it.
        expect(width).toBeLessThanOrEqual(viewport.width - 48);
        expect(height).toBeLessThanOrEqual(0.85 * viewport.height);
        expect(Math.abs(x + width / 2 - viewport.width / 2)).toBeLessThanOrEqual(1);
        expect(Math.abs(y + height / 2 - viewport.height / 2)).toBeLessThanOrEqual(1);
      });
    }

    test('the texts of the dialogs grow with the text size, and their lines stay apart', async ({ page }) => {
      const styles = (part: Locator) =>
        part.evaluate((el) => {
          const { fontSize, lineHeight } = getComputedStyle(el);
          return { size: parseFloat(fontSize), line: parseFloat(lineHeight) };
        });
      for (const [what, text] of [['a licence', licenses[longest as keyof typeof licenses].text.slice(0, 40)], ['a promotion', next.blurb]]) {
        await setBrowserText(page, 100);
        const dialog = await opened(page, KINDS.find((k) => k.what === what)!);
        const body = dialog.getByText(text);
        const { size, line } = await styles(body);
        await setBrowserText(page, 200);
        await expect.poll(() => styles(body), what).toEqual({ size: 2 * size, line: 2 * line });
      }
    });
  });
}

test('a promotion has no empty strip in it after the screen got lower and its icon went away', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const dialog = await opened(page, KINDS.find((k) => k.what === 'a promotion')!);
  const about = await dialog.getAttribute('aria-describedby');
  /** What is left free under the text in the box of the title and the text, and what is needed to scroll. */
  const waste = () =>
    page.locator(`[id="${about}"]`).evaluate((el) => {
      const box = el.parentElement!;
      const free = box.parentElement!.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
      return Math.max(free, el.closest('[role=dialog]')!.scrollHeight - el.closest('[role=dialog]')!.clientHeight);
    });
  expect(await waste()).toBeLessThanOrEqual(1);
  // The icon goes away under 320 pixels.
  for (const height of [310, 390, 310]) {
    await page.setViewportSize({ width: 844, height });
    await expect(dialog.locator('svg').first()).toBeVisible({ visible: height > 320 });
    await expect.poll(waste, `on a screen ${height} high`).toBeLessThanOrEqual(1);
  }
});

test.describe('on a screen with room', () => {
  for (const kind of KINDS) {
    test(`the title of ${kind.what} is a heading of level 2, and still names the dialog`, async ({ page }) => {
      const dialog = await opened(page, kind);
      const title = dialog.getByRole('heading');
      await expect(title).toHaveCount(1);
      await expect(title.and(page.getByRole('heading', { level: 2, name: kind.title, exact: true }))).toBeVisible();
      await expect(dialog).toHaveAttribute('aria-labelledby', (await title.getAttribute('id'))!);
      // The page under it keeps its own title, and no level is skipped on the way to this one.
      const levels = await page.evaluate(() =>
        [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => h.checkVisibility({ visibilityProperty: true })).map((h) => Number(h.tagName[1]))
      );
      expect(levels.filter((l) => l === 1)).toHaveLength(1);
      expect(levels.filter((l, i) => l > (levels[i - 1] ?? 0) + 1)).toEqual([]);
    });
  }

  test('a text that has room again is no stop for the Tab key once the focus has left it', async ({ page }) => {
    const kind = KINDS.find((k) => k.opener === 'Reset')!;
    await page.setViewportSize({ width: 320, height: 256 });
    const dialog = await opened(page, kind);
    const details = dialog.getByRole('group', { name: 'Details' });
    await page.keyboard.press('Shift+Tab');
    await expect(details).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(() => scrollers(dialog)).toEqual([]);
    // It does not lose the focus by itself.
    await expect(details).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button(page, kind.first)).toBeFocused();
    await expect(details).toHaveCount(0);
    await expect(dialog.locator('[tabindex="0"]').and(dialog.locator(':not(button)'))).toHaveCount(0);
    // And it is one again when there is something to scroll.
    await page.setViewportSize({ width: 320, height: 256 });
    await expect(details).toHaveAttribute('tabindex', '0');
  });

  test('a short dialog has nothing to scroll and no extra stop for the Tab key', async ({ page }) => {
    const kind = KINDS.find((k) => k.opener === 'Reset')!;
    const dialog = await opened(page, kind);
    expect(await scrollers(dialog)).toEqual([]);
    await expect(dialog.locator('[tabindex="0"]').and(dialog.locator(':not(button)'))).toHaveCount(0);
    const stops = new Set<string>();
    for (let i = 0; i < 4; i++) {
      stops.add(await focusedName(page));
      await page.keyboard.press('Tab');
    }
    expect([...stops].sort()).toEqual([...kind.buttons].sort());
  });
});
