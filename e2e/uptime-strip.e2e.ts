import type { Locator } from '@playwright/test';
import { addDays } from '../lib/game/daily';
import type { Verdict } from '../lib/game/scoring';
import { contrast, NON_TEXT_MIN, paint, THEMES, type Rgb, type Rgba } from '../components/test-contrast';
import { button, caseWith, dayWith, decisionFor, expect, madeReview, openQueue, packOf, savedGame, seed, test, text } from './helpers';

const { day, plan } = dayWith(['got-through', 'got-through', 'false-alarm']);
// Three days on, so the days of the strip are past.
const today = addDays(day, 3);
test.use({ day: today });

interface Box {
  top: number;
  height: number;
  fill: Rgba;
  edge: Rgba | null;
}

/** The painted boxes of a bar, by where they are in it. */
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
    return [...el.querySelectorAll('*')].flatMap((part) => {
      const s = getComputedStyle(part);
      const fill = rgba(s.backgroundColor);
      const edge = parseFloat(s.borderTopWidth) > 0 ? rgba(s.borderTopColor) : null;
      if (fill[3] === 0 && !edge) return [];
      const r = part.getBoundingClientRect();
      const part10 = (n: number) => Math.round((n / area.height) * 10) / 10;
      return [{ top: part10(r.top - area.top), height: part10(r.height), fill, edge }];
    });
  });

/** The shape of a bar with every colour left out. */
const shape = (of: Box[]) => of.map((b) => `${b.top}+${b.height}${b.edge ? ' outlined' : ''}${b.fill[3] > 0 ? ' filled' : ''}`).join(', ');

const strongest = (of: Box[], page: Rgb) =>
  Math.max(...of.map((b) => contrast(paint(b.edge ?? b.fill, page), page)));

for (const theme of THEMES) {
  test(`every kind of day has its own shape, a key and a name, in the ${theme} theme`, async ({ page }) => {
    const other = dayWith(['false-alarm']);
    const good = caseWith(['clean-approve']);
    // A finished shift of each kind and one that was left half way, each on a day of its own.
    const on = (d: string, verdict: Verdict | null) => plan.map((p) => {
      const v = verdict && decisionFor(p.item, verdict) ? verdict : p.item.kind === 'bug' ? 'caught' : 'clean-approve';
      return madeReview(p.item, v, { day: d });
    });
    const incident = plan.map((p) => madeReview(p.item, p.verdict, { day }));
    const packs = [packOf(day), { ...packOf(day), day: addDays(day, 1) }, { ...packOf(day), day: addDays(day, 2) }, { ...packOf(day), day: addDays(day, -1) }];
    const degraded = on(addDays(day, 1), null).map((r, i) => (i === 0 ? { ...r, verdict: 'wrong-line' as const } : r));
    const reviews = [...on(addDays(day, -1), null).slice(0, 2), ...incident, ...degraded, ...on(addDays(day, 2), null)];
    expect(other && good).toBeTruthy();
    await seed(page, savedGame({ reviews, packs, settings: { theme } }));
    await openQueue(page);

    const strip = page.getByRole('slider', { name: 'Daily uptime' });
    const bars = strip.locator(':scope > *');
    const total = await bars.count();
    const paper: Rgb = theme === 'light' ? [255, 255, 255] : [0x0e, 0x11, 0x15];
    const card: Rgb = theme === 'light' ? [255, 255, 255] : [0x14, 0x18, 0x1e];
    const seen = new Map<string, string>();
    // From today back. The first bar, today's, is picked and a little taller, so it is measured once another one is.
    await strip.focus();
    for (const [back, name] of [/not|no shift reviewed/, /operational, 5 of 5/, /degraded, 4 of 5/, /incident, /, /shift not finished, 2 of 2/, /no shift reviewed/].entries()) {
      await expect(strip).toHaveAttribute('aria-valuetext', name);
      await expect(strip).toHaveAttribute('aria-valuenow', String(total - back));
      await page.keyboard.press('ArrowLeft');
      const drawn = await boxes(bars.nth(total - 1 - back).locator(':scope > *').first());
      expect(strongest(drawn, paper), String(name)).toBeGreaterThanOrEqual(NON_TEXT_MIN);
      expect(strongest(drawn, card), String(name)).toBeGreaterThanOrEqual(NON_TEXT_MIN);
      seen.set(shape(drawn), String(name));
    }
    // Not started today, operational, degraded, incident, not finished, no shift.
    expect([...seen.keys()]).toHaveLength(6);
    for (const label of ['Operational', 'Degraded', 'Incident', 'No shift', 'Shift not finished']) await expect(text(page, label, true).first()).toBeVisible();
    // One stop for the whole strip.
    await expect(strip.locator('[tabindex], button, a')).toHaveCount(0);
  });
}

test('the introduction and the error budget use the same shapes', async ({ page }) => {
  await seed(page, savedGame({ settings: { onboarded: false } }));
  await page.goto('/welcome');
  await button(page, 'Next').click();
  const sample = text(page, /^Your uptime\. /).locator('xpath=preceding-sibling::*[1]').locator(':scope > *');
  const drawn = new Set<string>();
  for (const bar of await sample.all()) drawn.add(shape(await boxes(bar)));
  expect([...drawn].sort()).toEqual(['0+1 filled', '0+0.3 filled, 0.5+0.5 filled', '0.4+0.6 filled'].sort());
});
