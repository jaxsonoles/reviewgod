import type { Page } from '@playwright/test';
import { contrast, NON_TEXT_MIN, paint, THEMES, type Rgb, type Rgba } from '../components/test-contrast';
import {
  button,
  caseWith,
  dayWith,
  decide,
  decisionFor,
  diffLine,
  expect,
  expectReviewing,
  heading,
  HEADLINE,
  madeReview,
  openQueue,
  packOf,
  plainTitle,
  play,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

// Tabs through every screen and reads what shows the focus from the page itself, as the browser drew it.

test.skip(({ isMobile }) => isMobile, 'Phones have no keyboard to play with');

const { day, plan } = dayWith(['caught'], ([first]) => first.verdict === 'caught' && first.item.diagnosis !== null);
test.use({ day });
const { item, decision } = plan[0];
const shift = plan.map((p) => madeReview(p.item, p.verdict, { day }));

interface Stop {
  name: string;
  /** false for a text that only a script can focus */
  tab: boolean;
  /** false after a click, when browsers show no focus on purpose */
  keyboard: boolean;
  outline: { style: string; width: number; offset: number; colour: Rgba };
  /** the colours under the ring, from the bottom up */
  under: Rgba[];
  /** the side on which a box around it cuts the ring off */
  cut: string | null;
}

/** What has the focus and how it shows, 'again' if it was looked at before, or null if nothing has the focus. */
function look(page: Page): Promise<Stop | 'again' | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const seen = ((window as unknown as { seen?: WeakSet<Element> }).seen ??= new WeakSet());
    if (seen.has(el)) return 'again' as const;
    seen.add(el);
    // Buttons and dialogs fade in. What counts is where that ends.
    for (let p: HTMLElement | null = el; p; p = p.parentElement)
      for (const a of p.getAnimations()) if (Number.isFinite(a.effect?.getComputedTiming().endTime)) a.finish();

    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgba = (colour: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255] as [number, number, number, number];
    };

    const style = getComputedStyle(el);
    const width = parseFloat(style.outlineWidth);
    const offset = parseFloat(style.outlineOffset);
    const colour = rgba(style.outlineColor);
    const under: [number, number, number, number][] = [];
    // A ring inside the edge is on the control itself, one outside is on what the control is on.
    for (let p = offset < 0 ? el : el.parentElement; p; p = p.parentElement) under.unshift(rgba(getComputedStyle(p).backgroundColor));
    for (let p: HTMLElement | null = el; p; p = p.parentElement) colour[3] *= Number(getComputedStyle(p).opacity);

    const reach = Math.max(0, offset + width);
    const own = el.getBoundingClientRect();
    let box = { left: own.left - reach, top: own.top - reach, right: own.right + reach, bottom: own.bottom + reach };
    let cut: string | null = null;
    for (let p = el.parentElement; p && !cut; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const r = p.getBoundingClientRect();
      const view = { left: r.left + p.clientLeft, top: r.top + p.clientTop, right: r.left + p.clientLeft + p.clientWidth, bottom: r.top + p.clientTop + p.clientHeight };
      // What is scrolled out of sight can be scrolled back. What sticks out of the content cannot.
      const all = { left: view.left - p.scrollLeft, top: view.top - p.scrollTop, right: view.left - p.scrollLeft + p.scrollWidth, bottom: view.top - p.scrollTop + p.scrollHeight };
      if (box.left < all.left - 0.5) cut = 'left';
      else if (box.top < all.top - 0.5) cut = 'top';
      else if (box.right > all.right + 0.5) cut = 'right';
      else if (box.bottom > all.bottom + 0.5) cut = 'bottom';
      box = { left: Math.max(box.left, view.left), top: Math.max(box.top, view.top), right: Math.min(box.right, view.right), bottom: Math.min(box.bottom, view.bottom) };
    }
    const name = (el.getAttribute('aria-label') ?? (el.innerText.trim() || el.tagName)).replace(/\s+/g, ' ').slice(0, 60);
    return { name, tab: el.tabIndex >= 0, keyboard: el.matches(':focus-visible'), outline: { style: style.outlineStyle, width, offset, colour }, under, cut };
  });
}

/** Why the focus does not show well on this stop, or null if it does. */
function problem({ outline, under, cut }: Stop): string | null {
  const { style, width, offset, colour } = outline;
  if (style === 'none' || width < 2) return `no ring: ${style} ${width}px`;
  if (offset < 0 ? offset > -width : offset < 2) return `the ring touches the edge: ${offset}px`;
  if (cut) return `the ring is cut off on the ${cut}`;
  const ground = under.reduce<Rgb>((below, layer) => paint(layer, below), [255, 255, 255]);
  const ratio = contrast(paint(colour, ground), ground);
  return ratio < NON_TEXT_MIN ? `the ring has only ${ratio.toFixed(2)}:1 on rgb(${ground.map(Math.round)})` : null;
}

