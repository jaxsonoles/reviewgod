import type { Page } from '@playwright/test';
import type { DiffLine } from '../lib/game/types';
import {
  button,
  caseWith,
  changedLines,
  dayWith,
  decide,
  decisionFor,
  diffLine,
  expect,
  expectReviewing,
  LABEL,
  lineFor,
  lineName,
  madeReview,
  packOf,
  refOf,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

// react-native-web drops accessibilityState and accessibilityHint, and a label on a plain box is not for sure read. These
// tests read what the browser tells a screen reader instead, so they fail if one of them does not get that far.

const item = caseWith(['caught', 'wrong-line']);
const target = lineFor(item, 'wrong-line')!;
const other = lineFor(item, 'caught')!;

const BLOCKS = 'Leaves a blocking comment on this line';
const UNBLOCKS = 'Removes your comment from this line';
const PICK_FIRST = 'Pick a line in the diff first';

const lines = (page: Page, pressed?: boolean) => page.getByRole('button', { name: /^Line \d+, /, pressed });

async function openReview(page: Page): Promise<void> {
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expectReviewing(page, item);
}

test('a line says whether you are blocking it, and what pressing it does', async ({ page }) => {
  await openReview(page);
  const all = await lines(page).count();
  await expect(lines(page, true)).toHaveCount(0);
  await expect(lines(page, false)).toHaveCount(all);
  await expect(diffLine(page, item, target)).toHaveAccessibleDescription(BLOCKS);

  await diffLine(page, item, target).click();
  await expect(lines(page, true)).toHaveCount(1);
  await expect(diffLine(page, item, target).and(lines(page, true))).toHaveAccessibleDescription(UNBLOCKS);
  await expect(diffLine(page, item, other).and(lines(page, false))).toHaveAccessibleDescription(BLOCKS);

  await diffLine(page, item, target).click();
  await expect(lines(page, true)).toHaveCount(0);
  await expect(diffLine(page, item, target)).toHaveAccessibleDescription(BLOCKS);
});

test('all lines share two descriptions, which are never shown or read as text of the page', async ({ page }) => {
  await openReview(page);
  await diffLine(page, item, target).click();
  const used = await lines(page).evaluateAll((all) => [...new Set(all.map((el) => el.getAttribute('aria-describedby')))]);
  expect(used).toHaveLength(2);
  await expect(text(page, BLOCKS)).toHaveCount(0);
  await expect(text(page, UNBLOCKS)).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toContain('comment on this line');
});

// That two diffs, or two buttons, do not share an id is tested in components/common/hint.test.ts. No way through the
// game leads to two diffs with hints at once.
test('no description on a review is missing, and none has a second text with its id', async ({ page }) => {
  await openReview(page);
  const targets = () =>
    page.evaluate(() =>
      [...new Set([...document.querySelectorAll('[aria-describedby]')].flatMap((el) => el.getAttribute('aria-describedby')!.split(' ')))].map((id) =>
        [...document.querySelectorAll(`[id="${id}"]`)].map((el) => el.textContent)
      )
    );
  expect((await targets()).sort()).toEqual([[BLOCKS], [PICK_FIRST]]);
  await diffLine(page, item, target).click();
  expect((await targets()).sort()).toEqual([[BLOCKS], [UNBLOCKS]]);
});

test('the header of a file says whether the file is open', async ({ page }) => {
  await openReview(page);
  const header = (expanded: boolean) =>
    page.getByRole('button', { name: `${item.files[0].path}, `, expanded });
  await expect(header(true)).toBeVisible();
  await header(true).click();
  await expect(header(false)).toBeVisible();
  await expect(header(true)).toHaveCount(0);
  await header(false).click();
  await expect(header(true)).toBeVisible();
});

test('Request changes says why it is off, until a line is picked', async ({ page }) => {
  await openReview(page);
  const request = button(page, 'Request changes');
  await expect(request).toBeDisabled();
  await expect(request).toHaveAccessibleDescription(PICK_FIRST);

  // Tab skips a button that is off. A screen reader still comes to it while reading the page, if the browser keeps it
  // in the tree it hands over.
  const browser = await page.context().newCDPSession(page);
  const { nodes } = await browser.send('Accessibility.getFullAXTree');
  const found = nodes.filter((n) => n.name?.value === 'Request changes' && n.role?.value === 'button');
  expect(found.map((n) => [n.ignored, n.description?.value])).toEqual([[false, PICK_FIRST]]);

  await diffLine(page, item, target).click();
  await expect(request).toBeEnabled();
  await expect(request).toHaveAccessibleDescription('');
});

/** What the browser hands to a screen reader, in reading order. */
async function handedOver(page: Page): Promise<{ role: string; name: string }[]> {
  const browser = await page.context().newCDPSession(page);
  const { nodes } = await browser.send('Accessibility.getFullAXTree');
  await browser.detach();
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const read = (id: string): { role: string; name: string }[] => {
    const node = byId.get(id);
    if (!node) return [];
    const own = node.ignored ? [] : [{ role: String(node.role?.value ?? ''), name: String(node.name?.value ?? '') }];
    // The boxes of the lines of a text, which say it a second time.
    return node.role?.value === 'StaticText' ? own : [...own, ...(node.childIds ?? []).flatMap(read)];
  };
  return read(nodes[0].nodeId);
}
const textsOf = async (page: Page) => (await handedOver(page)).filter((n) => n.role === 'StaticText').map((n) => n.name);

test.describe('the diff after the verdict', () => {
  // Adjacent lines that broke share one marker, under the last of them.
  const several = caseWith(['got-through'], (c) => c.outcome.type !== 'held' && c.answer.length > 1 && c.answer.every((a, i) => a.path === c.answer[0].path && a.line === c.answer[0].line + i));
  const single = caseWith(['caught'], (c) => c.outcome.type !== 'held' && c.answer.length === 1);
  const broke = / that broke/;

  for (const [what, item, verdict] of [
    ['one line that broke', single, 'caught'],
    ['several lines that broke', several, 'got-through'],
  ] as const) {
    test(`tells of each line its number, its kind and its code, for ${what}`, async ({ page }) => {
      await seed(page, savedGame());
      await page.goto(`/review/${item.id}`);
      await expectReviewing(page, item);
      expect((await handedOver(page)).filter((n) => broke.test(n.name))).toEqual([]);

      const decision = decisionFor(item, verdict)!;
      await decide(page, item, decision);
      if (verdict === 'caught' && item.diagnosis) {
        expect((await handedOver(page)).filter((n) => broke.test(n.name))).toEqual([]);
        await page.getByRole('radio').nth(item.diagnosis.correct).click();
        await button(page, 'See what happened').click();
      }
      await expect(page.locator('[id^="dl-o"]').first()).toBeVisible();

      const texts = await textsOf(page);
      const START = /^Line \d+, (?:unchanged|added|removed)(?:, (.*))?:(?: blank)?$/;
      const starts = texts.flatMap((t, i) => (START.test(t) ? [i] : []));
      // Every line on the screen, of the change and of its fix, and each of them once.
      expect(starts).toHaveLength(await page.locator('[id^="dl-"]').count());
      const said = starts.map((at) => {
        const [start, mark] = texts[at].match(START)!;
        const blank = start.endsWith(' blank');
        const place = start.replace(mark ? `, ${mark}` : '', '');
        // Up to the end of the line: its number and sign are out of the tree, so what follows is its code.
        return { mark, starts: (code: string) => (blank ? place === code : `${place} ${texts.slice(at + 1, at + 60).join('').trimStart()}`.startsWith(code)), place };
      });
      const tidy = (name: string) => name.replaceAll('\t', '    ');
      let from = 0;
      for (const ref of changedLines(item)) {
        const name = tidy(lineName(item, ref));
        const at = said.findIndex((s, i) => i >= from && s.starts(name));
        expect(at, name).toBeGreaterThanOrEqual(0);
        from = at + 1;
        const wrong = item.answer.some((a) => a.path === ref.path && a.side === ref.side && a.line === ref.line);
        expect(said[at].mark, name).toBe(!wrong ? undefined : item.answer.length > 1 ? 'one of the lines that broke' : 'the line that broke');
      }
      expect(said.filter((s) => s.mark)).toHaveLength(item.answer.length);
      // Two lines, one of them with a mark, are copied as their code alone.
      const [{ path, side, line }] = item.answer;
      const isAnswer = (l: DiffLine) => (side === 'old' ? l.t === 'del' && l.o === line : l.n === line);
      const { lines } = item.files.find((f) => f.path === path)!.hunks.find((h) => h.lines.some(isAnswer))!;
      const second = Math.max(1, lines.findIndex(isAnswer));
      const two = lines.slice(second - 1, second + 1);
      const rows = two.map((l) => page.locator('[id^="dl-o"]').filter({ hasText: new RegExp(`^${lineName(item, refOf(path, l)).split(':')[0]}[,:]`) }).first());
      const [firstId, lastId] = await Promise.all(rows.map((row) => row.getAttribute('id')));
      const copied = await page.evaluate(([start, end]) => {
        getSelection()!.setBaseAndExtent(document.getElementById(start!)!, 0, document.getElementById(end!)!, document.getElementById(end!)!.childNodes.length);
        return getSelection()!.toString();
      }, [firstId, lastId]);
      expect(copied.split('\n').map((l) => l.trim()).filter(Boolean)).toEqual(two.map((l) => l.s.trim()).filter(Boolean));
    });
  }
});

// Chromium takes both spellings for one, so this reads the style sheets as they are sent.
test('the hidden words, the number and the sign of a line are kept out of a copy in Safari too', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await decide(page, item, decisionFor(item, 'wrong-line')!);
  const parts = {
    words: page.getByText(/^Line \d+, added/).first(),
    number: page.locator('.text-diff-gutter').first(),
    // The file's header has the colour of the sign too, for its count of lines.
    sign: page.locator('.text-diff-add-sign.w-5').first(),
  };
  for (const [name, part] of Object.entries(parts)) {
    await expect(part, name).toBeAttached();
    const rules = await part.evaluate(async (el) => {
      const sheets = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((link) => fetch(link.href).then((r) => r.text()));
      const own = (await Promise.all(sheets)).join('\n').matchAll(/([^{}]+)\{([^{}]*)\}/g);
      return [...own].filter(([, selector]) => /^\.[^\s,>:]*(?:\\:[^\s,>:]*)*$/.test(selector) && el.matches(selector)).map(([, , body]) => body);
    });
    expect(rules.join(';').split(';'), name).toContain('user-select:none');
    expect(rules.join(';').split(';'), name).toContain('-webkit-user-select:none');
  }
});

