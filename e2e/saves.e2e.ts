import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { Review } from '@/lib/game/stats';
import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import { addDays } from '../lib/game/daily';
import oldSave from '../lib/game/fixtures/save-v2.json';
import { rankFor, stats } from '../lib/game/stats';
import {
  button,
  dayWith,
  decide,
  decisionFor,
  expect,
  expectReviewing,
  expectSaved,
  expectVerdict,
  goTo,
  heading,
  madeReview,
  openQueue,
  openTab,
  packOf,
  play,
  rawSave,
  readSave,
  row,
  SAVE_KEY,
  SAVE_VERSION,
  savedGame,
  seed,
  test,
  text,
  type Planned,
} from './helpers';

test.skip(({ isMobile }) => isMobile, 'Nothing here depends on the size of the screen');

const { day, pack, plan } = dayWith(['caught', 'got-through', 'false-alarm']);

/** Cases outside today's shift, each with a decision that ends the review at once. */
const extra: Planned[] = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID && !pack.includes(c)).map((item) => ({
  item,
  verdict: item.kind === 'bug' ? 'got-through' : 'clean-approve',
  decision: { type: 'approve' },
}));

const notice = (page: Page) => page.getByRole('alert').filter({ visible: true, has: page.getByRole('button', { name: 'Dismiss', exact: true }) });

// ---------------------------------------------------------------------------
// Two tabs (issue #2)
// ---------------------------------------------------------------------------

