import type { GameCase } from '@/lib/game/types';
import { CASES, CATEGORY_LABELS, TUTORIAL_CASE_ID } from '../lib/game/cases';
import { addDays, dailyCases } from '../lib/game/daily';
import { button, dayWith, expect, expectReviewing, goTo, madeReview, openQueue, plainTitle, row, savedGame, seed, test, text } from './helpers';

// Honesty rule: nothing before the verdict may tell a bug from a clean change.

const cases = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID);
const pick = (of: string, test: (c: GameCase) => boolean) => ({ of, item: cases.find(test) });

/** The kinds of change that used to stand out, next to an ordinary clean one. */
const SAMPLE = [
  pick('a clean change', (c) => c.kind === 'clean'),
  pick('an ordinary bug', (c) => c.kind === 'bug' && c.pr !== null && ['main', 'master'].includes(c.pr.base)),
  pick('a bug pushed without a pull request', (c) => c.kind === 'bug' && c.pr === null),
  pick('a bug merged into another branch', (c) => c.kind === 'bug' && c.pr !== null && !['main', 'master'].includes(c.pr.base)),
].filter((s): s is { of: string; item: GameCase } => s.item !== undefined);

const LEVEL = { 1: 'Easy', 2: 'Medium', 3: 'Hard' } as const;
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const size = (c: GameCase) => ({ add: c.files.reduce((n, f) => n + f.add, 0), del: c.files.reduce((n, f) => n + f.del, 0) });
const squash = (s: string) => s.replace(/[\s\u00a0]+/g, ' ').trim();

for (const { of, item } of SAMPLE) {
  test(`the header of ${of} holds only the project, title, size and difficulty`, async ({ page }) => {
    await seed(page, savedGame());
    await page.goto(`/review/${item.id}`);
    await expectReviewing(page, item);
    const { add, del } = size(item);
    // Everything the screen says from the top to the first button of the review.
    const screen = squash(await page.locator('body').innerText());
    const head = screen.slice(screen.indexOf(item.repo), screen.indexOf('Ask a teammate'));
    const hidden = item.hiddenFiles ? ` ${item.hiddenFiles} test or doc ${item.hiddenFiles === 1 ? 'file' : 'files'} in this change not shown` : '';
    expect(head).toBe(
      squash(
        `${item.repo} ${plainTitle(item.title)} Open +${add} -${del} ${count(item.files.length, 'file')} ${LEVEL[item.difficulty]}${hidden} Description ${item.prompt}`
      ) + ' '
    );

    // Not in anything a screen reader or the browser's own tooltips can say, either.
    const spoken = await page.evaluate(() =>
      [...document.querySelectorAll('[aria-label], [title], [alt], [aria-description]')]
        .flatMap((el) => ['aria-label', 'title', 'alt', 'aria-description'].map((a) => el.getAttribute(a) ?? ''))
        .join('\n')
    );
    const secrets = [item.id, item.original.sha.slice(0, 7), item.category && CATEGORY_LABELS[item.category], item.pr && `#${item.pr.number}`];
    for (const secret of secrets) if (secret) expect(`${screen}\n${spoken}`).not.toContain(secret);
    await expect(page).toHaveTitle(`Review: ${plainTitle(item.title)} - Got Through`);
    await expect(button(page, 'Approve')).toBeEnabled();
  });
}

test('every unreviewed row of the library is announced in the same words, bug or not', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  const pack = dayWith(['caught', 'got-through', 'false-alarm']).pack;
  await goTo(page, 'Practice');
  const said = await page.getByRole('link', { name: /Not reviewed yet\.$/ }).evaluateAll((all) =>
    all.map((el) => ({ name: el.getAttribute('aria-label') ?? '', shown: (el as HTMLElement).innerText }))
  );
  expect(said).toHaveLength(CASES.length);
  for (const [i, item] of CASES.entries()) {
    const { add, del } = size(item);
    const title = plainTitle(item.title);
    expect(said[i].name).toBe(
      `${item.repo}: ${title.replace(/[.\s]+$/, '')}. ${count(add, 'addition')}, ${count(del, 'deletion')}, ${LEVEL[item.difficulty]}. Not reviewed yet.`
    );
    const tag = pack.includes(item) ? ' In today’s shift' : '';
    expect(squash(said[i].shown)).toBe(squash(`${item.repo} ${title} +${add} -${del} ${count(item.files.length, 'file')} ${LEVEL[item.difficulty]}${tag}`));
  }
});