/** Goes once around the page with Tab, checks the ring of every stop, and returns their names. */
async function checkRings(page: Page): Promise<string[]> {
  const names: string[] = [];
  const problems: string[] = [];
  let nowhere = 0;
  const startOver = () => page.evaluate(() => Object.assign(window, { seen: new WeakSet() }));
  await startOver();
  for (let i = 0; i < 300; i++) {
    const stop = await look(page);
    if (stop === 'again') break;
    if (stop === null) {
      // The end of the page. Tab starts over from here.
      if (++nowhere > 2) break;
    } else if (i === 0 && !stop.keyboard) {
      // Still on what the test clicked last. Tab comes by here again at the end.
      await startOver();
    } else if (stop.tab) {
      names.push(stop.name);
      const wrong = problem(stop);
      if (wrong) problems.push(`${stop.name}: ${wrong}`);
    }
    await page.keyboard.press('Tab');
  }
  expect.soft(problems, `focus rings on ${page.url()}`).toEqual([]);
  return names;
}

/**
 * The exception. A script moves the focus to these texts, so that a screen reader goes on from there. Tab never stops
 * at them and they cannot be pressed, so they show no ring.
 */
async function expectQuietFocus(page: Page, name: string, level?: number): Promise<void> {
  const target = level ? heading(page, name, level) : text(page, name, true);
  await expect(target).toBeFocused();
  await expect(target).toHaveAttribute('tabindex', '-1');
  await expect(target).toHaveCSS('outline-style', 'none');
}