// Tabs are opened one after the other: Chromium can fail a tab that downloads the game while another tab is still
// storing the same file. What the tests race on is the playing and the saving.
test.describe('two tabs', () => {
  test('playing the same shift in two tabs at once keeps every review, in both', async ({ page, context }) => {
    test.slow();
    await seed(page, savedGame());
    const other = await openTab(context);
    await openQueue(page);
    await openQueue(other);
    await Promise.all([row(page, plan[0].item).click(), row(other, plan[1].item).click()]);
    await Promise.all([play(page, plan[0]), play(other, plan[1])]);
    await expectSaved(page, plan.slice(0, 2));

    // Each tab goes on from what the two did together.
    await Promise.all([button(page, 'Queue').click(), button(other, 'Queue').click()]);
    for (const tab of [page, other]) {
      await expect(text(tab, '2 of 5 reviewed', true)).toBeVisible();
      await expect(button(tab, 'Continue with 3 of 5')).toBeVisible();
    }
    await row(page, plan[2].item).click();
    await play(page, plan[2]);
    await row(other, plan[3].item).click();
    await play(other, plan[3]);
    await expectSaved(page, plan.slice(0, 4));
  });

  test('reviews sent in the same instant are all saved', async ({ page, context }) => {
    test.slow();
    await seed(page, savedGame());
    const tabs = [page, await openTab(context), await openTab(context)];
    const done: Planned[] = [];
    for (let round = 0; round < 3; round++) {
      const picks = extra.slice(round * tabs.length, (round + 1) * tabs.length);
      for (const [i, tab] of tabs.entries()) {
        await tab.goto(`/review/${picks[i].item.id}`);
        await expectReviewing(tab, picks[i].item);
      }
      await Promise.all(tabs.map((tab) => button(tab, 'Approve').click()));
      done.push(...picks);
      await expectSaved(page, done);
    }
  });

  test('a tab that slept while another saved and closed does not write over what it missed', async ({ page, context }) => {
    // Browsers freeze background tabs, and a frozen tab is not told that storage changed.
    await page.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), { capture: true }));
    await seed(page, savedGame());
    await page.goto(`/review/${extra[0].item.id}`);
    await expectReviewing(page, extra[0].item);
    const other = await openTab(context);
    await other.goto(`/review/${extra[1].item.id}`);
    await play(other, extra[1]);
    await expectSaved(other, [extra[1]]);
    await other.close();
    await button(page, 'Approve').click();
    await expectSaved(page, extra.slice(0, 2));
  });

  test.describe('with the same page open in both', () => {
    const { item } = plan.find((p) => p.verdict === 'false-alarm')!;
    const first: Planned = { item, verdict: 'false-alarm', decision: decisionFor(item, 'false-alarm')! };
    const run = { id: 'run-tabs', startedAt: 1000, order: [item, ...extra.map((e) => e.item)].map((c) => c.id) };
    const onCall = { run, best: null };
    const PAGES = {
      shift: `/review/${item.id}?mode=shift`,
      practice: `/review/${item.id}?mode=practice`,
      'on call': `/review/${item.id}?mode=oncall`,
    };
    const alreadyAnswered = (page: Page) => text(page, 'You had already answered this case elsewhere. Only the first answer is saved, and this is it.', true);

    for (const [name, url] of Object.entries(PAGES)) {
      test(`the one still open shows the answer given in the other (${name})`, async ({ page, context }) => {
        await seed(page, savedGame({ onCall }));
        await page.goto(url);
        await expectReviewing(page, item);
        const other = await openTab(context);
        await other.goto(url);
        await expectReviewing(other, item);
        await play(page, first);
        await expect(alreadyAnswered(page)).toBeHidden();

        await expectVerdict(other, 'false-alarm', 0);
        await expect(alreadyAnswered(other)).toBeVisible();
        await expect(button(other, 'Approve')).toBeHidden();
        await expectSaved(other, [first]);
      });

      test(`a second answer gives way to the first, also in a tab that slept through it (${name})`, async ({ page, context }) => {
        await seed(page, savedGame({ onCall }));
        const other = await openTab(context);
        // Browsers freeze background tabs, and a frozen tab is not told that storage changed.
        await other.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), { capture: true }));
        await other.goto(url);
        await expectReviewing(other, item);
        await page.goto(url);
        await play(page, first);
        await expectSaved(page, [first]);

        await decide(other, item, { type: 'approve' });
        await expectVerdict(other, 'false-alarm', 0);
        await expect(alreadyAnswered(other)).toBeVisible();
        await expectSaved(other, [first]);
      });
    }

    test('an on-call page that slept through the answer in the shift announces no promotion', async ({ page, context }) => {
      // One good review short of the next rank. The shift answer below earns nothing, so no rank is reached.
      const next = rankFor(0).next!;
      const missed = extra.find((e) => e.verdict === 'got-through')!;
      const old = { ...madeReview(missed.item, 'got-through', { day, mode: 'practice' }), points: next.min - 50 };
      await seed(page, savedGame({ onCall, reviews: [old] }));
      const other = await openTab(context);
      await other.removeLocatorHandler(button(other, 'Back to work'));
      // Browsers freeze background tabs, and a frozen tab is not told that storage changed.
      await other.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), { capture: true }));
      await other.goto(PAGES['on call']);
      await expectReviewing(other, item);
      await page.goto(PAGES.shift);
      await play(page, first);

      await decide(other, item, { type: 'approve' });
      await expect(heading(other, 'Approved clean', 1)).toBeVisible();
      await expect(text(other, 'Seen before, no points').first()).toBeVisible();
      // The dialog opened about a second and a half after the verdict.
      await other.waitForTimeout(4000);
      await expect(other.getByRole('dialog')).toBeHidden();
      await other.goto('/you');
      await expect(text(other, rankFor(0).rank.title, true)).toBeVisible();
    });

    test('one that waits at the diagnosis question shows the answer given in the other', async ({ page, context }) => {
      const hit = plan.find((p) => p.verdict === 'caught' && p.item.diagnosis)!;
      const missed: Planned = { item: hit.item, verdict: 'got-through', decision: { type: 'approve' } };
      const url = `/review/${hit.item.id}?mode=shift`;
      await seed(page, savedGame());
      await page.goto(url);
      await decide(page, hit.item, hit.decision);
      await expect(heading(page, hit.item.diagnosis!.question)).toBeVisible();
      const other = await openTab(context);
      await other.goto(url);
      await play(other, missed);

      await expectVerdict(page, 'got-through', 0);
      await expect(alreadyAnswered(page)).toBeVisible();
      await openQueue(page);
      await expectSaved(page, [missed]);
    });

    test('an on-call page stays open when the case is answered in the shift, but promises no points', async ({ page, context }) => {
      await seed(page, savedGame({ onCall }));
      await page.goto(PAGES['on call']);
      await expectReviewing(page, item);
      const other = await openTab(context);
      await other.goto(PAGES.shift);
      await play(other, first);
      await expectSaved(page, [first]);

      await decide(page, item, { type: 'approve' });
      await expect(heading(page, 'Approved clean', 1)).toBeVisible();
      await expect(text(page, 'Seen before, no points').first()).toBeVisible();
      await expect(alreadyAnswered(page)).toBeHidden();
      await expectSaved(page, [first, { item, verdict: 'clean-approve' }]);
    });
  });

  test('a setting changed in one tab and a review made in the other are both kept', async ({ page, context }) => {
    await seed(page, savedGame());
    const other = await openTab(context);
    await page.goto('/you');
    await expect(heading(page, 'Performance review', 1)).toBeVisible();
    await other.goto(`/review/${extra[0].item.id}`);
    await expectReviewing(other, extra[0].item);
    await Promise.all([page.getByRole('radio', { name: 'Dark theme' }).click(), button(other, 'Approve').click()]);
    await expectSaved(page, [extra[0]]);
    await expect.poll(async () => (await readSave(page)).state.settings.theme).toBe('dark');
  });

  test('a reset in one tab is not undone by a review in another', async ({ page, context }) => {
    const old = madeReview(extra[1].item, extra[1].verdict, { day, mode: 'practice' });
    await seed(page, savedGame({ reviews: [old] }));
    const other = await openTab(context);
    await other.goto(`/review/${extra[0].item.id}`);
    await expectReviewing(other, extra[0].item);
    await page.goto('/you');
    // The button is there before the page has loaded and listens to it. The record is not.
    await expect(text(page, /^\d+ of \d+$/).first()).toBeVisible();
    await button(page, 'Reset').click();
    await button(page, 'Reset everything').click();
    await expect(heading(page, 'First day on the team', 1)).toBeVisible();
    await expect.poll(async () => (await readSave(page)).state.reviews).toEqual([]);
    await button(other, 'Approve').click();
    await expectSaved(other, [extra[0]]);
  });

  test('a tab that never lets go of the save lock does not stop another from saving', async ({ page, context }) => {
    await seed(page, savedGame());
    const stuck = await openTab(context);
    await stuck.goto('/manifest.json');
    await page.goto(`/review/${extra[0].item.id}`);
    await expectReviewing(page, extra[0].item);
    await stuck.evaluate(
      (name) => new Promise<void>((held) => void navigator.locks.request(name, () => new Promise<void>(() => held()))),
      SAVE_KEY
    );
    await button(page, 'Approve').click();
    await expectSaved(page, [extra[0]]);
    await expect(notice(page)).toBeHidden();
  });
});

