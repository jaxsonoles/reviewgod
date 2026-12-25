import type { Locator, Page } from '@playwright/test';
import { addDays } from '../lib/game/daily';
import { contrast, NON_TEXT_MIN, paint, themeColours, THEMES, type Rgb, type Rgba } from '../components/test-contrast';
import { button, dayWith, expect, madeReview, openQueue, packOf, savedGame, seed, test, text } from './helpers';

const { day, plan } = dayWith(['got-through', 'got-through', 'false-alarm']);
// Three days on, with a day of each other kind around the one with the incident.
const today = addDays(day, 3);
test.use({ day: today });

const wellPlayed = (on: string) => plan.map((p) => madeReview(p.item, p.item.kind === 'bug' ? 'caught' : 'clean-approve', { day: on }));
const HISTORY = [
  ...wellPlayed(addDays(day, -1)).slice(0, 2),
  ...plan.map((p) => madeReview(p.item, p.verdict, { day })),
  ...wellPlayed(addDays(day, 1)).map((r, i) => (i === 0 ? { ...r, verdict: 'wrong-line' as const } : r)),
  ...wellPlayed(addDays(day, 2)),
];
const PACKS = [-1, 0, 1, 2].map((n) => ({ ...packOf(day), day: addDays(day, n) }));

/** What the strip says and has to show for each day, from today back. */
const DAYS = [
  /^Today: no shift reviewed$/,
  /: operational, 5 of 5 good$/,
  /: degraded, 4 of 5 good$/,
  /: incident, \d of 5 good$/,
  /: shift not finished, 2 of 2 good$/,
  /: no shift reviewed$/,
];

interface Box {
  /** where it starts and how high it is, in tenths of the bar */
  top: number;
  height: number;
  fill: Rgba;
  edge: Rgba | null;
}

/** The painted boxes of a bar. */
const boxes = (bar: Locator): Promise<Box[]> =>
  bar.evaluate((el) => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgba = (colour: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255] as [number, number, number, number];
    };
    const area = el.getBoundingClientRect();
    const tenths = (px: number) => Math.round((px / area.height) * 10);
    return [...el.querySelectorAll('*')].flatMap((part) => {
      const style = getComputedStyle(part);
      const fill = rgba(style.backgroundColor);
      const edge = parseFloat(style.borderTopWidth) > 0 ? rgba(style.borderTopColor) : null;
      if (fill[3] === 0 && !edge) return [];
      const r = part.getBoundingClientRect();
      return [{ top: tenths(r.top - area.top), height: tenths(r.height), fill, edge }];
    });
  });

/** The shape of a bar, with every colour left out. */
const shape = (of: Box[]) => of.map((b) => `${b.top}+${b.height}${b.edge ? ' outlined' : ''}${b.fill[3] > 0 ? ' filled' : ''}`).join(', ');

/**
 * Waits until the strip has measured its width and draws the days that fit in it: bars of at least 6px, 3px apart, for
 * 14 to 90 days. Until then it draws 30, whatever the width.
 */
async function laidOutStrip(page: Page): Promise<Locator> {
  const strip = page.getByRole('slider', { name: 'Daily uptime' });
  await expect
    .poll(() =>
      strip.evaluate((el) => {
        const fit = Math.floor((el.getBoundingClientRect().width + 3) / (6 + 3));
        return el.childElementCount - Math.max(14, Math.min(90, fit));
      })
    )
    .toBe(0);
  return strip;
}

for (const theme of THEMES) {
  test(`every kind of day has a shape of its own that stands out, in the ${theme} theme`, async ({ page }) => {
    await seed(page, savedGame({ reviews: HISTORY, packs: PACKS, settings: { theme } }));
    await openQueue(page);
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`));
    const strip = await laidOutStrip(page);
    const bars = strip.locator(':scope > *');
    const total = await bars.count();
    const shapes = new Set<string>();
    await strip.focus();
    for (const [back, name] of DAYS.entries()) {
      // Colours are for the eye. This is what a screen reader says.
      await expect(strip).toHaveAttribute('aria-valuetext', name);
      await expect(strip).toHaveAttribute('aria-valuenow', String(total - back));
      const drawn = await boxes(bars.nth(total - 1 - back).locator(':scope > *').first());
      for (const ground of ['background', 'card']) {
        const under: Rgb = themeColours(theme).get(ground)!;
        const best = Math.max(...drawn.map((b) => contrast(paint(b.edge ?? b.fill, under), under)));
        expect(best, `${name} on ${ground}`).toBeGreaterThanOrEqual(NON_TEXT_MIN);
      }
      shapes.add(shape(drawn));
      await page.keyboard.press('ArrowLeft');
    }
    expect([...shapes]).toHaveLength(DAYS.length);
    // Tab stops at the strip once, not at every day.
    await expect(strip.locator('[tabindex], button, a')).toHaveCount(0);
  });
}

test('a key under the strip says what the shapes mean', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  for (const label of ['Operational', 'Degraded', 'Incident', 'No shift', 'Shift not finished', 'Today, not started']) await expect(text(page, label, true)).toBeVisible();
});

for (const width of [320, 390, 1280]) {
  test(`the page does not jump when the strip has loaded, ${width}px wide`, async ({ page, browser, baseURL }) => {
    const size = { width, height: 900 };
    // Without scripts the page stays as it is before the save has loaded.
    const still = await browser.newContext({ javaScriptEnabled: false, viewport: size, baseURL });
    const before = await still.newPage();
    await before.goto('/');
    const card = (on: typeof page) => text(on, 'Operational', true).locator('xpath=ancestor::*[contains(@class, "rounded-lg")][1]');
    const waiting = (await card(before).boundingBox())!.height;
    await still.close();
    await page.setViewportSize(size);
    await seed(page, savedGame());
    await openQueue(page);
    await laidOutStrip(page);
    const loaded = (await card(page).boundingBox())!.height;
    expect(Math.abs(loaded - waiting), `${waiting}px, then ${loaded}px`).toBeLessThanOrEqual(1);
  });
}

test('the introduction and the error budget use the same shapes', async ({ page }) => {
  const [whole, low, broken] = ['0+10 filled', '4+6 filled', '0+3 filled, 5+5 filled'];
  await seed(page, savedGame({ settings: { onboarded: false } }));
  await page.goto('/welcome');
  await button(page, 'Next').click();
  const sample = text(page, /^Your uptime\. /).locator('xpath=preceding-sibling::*[1]').locator(':scope > *');
  await expect(sample).toHaveCount(30);
  const drawn = new Set<string>();
  for (const bar of await sample.all()) drawn.add(shape(await boxes(bar)));
  expect([...drawn].sort()).toEqual([whole, low, broken].sort());

  // One bad page into a run, one third of the budget is gone.
  const missed = plan.find((p) => p.verdict === 'got-through')!;
  const next = plan.find((p) => p !== missed)!;
  const startedAt = new Date(`${today}T12:00:00Z`).getTime();
  await seed(
    page,
    savedGame({
      reviews: [madeReview(missed.item, 'got-through', { day: today, mode: 'oncall', run: 'run-1', at: startedAt + 1000 })],
      onCall: { run: { id: 'run-1', startedAt, order: [missed.item.id, next.item.id] }, best: null },
    })
  );
  await openQueue(page);
  const budget = page.getByRole('img', { name: 'Error budget: 2 of 3 left' }).filter({ visible: true }).first();
  const slots = budget.locator(':scope > *').first().locator(':scope > *');
  await expect(slots).toHaveCount(3);
  expect(await Promise.all((await slots.all()).map(async (s) => shape(await boxes(s))))).toEqual([whole, whole, broken]);
});