// A name on an element and the same words in it are both handed over, and a screen reader may read both.
test('nothing but a control says its name and then the same words again', async ({ page }) => {
  test.slow();
  // A screen reader takes these as one thing and reads the name alone.
  const WHOLE = new Set(['button', 'link', 'radio', 'switch', 'checkbox', 'menuitemradio', 'heading', 'textbox', 'RootWebArea']);
  const twice = async () => {
    const browser = await page.context().newCDPSession(page);
    const { nodes } = await browser.send('Accessibility.getFullAXTree');
    await browser.detach();
    const byId = new Map(nodes.map((n) => [n.nodeId, n]));
    const texts = (id: string): string[] => {
      const node = byId.get(id);
      if (!node) return [];
      const own = !node.ignored && node.role?.value === 'StaticText' ? [String(node.name?.value ?? '').trim()] : [];
      return [...own, ...(node.childIds ?? []).flatMap(texts)];
    };
    return nodes
      .filter((n) => !n.ignored && n.name?.value && !WHOLE.has(String(n.role?.value)) && !/^(?:StaticText|InlineTextBox)$/.test(String(n.role?.value)))
      .flatMap((n) => (n.childIds ?? []).flatMap(texts).filter((t) => t.length > 1 && String(n.name!.value).includes(t)).map((t) => `${n.role!.value} "${n.name!.value}" and in it "${t}"`));
  };
  await page.goto('/welcome');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await twice(), 'welcome').toEqual([]);
  const { day, plan } = dayWith(['caught']);
  const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
  await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
  for (const path of ['/', '/practice', '/postmortems', '/you', '/oncall', `/report?day=${day}`, '/licenses', '/about', `/review/${item.id}`]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    // These two have their heading before the save is read, and the grey boxes in its place are not marked as busy.
    if (path === '/you') await expect(page.getByRole('listitem').first()).toBeVisible();
    if (path.startsWith('/report')) await expect(button(page, 'Share')).toBeVisible();
    expect(await twice(), path).toEqual([]);
  }
  await decide(page, item, decisionFor(item, 'wrong-line')!);
  await expect(page.locator('[id^="dl-o"]').first()).toBeVisible();
  expect(await twice(), 'outcome').toEqual([]);
});

