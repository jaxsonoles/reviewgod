import type { Locator, Page } from '@playwright/test';
import { button, caseWith, dayWith, decisionFor, diffLine, expect, expectReviewing, flaws, heading, isFree, madeReview, packOf, savedGame, seed, setBrowserText, test, text, type StoredSave } from './helpers';

// Small phones and large text: what is on a button and what is said about a number has to fit. Dialogs and notices have
// tests of their own.

const { day, plan } = dayWith(['caught', 'got-through', 'false-alarm']);
test.use({ day });

const made = plan.map((p) => madeReview(p.item, p.verdict, { day }));
const shift = { shift: packOf(day), packs: [packOf(day)] };
const some = savedGame({ reviews: made.slice(0, 2), ...shift });
const last = plan.length - 1;
const item = caseWith(['caught'], (c) => c.diagnosis !== null && c.outcome.type !== 'held');
const caught = decisionFor(item, 'caught')!;
if (caught.type !== 'request-changes') throw new Error('Expected a line to block');

interface Screen {
  what: string;
  save?: StoredSave;
  open: (page: Page) => Promise<void>;
  /** some of its buttons, by the words on them */
  buttons: string[];
  stats?: string[];
}

const approve = async (page: Page, path: string) => {
  await page.goto(path);
  await button(page, 'Approve').click();
};

const SCREENS: Screen[] = [
  {
    what: 'a review with a line picked',
    open: async (page) => {
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      await diffLine(page, item, caught.at).click();
    },
    buttons: ['Approve', 'Request changes', 'Ask a teammate', 'Pick another line', 'Wrap long lines'],
  },
  { what: 'an outcome in practice', open: (page) => approve(page, `/review/${item.id}`), buttons: ['Practice', 'Next unreviewed'] },
  {
    what: 'an outcome from before',
    save: savedGame({ reviews: [madeReview(item, 'caught', { day, mode: 'practice' })] }),
    open: async (page) => void (await page.goto(`/review/${item.id}`)),
    buttons: ['Retry', 'Next unreviewed'],
  },
  { what: 'an outcome in a shift', open: (page) => approve(page, `/review/${plan[0].item.id}?mode=shift&pos=1`), buttons: ['Queue', 'Next pull request'] },
  {
    what: 'the last outcome of a shift',
    save: savedGame({ reviews: made.slice(0, last), ...shift }),
    open: (page) => approve(page, `/review/${plan[last].item.id}?mode=shift&pos=${last + 1}`),
    buttons: ['Queue', 'Read shift report'],
  },
  {
    what: 'an outcome on call',
    open: async (page) => {
      await page.goto('/oncall');
      await button(page, 'Take the pager').click();
      await button(page, 'Approve').click();
    },
    buttons: ['Take a break', 'Next page'],
  },
  { what: 'the report of a shift under way', save: some, open: async (page) => void (await page.goto(`/report?day=${day}`)), buttons: ['Share', 'Queue', 'Continue the shift'] },
  { what: 'the queue', save: some, open: async (page) => void (await page.goto('/')), buttons: ['Continue with 3 of 5', 'Take the pager', 'How it works'], stats: ['Streak', 'Catch rate', 'Points'] },
  { what: 'the You page', open: async (page) => void (await page.goto('/you')), buttons: ['Export', 'Import', 'Reset'], stats: ['Catch rate', 'False alarms', 'Uptime', 'Reviewed'] },
  {
    what: 'the You page of a player with a record',
    save: savedGame({ reviews: made }),
    open: async (page) => void (await page.goto('/you')),
    buttons: ['Export', 'Import', 'Reset'],
    stats: ['Catch rate', 'False alarms', 'Uptime', 'Reviewed'],
  },
];

/**
 * Every button in sight or further down, and every tab. Not the lines of a diff, and not the names of its files: those
 * have a test of their own.
 */
const controls = (page: Page): Locator =>
  page.locator('button, [role=button], [role=radio], nav a, [role=navigation] a').and(page.locator(':not([id^="dl-"], [aria-expanded])')).filter({ visible: true });