// ---------------------------------------------------------------------------
// Damaged, older and newer saves (issue #5)
// ---------------------------------------------------------------------------

const backups = (page: Page): Promise<string[]> =>
  page.evaluate(
    (prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => localStorage.getItem(k) ?? ''),
    `${SAVE_KEY}.corrupt-`
  );

test.describe('a damaged save', () => {
  const good = JSON.stringify(savedGame({ reviews: [madeReview(extra[0].item, extra[0].verdict, { day, mode: 'practice' })] }));
  const damaged = good.slice(0, good.length - 40);

  test('is reported and left alone, however much is played', async ({ page }) => {
    await seed(page, damaged);
    await page.goto(`/review/${extra[1].item.id}`);
    await expect(notice(page)).toContainText('Your saved progress is damaged and could not be loaded');
    await play(page, extra[1]);
    await expect(notice(page)).toBeVisible();
    await button(page, 'Dismiss').click();
    await expect(notice(page)).toBeHidden();
    expect(await rawSave(page)).toBe(damaged);

    // Closing the notice is not an answer: it is back on the next visit.
    await page.reload();
    await expect(notice(page)).toBeVisible();
    expect(await rawSave(page)).toBe(damaged);
  });

  test('is replaced only when the player says so, and is kept as a copy', async ({ page }) => {
    await seed(page, damaged);
    await page.goto(`/review/${extra[1].item.id}`);
    await play(page, extra[1]);
    await button(page, 'Start a new save').click();
    await expect(notice(page)).toBeHidden();
    // What was played before the choice is in the new save.
    await expectSaved(page, [extra[1]]);
    expect(await backups(page)).toEqual([damaged]);
    await page.reload();
    await expect(heading(page, 'Timeline')).toBeVisible();
    await expect(notice(page)).toBeHidden();
  });

  test('that appears while the game is open does not cost the progress already loaded', async ({ page }) => {
    await seed(page, good);
    await page.goto(`/review/${extra[1].item.id}`);
    await expectReviewing(page, extra[1].item);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [SAVE_KEY, damaged] as const);
    await play(page, extra[1]);
    await expectSaved(page, [extra[0], extra[1]]);
    expect(await backups(page)).toEqual([damaged]);
  });
});