test('the introduction says which step of how many this is', async ({ page }) => {
  await page.goto('/welcome');
  for (const step of [1, 2, 3, 4]) {
    await expect(text(page, `${step} of 4`, true)).toBeVisible();
    expect(await handedOver(page)).toContainEqual({ role: 'image', name: `Step ${step} of 4` });
    if (step < 4) await button(page, 'Next').click();
  }
});

test('no screen has a label on a box without a role', async ({ page }) => {
  test.slow();
  const lost = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[aria-label], [aria-labelledby]')]
        .filter((el) => !el.getAttribute('role') && /^(?:div|span|p)$/i.test(el.tagName))
        .map((el) => el.outerHTML.slice(0, 120))
    );
  for (const path of ['/welcome', '/tutorial']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await lost(), path).toEqual([]);
  }
  await seed(page, savedGame());
  for (const path of ['/', '/practice', '/postmortems', '/you', '/oncall', '/about', '/licenses', '/report', `/review/${item.id}`]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await lost(), path).toEqual([]);
  }
  await decide(page, item, decisionFor(item, 'wrong-line')!);
  await expect(page.locator('[id^="dl-o"]').first()).toBeVisible();
  expect(await lost(), 'outcome').toEqual([]);
});

test.describe('the report of a finished shift', () => {
  const { day, plan } = dayWith(['caught']);
  test.use({ day });

  test('Share says that its text gives no answers away', async ({ page }) => {
    const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
    await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
    await page.goto('/report');
    await expect(button(page, 'Share')).toHaveAccessibleDescription('Copies a summary without spoilers');
  });

  test('the card and the points are told in words', async ({ page }) => {
    const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
    await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
    await page.goto('/report');
    await expect(button(page, 'Share')).toBeVisible();
    const said = await handedOver(page);
    expect(said).toContainEqual({ role: 'image', name: plan.map((p, i) => `Pull request ${i + 1}: ${LABEL[p.verdict]}`).join(', ') });
    const total = reviews.reduce((n, r) => n + r.points, 0);
    expect(said.filter((n) => n.role === 'StaticText' && n.name.includes('points this shift')).map((n) => n.name)).toEqual([`${total} points this shift`]);
    // Not the number that counts up as well, wherever it stands.
    expect(said.filter((n) => [String(total), total.toLocaleString('en-US')].includes(n.name))).toEqual([]);
  });
});