for (const theme of THEMES) {
  test.describe(`in the ${theme} theme`, () => {
    test.slow();
    const save = (state: Parameters<typeof savedGame>[0] = {}) => savedGame({ ...state, settings: { theme, ...state?.settings } });
    const played = () => save({ reviews: shift, shift: packOf(day), packs: [packOf(day)] });
    /** The page has the theme of the save, or the test would check the other one twice. */
    const expectTheme = (page: Page) => expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`));

    test('the focus shows on every stop of the introduction and the tutorial', async ({ page }) => {
      await seed(page, save({ settings: { onboarded: false } }));
      await page.goto('/welcome');
      await expectTheme(page);
      expect(await checkRings(page)).toEqual(['Skip', 'Next']);
      await button(page, 'Next').click();
      expect(await checkRings(page)).toContain('Back');
      await page.goto('/tutorial');
      await expect(button(page, 'Next')).toBeVisible();
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Skip the tutorial', 'Next']));
    });

    test('the focus shows on every stop of the main screens', async ({ page, errors }) => {
      errors.allow(/404 .*no-such-page/);
      await seed(page, save());
      await openQueue(page);
      await expectTheme(page);
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Queue', 'Daily uptime', 'Start review', 'Take the pager', 'How it works']));
      await seed(page, played());
      await openQueue(page);
      const names = await checkRings(page);
      expect(names.filter((n) => n.startsWith('Pull request '))).toHaveLength(plan.length);
      expect(names).toContainEqual(expect.stringMatching(/^Open the shift report for /));
      for (const [path, stop] of [
        ['/practice', 'Next unreviewed case'],
        ['/postmortems', plainTitle(item.title).slice(0, 20)],
        ['/you', 'Dark theme'],
        ['/about', 'Back to You'],
        ['/licenses', 'Back to You'],
        ['/no-such-page', 'queue'],
      ]) {
        await page.goto(path);
        await expect(page.getByRole('button').or(page.getByRole('link', { name: item.repo })).filter({ visible: true }).first()).toBeVisible();
        expect((await checkRings(page)).join('\n'), path).toContain(stop);
      }
      // A window as narrow as a phone has tabs instead of the sidebar.
      await page.setViewportSize({ width: 420, height: 800 });
      await openQueue(page);
      await expect(page.getByRole('tab', { name: 'Queue' })).toBeVisible();
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Queue', 'Practice', 'Post-mortems', 'You']));
    });

    test('the focus shows on every stop of a review, from the diff to the report', async ({ page }) => {
      if (decision.type !== 'request-changes') throw new Error('Expected a line to block');
      await seed(page, save());
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      await expectTheme(page);
      await expectQuietFocus(page, plainTitle(item.title), 1);
      await button(page, 'Ask a teammate').click();
      await expectQuietFocus(page, item.hint);
      await diffLine(page, item, decision.at).click();
      const stops = await checkRings(page);
      expect(stops).toEqual(expect.arrayContaining(['Approve', 'Request changes', 'Wrap long lines', 'Comment for the author, optional', 'Pick another line']));

      await button(page, 'Request changes').click();
      await expectQuietFocus(page, item.diagnosis!.question, 2);
      expect((await checkRings(page)).length).toBeGreaterThanOrEqual(item.diagnosis!.options.length);
      await page.getByRole('radio', { name: item.diagnosis!.options[item.diagnosis!.correct] }).click();
      expect(await checkRings(page)).toContain('See what happened');
      await button(page, 'See what happened').click();
      await expectQuietFocus(page, HEADLINE.caught, 1);
      expect((await checkRings(page)).length).toBeGreaterThan(2);

      await seed(page, played());
      await page.goto(`/report?day=${day}`);
      await expect(text(page, 'Shift complete')).toBeVisible();
      expect((await checkRings(page)).length).toBeGreaterThan(2);
    });

    test('the focus shows on every stop of On Call', async ({ page }) => {
      await seed(page, played());
      await page.goto('/oncall');
      await expect(button(page, 'Take the pager')).toBeVisible();
      await expectTheme(page);
      expect((await checkRings(page)).length).toBeGreaterThan(1);
      await button(page, 'Take the pager').click();
      await expect(button(page, 'Approve')).toBeVisible();
      expect(await checkRings(page)).toContain('Approve');
    });

    test('the focus shows in menus, dialogs and notices', async ({ page }) => {
      await seed(page, save());
      await page.goto('/practice');
      await page.getByRole('button', { name: /^Repository: / }).focus();
      await page.keyboard.press('Enter');
      const items = page.getByRole('menuitemradio');
      await expect(items.first()).toBeVisible();
      for (const at of [0, 1]) {
        await page.keyboard.press('ArrowDown');
        await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('menuitemradio');
        const stop = await look(page);
        expect(stop === null || stop === 'again' ? `nothing new at ${at}` : problem(stop)).toBeNull();
      }
      await page.keyboard.press('Escape');

      await page.goto('/you');
      await expectTheme(page);
      await button(page, 'Reset').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('alertdialog')).toBeVisible();
      expect((await checkRings(page)).sort()).toEqual(['Keep my progress', 'Reset everything']);

      await page.goto('/licenses');
      await page.getByRole('button', { name: /^View the / }).first().focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Open the original', 'Close']));
    });

    test('the focus shows on the notices about a save and about a medal', async ({ page, errors }) => {
      errors.allow(/.*/);
      await seed(page, '{ damaged');
      await page.goto('/about');
      await expect(button(page, 'Start a new save')).toBeVisible();
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Start a new save', 'Dismiss']));

      const old = caseWith(['caught'], (c) => c.outcome.type !== 'held' && c.outcome.daysLive > 366);
      await seed(page, save());
      await page.goto(`/review/${old.id}`);
      await play(page, { item: old, verdict: 'caught', decision: decisionFor(old, 'caught')! });
      await expect(page.getByRole('link', { name: /^Commendation earned: / })).toBeVisible();
      // It goes away by itself, but not before the test is done.
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50);
      expect(await checkRings(page)).toContainEqual(expect.stringMatching(/^Commendation earned: /));
    });

    test('j and k show the line they are on', async ({ page }) => {
      await seed(page, save());
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      await page.keyboard.press('j');
      const frame = page.locator('[id^="dl-"] > div').filter({ visible: true }).and(page.locator('.border-ring'));
      await expect(frame).toHaveCount(1);
      await expect(frame).toHaveCSS('border-top-style', 'solid');
      await expect(frame).toHaveCSS('border-top-width', '2px');
    });

    test('the theme that has the focus does not look like the chosen one', async ({ page }) => {
      await seed(page, save());
      await page.goto('/you');
      const chosen = page.getByRole('radio', { name: `${theme === 'light' ? 'Light' : 'Dark'} theme` });
      const other = page.getByRole('radio', { name: 'System theme' });
      await expect(chosen).toBeChecked();
      const fill = (of: typeof chosen) => of.evaluate((el) => getComputedStyle(el).backgroundColor);
      const plain = await fill(other);
      await button(page, 'Queue').or(page.getByRole('link', { name: 'Queue' })).first().focus();
      for (let i = 0; i < 40 && !(await other.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
      await expect(other).toBeFocused();
      await expect(other).toHaveCSS('outline-style', 'solid');
      await expect(chosen).toHaveCSS('outline-style', 'none');
      expect(await fill(other)).toBe(plain);
      expect(await fill(chosen)).not.toBe(plain);
    });
  });
}