test('one unreadable review in a save does not take the others with it', async ({ page }) => {
  const save = savedGame({ reviews: extra.slice(0, 2).map((p) => madeReview(p.item, p.verdict, { day, mode: 'practice' })) });
  save.state.reviews.splice(1, 0, { caseId: 7, day: 'yesterday' } as unknown as Review);
  await seed(page, save);
  await page.goto('/postmortems');
  await expect(row(page, extra[0].item)).toBeVisible();
  await expect(row(page, extra[1].item)).toBeVisible();
  await expect(notice(page)).toBeHidden();
});

test('a review of a case that is no longer in the game still counts, and breaks nothing', async ({ page }) => {
  const kept = madeReview(extra[0].item, extra[0].verdict, { day, mode: 'practice' });
  await seed(page, savedGame({ reviews: [kept, { ...kept, caseId: 'case-from-an-older-version' }] }));
  await openQueue(page);
  await expect(text(page, '2 reviewed', true)).toBeVisible();
  await goTo(page, 'Post-mortems');
  await expect(row(page, extra[0].item)).toBeVisible();
  await goTo(page, 'Practice');
  await expect(text(page, `1 of ${CASES.length} reviewed`)).toBeVisible();
});

test.describe('a save from version 2', () => {
  const { shift } = oldSave.state;
  const reviews = oldSave.state.reviews as unknown as Review[];
  // The day it was last played on, half way through that day's shift.
  test.use({ day: shift.day });

  test('is moved to the current format with all its reviews, points and streaks', async ({ page }) => {
    const expected = stats(reviews, shift.day);
    await seed(page, JSON.stringify(oldSave));
    await openQueue(page);
    await expect(text(page, `${expected.reviewed} reviewed`, true)).toBeVisible();
    await expect(text(page, expected.totalPoints.toLocaleString('en-US'), true)).toBeVisible();
    await expect(text(page, rankFor(expected.totalPoints).rank.title, true)).toBeVisible();
    await expect(text(page, `${expected.streak} days`, true)).toBeVisible();
    await expect(text(page, `Best ${expected.bestStreak}`, true)).toBeVisible();

    await expect.poll(async () => (await readSave(page)).version).toBe(SAVE_VERSION);
    const { state } = await readSave(page);
    const facts = (r: Review) => [r.caseId, r.day, r.verdict, r.points];
    expect(state.reviews.map(facts)).toEqual(reviews.map(facts));
  });

  test('goes on with the shift it was in the middle of', async ({ page }) => {
    const done = reviews.filter((r) => r.day === shift.day).map((r) => r.caseId);
    const next = shift.ids.findIndex((id) => !done.includes(id));
    await seed(page, JSON.stringify(oldSave));
    await openQueue(page);
    await expect(text(page, `${done.length} of 5 reviewed`, true)).toBeVisible();
    await button(page, `Continue with ${next + 1} of 5`).click();
    await expectReviewing(page, CASES.find((c) => c.id === shift.ids[next])!);
    await button(page, 'Approve').click();
    await expect.poll(async () => (await readSave(page)).state.reviews.length).toBe(reviews.length + 1);
    expect((await readSave(page)).state.shift?.ids).toEqual(shift.ids);
  });
});