test('a case that waits in today’s shift keeps what an older review of it says to itself', async ({ page }) => {
  const { day, plan } = dayWith(['caught', 'got-through', 'false-alarm']);
  const { item } = plan.find((p) => p.verdict === 'got-through')!;
  const practised = madeReview(item, 'got-through', { day: addDays(day, -1), mode: 'practice' });
  await seed(page, savedGame({ reviews: [practised] }));
  await openQueue(page);
  await goTo(page, 'Practice');
  const { add, del } = size(item);
  const shown = `${item.repo} ${plainTitle(item.title)} +${add} -${del} ${count(item.files.length, 'file')} ${LEVEL[item.difficulty]}`;
  await expect(row(page, item)).toHaveAccessibleName(/\. Not reviewed yet\.$/);
  expect(squash(await row(page, item).innerText())).toBe(squash(`${shown} In today’s shift`));
  // The count above the list says the same as the rows and the filters under it.
  await expect(text(page, `0 of ${CASES.length} reviewed.`)).toBeVisible();

  // The filters do not tell on it either.
  await page.getByRole('button', { name: /^Category: / }).click();
  await expect(page.getByRole('menuitemradio')).toHaveText(['All categories']);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Status: / }).click();
  await page.getByRole('menuitemradio', { name: 'Reviewed', exact: true }).click();
  await expect(text(page, 'No cases match')).toBeVisible();
  await button(page, 'Clear filters').click();

  // It opens as a page of the shift, and once that is answered the row tells again.
  await row(page, item).click();
  await expectReviewing(page, item);
  await expect(text(page, /^Pull request \d of 5$/)).toBeVisible();
  await button(page, 'Approve').click();
  await button(page, 'Queue').click();
  await goTo(page, 'Practice');
  await expect(row(page, item)).toHaveAccessibleName(/Reviewed: Got through\.$/);
  await expect(row(page, item)).toContainText(CATEGORY_LABELS[item.category!]);
  await expect(text(page, `1 of ${CASES.length} reviewed.`)).toBeVisible();
});

test.describe('a few minutes before midnight', () => {
  const { day } = dayWith(['caught', 'got-through', 'false-alarm']);
  const before = addDays(day, -1);
  // A bug that the new shift deals and the old one did not.
  const item = dailyCases(day).find((c) => c.kind === 'bug' && c.category && !dailyCases(before).some((b) => b.id === c.id))!;
  test.use({ day: before, time: '23:50:00' });

  test('a chosen category is let go when midnight deals its only case into the new shift', async ({ page }) => {
    await seed(page, savedGame({ reviews: [madeReview(item, 'got-through', { day: addDays(day, -2), mode: 'practice' })] }));
    await openQueue(page);
    await goTo(page, 'Practice');
    const category = CATEGORY_LABELS[item.category!];
    await page.getByRole('button', { name: /^Category: / }).click();
    await page.getByRole('menuitemradio', { name: category, exact: true }).click();
    await expect(page.getByRole('button', { name: `Category: ${category}` })).toBeVisible();
    await expect(text(page, `1 of ${CASES.length} cases`, true)).toBeVisible();
    await expect(row(page, item)).toHaveAccessibleName(/Reviewed: Got through\.$/);

    await page.clock.fastForward('15:00');
    await expect(row(page, item)).toHaveAccessibleName(/\. Not reviewed yet\.$/);
    await expect(page.getByRole('button', { name: 'Category: All categories' })).toBeVisible();
    await expect(text(page, `${CASES.length} cases`, true)).toBeVisible();
    await expect(text(page, `0 of ${CASES.length} reviewed.`)).toBeVisible();
    await expect(button(page, 'Clear')).toHaveCount(0);
  });
});

test('the pages the server sends for a review are the same for every case but for the title of the change', async ({ request }) => {
  const TITLE = /<title[^>]*>([^<]*)<\/title>/;
  const signs: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };
  const pages = await Promise.all(
    cases.map(async ({ id, title }) => {
      const html = await (await request.get(`/review/${id}`)).text();
      const sent = html.match(TITLE)?.[1].replace(/&[^;]+;/g, (sign) => signs[sign] ?? sign);
      expect(sent).toBe(`Review: ${plainTitle(title)} - Got Through`);
      // Only the words: anything else about the tag must be the same too.
      return html.replace(/(<title[^>]*>)[^<]*/, '$1').replaceAll(id, 'the-case');
    })
  );
  expect(new Set(pages).size).toBe(1);
});

test('the number of a change is shown once it has been reviewed', async ({ page }) => {
  const item = SAMPLE[1].item;
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await button(page, 'Approve').click();
  await button(page, 'Practice').click();
  await expect(row(page, item)).toHaveAccessibleName(new RegExp(`#${item.pr!.number}: .* Reviewed: Got through\\.$`));
});
