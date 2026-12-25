import type { Locator, Page } from '@playwright/test';
import { contrast, NON_TEXT_MIN, paint, THEMES, type Rgb, type Rgba, type Theme } from '../components/test-contrast';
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
  /** true for what a script can focus and Tab cannot. A scroll area that Tab reaches is not one. */
  scripted: boolean;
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
      // The browser has scrolled to the control, so all of the ring should be in sight, if it fits.
      const wide = box.right - box.left > view.right - view.left;
      const high = box.bottom - box.top > view.bottom - view.top;
      if (!wide && box.left < view.left - 0.5) cut = 'left';
      else if (!high && box.top < view.top - 0.5) cut = 'top';
      else if (!wide && box.right > view.right + 0.5) cut = 'right';
      else if (!high && box.bottom > view.bottom + 0.5) cut = 'bottom';
      box = { left: Math.max(box.left, view.left), top: Math.max(box.top, view.top), right: Math.min(box.right, view.right), bottom: Math.min(box.bottom, view.bottom) };
    }
    const name = (el.getAttribute('aria-label') ?? (el.innerText.trim() || el.tagName)).replace(/\s+/g, ' ').slice(0, 60);
    return { name, scripted: el.getAttribute('tabindex') === '-1', keyboard: el.matches(':focus-visible'), outline: { style: style.outlineStyle, width, offset, colour }, under, cut };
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

/**
 * The exceptions. A script moves the focus to these texts, so that a screen reader goes on from there. Tab never stops
 * at them and they cannot be pressed, so they show no ring. Anything else without a ring is a mistake.
 */
const QUIET = {
  title: plainTitle(item.title),
  hint: item.hint,
  question: item.diagnosis!.question,
  verdict: HEADLINE.caught,
};