test('a save from a newer version of the game is not written over', async ({ page }) => {
  const newer = JSON.stringify({ ...savedGame(), version: SAVE_VERSION + 1 });
  await seed(page, newer);
  await page.goto(`/review/${extra[0].item.id}`);
  await play(page, extra[0]);
  await expect(notice(page)).toContainText('saved by a newer version of the game');
  expect(await rawSave(page)).toBe(newer);
});

// ---------------------------------------------------------------------------
// Storage that refuses to write (issue #14)
// ---------------------------------------------------------------------------

test.describe('storage that is full', () => {
  /** Makes every write to storage fail until `setFull(false)`. */
  async function fillStorage(page: Page): Promise<(full: boolean) => Promise<void>> {
    await page.addInitScript(() => {
      const w = window as unknown as { storageFull: boolean };
      w.storageFull = true;
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function (key, value) {
        if (w.storageFull && this === window.localStorage) throw new DOMException('Full', 'QuotaExceededError');
        setItem.call(this, key, value);
      };
    });
    return (full) =>
      page.evaluate((value) => {
        (window as unknown as { storageFull: boolean }).storageFull = value;
      }, full);
  }

  test('is noticed before there is anything to lose', async ({ page }) => {
    await fillStorage(page);
    await page.goto('/');
    await expect(heading(page, 'First day on the team', 1)).toBeVisible();
    await expect(notice(page)).toContainText('Your progress could not be saved');
  });

  test('does not stop the game, and everything is saved once there is room again', async ({ page }) => {
    const setFull = await fillStorage(page);
    await page.goto(`/review/${extra[0].item.id}`);
    await expect(notice(page)).toBeVisible();
    await play(page, extra[0]);
    expect(await rawSave(page)).toBeNull();
    await setFull(false);
    await button(page, 'Next unreviewed').click();
    await button(page, 'Approve').click();
    await expect.poll(async () => (await rawSave(page)) && (await readSave(page)).state.reviews.length).toBe(2);
    await expect(notice(page)).toBeHidden();
  });

  test('still lets the player take a copy of what they have', async ({ page }) => {
    await seed(page, savedGame());
    await fillStorage(page);
    await page.goto(`/review/${extra[0].item.id}`);
    await play(page, extra[0]);
    await expect(notice(page)).toContainText('export it under You, Settings');
    await button(page, 'Practice').click();
    await goTo(page, 'You');
    const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Export').click()]);
    const copy = JSON.parse(await readFile(await download.path(), 'utf8'));
    expect(copy.state.reviews.map((r: Review) => r.caseId)).toEqual([extra[0].item.id]);
  });
});

// ---------------------------------------------------------------------------
// Export, reset, import
// ---------------------------------------------------------------------------