/** What is wrong with the buttons and the stats of a page. */
async function wrong(page: Page, stats: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const one of await controls(page).all()) for (const flaw of await flaws(one)) out.push(`button: ${flaw}`);
  for (const label of stats) for (const flaw of await flaws(text(page, label, true).locator('..'))) out.push(`${label}: ${flaw}`);
  return out;
}

/** Sets the size on `<html>` in a page that is open. Media queries do not see it. */
const growNow = (page: Page, percent: number) => page.evaluate((size) => void (document.documentElement.style.fontSize = size), `${percent}%`);

for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }]) {
  test.describe(`on a screen of ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    for (const { what, save, open, buttons, stats = [] } of SCREENS) {
      test(`${what}: every button and every number says all it has to say, up to text twice as large`, async ({ page }) => {
        await seed(page, save ?? savedGame());
        await open(page);
        const look = async (how: string) => {
          for (const name of buttons) await expect(button(page, name)).toBeVisible();
          await expect.poll(() => wrong(page, stats), how).toEqual([]);
        };
        for (const percent of [100, 125, 150, 200]) {
          await setBrowserText(page, percent);
          expect(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(0.16 * percent);
          await look(`${percent}%, set in the browser`);
        }
        for (const name of buttons) {
          await button(page, name).scrollIntoViewIfNeeded();
          expect(await isFree(button(page, name)), `${name} can be reached`).toBe(true);
        }
        await setBrowserText(page, 100);
        await growNow(page, 200);
        await look('200%, set on the page');
      });
    }

    test('two buttons share a row for as long as their words fit, and then go one under the other', async ({ page }) => {
      await seed(page, savedGame());
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      // Both at once, or the page could change between the two.
      const rows = () =>
        button(page, 'Approve').evaluate((el) => {
          const [one, other] = [...el.parentElement!.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
          if (one.top === other.top && one.right < other.left) return 'one row';
          return one.bottom < other.top && one.width === other.width ? 'two rows' : 'neither';
        });
      expect(await rows()).toBe('one row');
      await setBrowserText(page, 200);
      await expect.poll(rows).toBe('two rows');
      await setBrowserText(page, 100);
      await expect.poll(rows).toBe('one row');
    });

    test('the lines between stats go with them', async ({ page }) => {
      await seed(page, savedGame());
      await page.goto('/you');
      const [first, second] = [text(page, 'Catch rate', true), text(page, 'False alarms', true)].map((label) => label.locator('../..'));
      const edges = (cell: Locator) =>
        cell.evaluate((el) => {
          const { borderLeftWidth, borderTopWidth } = getComputedStyle(el);
          return `left ${parseFloat(borderLeftWidth)}, top ${parseFloat(borderTopWidth)}`;
        });
      await expect.poll(() => edges(second)).toBe('left 1, top 0');
      await setBrowserText(page, 200);
      await expect.poll(() => edges(second)).toBe('left 0, top 1');
      expect(await edges(first)).toBe('left 0, top 0');
    });
  });
}

test.describe('on a screen of 320×640', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('the whole name of a file can be read above its lines', async ({ page }) => {
    const pathOf = (c: typeof item) => c.files.map((f) => f.path).reduce((a, b) => (b.length > a.length ? b : a));
    // At 13 pixels, 35 letters of code are 273 pixels wide. The bar has room for about 230.
    const long = caseWith([], (c) => pathOf(c).length >= 35);
    await seed(page, savedGame());
    await page.goto(`/review/${long.id}`);
    await expectReviewing(page, long);
    const name = page.getByRole('button', { name: `${pathOf(long)}, ` }).getByText(pathOf(long), { exact: true });
    for (const percent of [100, 200]) {
      await setBrowserText(page, percent);
      await expect.poll(() => name.evaluate((el) => el.scrollWidth - el.clientWidth), `${percent}%`).toBeLessThanOrEqual(0);
    }
  });
});