/** Goes once around the page with Tab, checks the ring of every stop, and returns their names. */
async function checkRingsIn(page: Page, theme: Theme, quiet: string[]): Promise<string[]> {
  // Or the test would check the other theme twice.
  await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`));
  const silent = quiet.map((name) => name.replace(/\s+/g, ' ').slice(0, 60));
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
    } else if (stop.scripted && silent.includes(stop.name)) {
      // One of the exceptions.
    } else if (i === 0 && !stop.keyboard) {
      // Still on what the test clicked last. Tab comes by here again at the end.
      await startOver();
    } else {
      names.push(stop.name);
      const wrong = problem(stop);
      if (wrong) problems.push(`${stop.name}: ${wrong}`);
    }
    await page.keyboard.press('Tab');
  }
  expect.soft(problems, `focus rings on ${page.url()}`).toEqual([]);
  return names;
}

/** Waits until an open dialog has taken the focus, which it does a moment after it is in sight. */
const expectFocusInside = (dialog: Locator) => expect(dialog.locator(':focus')).toHaveCount(1);

/** One of the exceptions has the focus, and shows no ring. */
async function expectQuietFocus(page: Page, name: string, level?: number): Promise<void> {
  const target = level ? heading(page, name, level) : text(page, name, true);
  await expect(target).toBeFocused();
  await expect(target).toHaveAttribute('tabindex', '-1');
  await expect(target).toHaveCSS('outline-style', 'none');
}

for (const theme of THEMES) {
  test.describe(`in the ${theme} theme`, () => {
    test.slow();
    // The system has the other theme. So the page has this one only once its scripts run and the save has loaded, and
    // to wait for the theme is to wait for that.
    test.beforeEach(({ page }) => page.emulateMedia({ colorScheme: theme === 'light' ? 'dark' : 'light' }));
    const save = (state: Parameters<typeof savedGame>[0] = {}) => savedGame({ ...state, settings: { theme, ...state?.settings } });
    const played = () => save({ reviews: shift, shift: packOf(day), packs: [packOf(day)] });
    const checkRings = (page: Page, quiet: string[] = Object.values(QUIET)) => checkRingsIn(page, theme, quiet);
    const expectTheme = (page: Page) => expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`));

    test('the focus shows on every stop of the introduction and the tutorial', async ({ page }) => {
      await seed(page, save({ settings: { onboarded: false } }));
      await page.goto('/welcome');
      await expectTheme(page);
      expect(await checkRings(page)).toEqual(['Skip to content', 'Skip', 'Next']);
      for (const step of [2, 3, 4]) {
        await button(page, 'Next').click();
        await expect(text(page, `${step} of 4`, true)).toBeVisible();
        expect(await checkRings(page)).toContain('Back');
      }
      await page.goto('/tutorial');
      await expectTheme(page);
      await expect(button(page, 'Next')).toBeVisible();
      const title = (await page.getByRole('heading', { level: 1 }).first().innerText()).trim();
      expect(await checkRings(page, [title])).toEqual(expect.arrayContaining(['Skip the tutorial', 'Next']));
    });

    test('the focus shows on every stop of the main screens', async ({ page, errors }) => {
      errors.allow(/404 .*no-such-page/);
      await seed(page, save());
      await openQueue(page);
      await expectTheme(page);
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Queue', 'Daily uptime', 'Start review', 'Take the pager', 'How it works']));
      await page.goto('/report');
      await expect(text(page, 'No report for this day')).toBeVisible();
      expect(await checkRings(page)).toContain('Go to the queue');
      await seed(page, played());
      await openQueue(page);
      const names = await checkRings(page);
      expect(names.filter((n) => n.startsWith('Pull request '))).toHaveLength(plan.length);
      expect(names).toContainEqual(expect.stringMatching(/^Open the shift report for /));
      for (const [path, stop] of [
        ['/practice', 'Next unreviewed case'],
        ['/postmortems', plainTitle(item.title).slice(0, 20)],
        ['/you', 'Dark theme'],
        // It has no control in it, so the browser lets Tab stop at the scroll area.
        ['/about', 'How cases are made'],
        ['/licenses', 'Back to You'],
        ['/no-such-page', 'queue'],
      ]) {
        await page.goto(path);
        await expectTheme(page);
        await expect(page.getByRole('button').or(page.getByRole('link', { name: item.repo })).filter({ visible: true }).first()).toBeVisible();
        expect((await checkRings(page)).join('\n'), path).toContain(stop);
      }
      // A window as narrow as a phone has the navigation at the bottom instead of in the sidebar.
      await page.setViewportSize({ width: 420, height: 800 });
      await openQueue(page);
      await expect(page.getByRole('navigation').getByRole('link', { name: 'Queue', exact: true })).toBeVisible();
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Queue', 'Practice', 'Post-mortems', 'You']));
    });

    test('the focus shows on every stop of a review, from the diff to the report', async ({ page }) => {
      if (decision.type !== 'request-changes') throw new Error('Expected a line to block');
      await seed(page, save());
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      await expectTheme(page);
      await expectQuietFocus(page, QUIET.title, 1);
      await button(page, 'Ask a teammate').click();
      await expectQuietFocus(page, QUIET.hint);
      await diffLine(page, item, decision.at).click();
      await expect(button(page, 'Pick another line')).toBeVisible();
      const stops = await checkRings(page);
      // The panel with the title has no control left once the hint is there, so Tab stops at the panel.
      expect(stops).toContainEqual(expect.stringContaining(QUIET.title.slice(0, 20)));
      expect(stops).toEqual(expect.arrayContaining(['Approve', 'Request changes', 'Wrap long lines', 'Comment for the author, optional', 'Pick another line']));

      await button(page, 'Request changes').click();
      await expectQuietFocus(page, QUIET.question, 1);
      expect((await checkRings(page)).length).toBeGreaterThanOrEqual(item.diagnosis!.options.length);
      await page.getByRole('radio', { name: item.diagnosis!.options[item.diagnosis!.correct] }).click();
      await expect(button(page, 'See what happened')).toBeVisible();
      expect(await checkRings(page)).toContain('See what happened');
      await button(page, 'See what happened').click();
      await expectQuietFocus(page, QUIET.verdict, 1);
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
      const first = page.getByRole('heading', { level: 1 }).filter({ visible: true });
      await expect(first).toBeFocused();
      const title = (await first.innerText()).trim();
      expect(await checkRings(page, [title])).toContain('Approve');
    });

    test('the focus shows in menus, dialogs and notices', async ({ page }) => {
      await seed(page, save());
      await page.goto('/practice');
      await expectTheme(page);
      await page.getByRole('button', { name: /^Repository: / }).focus();
      await page.keyboard.press('Enter');
      const items = page.getByRole('menuitemradio');
      await expect(items.first()).toBeFocused();
      for (const at of [1, 2]) {
        await page.keyboard.press('ArrowDown');
        // The menu moves the focus in a timer after the key. Until then the item before still has it.
        await expect(items.nth(at)).toBeFocused();
        const stop = await look(page);
        expect(stop === null || stop === 'again' ? `nothing new at ${at}` : problem(stop)).toBeNull();
      }
      await page.keyboard.press('Escape');

      await page.goto('/you');
      await expectTheme(page);
      await button(page, 'Reset').focus();
      await page.keyboard.press('Enter');
      await expectFocusInside(page.getByRole('alertdialog'));
      expect((await checkRings(page)).sort()).toEqual(['Keep my progress', 'Reset everything']);

      await page.goto('/licenses');
      await expectTheme(page);
      await page.getByRole('button', { name: /^View the / }).first().focus();
      await page.keyboard.press('Enter');
      await expectFocusInside(page.getByRole('dialog'));
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Licence text', 'Open the original', 'Close']));
    });

    test('the focus shows on the notices about a save and about a medal', async ({ page, errors }) => {
      errors.allow(/.*/);
      // A damaged save has no theme, so the game follows the system.
      await page.emulateMedia({ colorScheme: theme });
      await seed(page, '{ damaged');
      await page.goto('/about');
      await expect(button(page, 'Start a new save')).toBeVisible();
      expect(await checkRings(page)).toEqual(expect.arrayContaining(['Start a new save', 'Dismiss']));

      const old = caseWith(['caught'], (c) => c.outcome.type !== 'held' && c.outcome.daysLive > 366);
      await seed(page, save());
      await page.goto(`/review/${old.id}`);
      await play(page, { item: old, verdict: 'caught', decision: decisionFor(old, 'caught')! });
      await expect(page.getByRole('link', { name: /^Commendation earned: / })).toBeVisible();
      // It goes away by itself after 6.5 s, but not before the test is done. A second ahead, as in focus.e2e.ts:
      // a step of 50 ms was already in the past on a slow run.
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
      await expectQuietFocus(page, QUIET.verdict, 1);
      expect(await checkRings(page)).toContainEqual(expect.stringMatching(/^Commendation earned: /));
    });

    test('the focus shows on the main part after a skip, and on the title of a screen the keyboard opened', async ({ page }) => {
      await seed(page, save());
      await openQueue(page);
      await expectTheme(page);
      const shown = async () => {
        const stop = await look(page);
        return stop === null || stop === 'again' ? 'nothing new has the focus' : problem(stop);
      };
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('main')).toBeFocused();
      expect(await shown()).toBeNull();
      await page.getByRole('navigation').getByRole('link', { name: 'You', exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(heading(page, 'Performance review', 1)).toBeFocused();
      expect(await shown()).toBeNull();
      await page.getByRole('link', { name: /^How cases are made/ }).focus();
      await page.keyboard.press('Enter');
      await expect(heading(page, 'How cases are made', 1)).toBeFocused();
      expect(await shown()).toBeNull();
    });

    test('j and k show the line they are on', async ({ page }) => {
      await seed(page, save());
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      await expectTheme(page);
      // The page listens to its keys from the moment it moves the focus.
      await expectQuietFocus(page, QUIET.title, 1);
      await page.keyboard.press('j');
      const frame = page.locator('[id^="dl-"] > div').filter({ visible: true }).and(page.locator('.border-ring'));
      await expect(frame).toHaveCount(1);
      await expect(frame).toHaveCSS('border-top-style', 'solid');
      await expect(frame).toHaveCSS('border-top-width', '2px');
    });

    test('Wrap has another edge while it is on', async ({ page }) => {
      await seed(page, save());
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      await expectTheme(page);
      const wrap = button(page, 'Wrap long lines');
      const edge = () =>
        wrap.evaluate((el) => {
          el.getAnimations().forEach((a) => a.finish());
          const { borderTopColor, borderTopWidth, borderTopStyle } = getComputedStyle(el);
          return { colour: borderTopColor.match(/[\d.]+/g)!.slice(0, 3).map(Number) as unknown as Rgb, line: `${borderTopWidth} ${borderTopStyle}` };
        });
      await expect(wrap).toHaveAttribute('aria-pressed', 'false');
      const off = await edge();
      await wrap.click();
      await expect(wrap).toHaveAttribute('aria-pressed', 'true');
      const on = await edge();
      expect([on.line, off.line]).toEqual(['1px solid', '1px solid']);
      expect(contrast(on.colour, off.colour)).toBeGreaterThanOrEqual(NON_TEXT_MIN);
    });

    test('the theme that has the focus does not look like the chosen one', async ({ page }) => {
      await seed(page, save());
      await page.goto('/you');
      const chosen = page.getByRole('radio', { name: `${theme === 'light' ? 'Light' : 'Dark'} theme` });
      const other = page.getByRole('radio', { name: 'System theme' });
      await expect(chosen).toBeChecked();
      await expectTheme(page);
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

test('a menu shows the ring for the keyboard, not for the mouse', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/practice');
  await page.getByRole('button', { name: /^Repository: / }).click();
  const items = page.getByRole('menuitemradio');
  for (const at of [1, 2]) {
    await items.nth(at).hover();
    await expect(items.nth(at)).toBeFocused();
    await expect(items.nth(at)).toHaveCSS('outline-style', 'none');
  }
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(3)).toBeFocused();
  await expect(items.nth(3)).toHaveCSS('outline-style', 'solid');
  // The mouse goes away, and the keyboard goes on from the menu itself.
  await items.nth(1).hover();
  await page.mouse.move(5, 5);
  await page.keyboard.press('ArrowDown');
  await expect(items.first()).toBeFocused();
  await expect(items.first()).toHaveCSS('outline-style', 'solid');
  // A finger that scrolls the list is not a mouse: it moves no focus, so the ring stays.
  await items.nth(2).dispatchEvent('pointermove', { pointerType: 'touch', bubbles: true });
  await expect(items.first()).toBeFocused();
  await expect(items.first()).toHaveCSS('outline-style', 'solid');
  // What the menu's box has while the mouse is in use.
  const ringsOff = page.locator('[class*="menuitem]]:outline-none"]');
  // A menu that was closed with the mouse starts again without it. A screen reader or a voice command opens a menu
  // with no key press, and its items must show the ring then.
  await items.nth(1).hover();
  await expect(items.nth(1)).toHaveCSS('outline-style', 'none');
  await expect(ringsOff).toHaveCount(1);
  await items.nth(1).click();
  await expect(page.getByRole('menu')).toBeHidden();
  await page.getByRole('button', { name: /^Repository: / }).click();
  await expect(items.first()).toBeVisible();
  await expect(ringsOff).toHaveCount(0);
});