test.describe('moving progress', () => {
  const yesterday = addDays(day, -1);
  const played = savedGame({
    reviews: [
      madeReview(extra[0].item, extra[0].verdict, { day: yesterday, mode: 'practice', hintUsed: true }),
      ...plan.slice(0, 3).map((p) => madeReview(p.item, p.verdict, { day })),
    ],
    shift: packOf(day),
    packs: [packOf(yesterday), packOf(day)],
    onCall: { run: null, best: { good: 9, points: 1234 } },
    settings: { theme: 'dark', haptics: false },
  });

  async function exportFile(page: Page): Promise<string> {
    const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Export').click()]);
    expect(download.suggestedFilename()).toBe(`got-through-${day}.json`);
    return readFile(await download.path(), 'utf8');
  }

  async function importFile(page: Page, content: string): Promise<void> {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Import').click()]);
    await chooser.setFiles({ name: 'got-through.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  }

  async function openYou(page: Page): Promise<void> {
    await page.goto('/you');
    await expect(text(page, /^\d+ of \d+$/).first()).toBeVisible();
  }

  test('export, reset, import: everything comes back exactly', async ({ page }) => {
    await seed(page, played);
    await openYou(page);
    await expect(page.getByRole('radio', { name: 'Dark theme' })).toBeChecked();
    const record = await page.locator('body').innerText();
    const file = await exportFile(page);

    await button(page, 'Reset').click();
    await button(page, 'Reset everything').click();
    await expect(heading(page, 'First day on the team', 1)).toBeVisible();
    await expect.poll(async () => (await readSave(page)).state.reviews).toEqual([]);
    await page.reload();
    await button(page, 'Skip').click();
    await expect(text(page, '0 / 500 pts')).toBeVisible();

    await goTo(page, 'You');
    await importFile(page, file);
    await expect(text(page, 'The export has 4 reviews. It replaces the 0 reviews on this device')).toBeVisible();
    await button(page, 'Replace it').click();
    await expect(text(page, 'Progress imported.')).toBeVisible();
    await expect.poll(async () => (await readSave(page)).state.reviews.length).toBe(4);

    // Only the bookkeeping of when things were replaced differs.
    const { replacedAt: _a, editedAt: _b, ...restored } = (await readSave(page)).state;
    const { replacedAt: _c, editedAt: _d, ...original } = JSON.parse(file).state;
    expect(restored).toEqual(original);
    await page.reload();
    await expect(page.getByRole('radio', { name: 'Dark theme' })).toBeChecked();
    await expect(page.getByRole('switch', { name: 'Haptics' })).not.toBeChecked();
    await expect.poll(() => page.locator('body').innerText()).toBe(record);
    await openQueue(page);
    await expect(text(page, '3 of 5 reviewed', true)).toBeVisible();
    await expect(text(page, 'Best run: 9 handled well, 1,234 pts')).toBeVisible();
  });

  test('keeping your progress at the last question changes nothing', async ({ page }) => {
    await seed(page, played);
    await openYou(page);
    const before = await rawSave(page);
    await button(page, 'Reset').click();
    await button(page, 'Keep my progress').click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
    await importFile(page, JSON.stringify(savedGame()));
    await expect(text(page, 'The export has 0 reviews. It replaces the 4 reviews on this device')).toBeVisible();
    await button(page, 'Keep my progress').click();
    await expect(page.getByRole('alertdialog')).toBeHidden();
    expect(await rawSave(page)).toBe(before);
  });

  for (const [what, content, message] of [
    ['a file that is not an export', '{"hello":"world"}', 'That file is not exported progress. Nothing was changed.'],
    ['an empty file', '', 'That file is not exported progress. Nothing was changed.'],
    [
      'an export from a newer version',
      JSON.stringify({ ...savedGame(), version: SAVE_VERSION + 1 }),
      'That export is from a newer version of the game.',
    ],
  ] as const) {
    test(`importing ${what} is refused with a reason`, async ({ page }) => {
      await seed(page, played);
      await openYou(page);
      const before = await rawSave(page);
      await importFile(page, content);
      await expect(text(page, message)).toBeVisible();
      await expect(page.getByRole('alertdialog')).toBeHidden();
      expect(await rawSave(page)).toBe(before);
    });
  }
});
