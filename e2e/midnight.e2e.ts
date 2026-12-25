import { addDays, dailyCases, shiftNumber } from '../lib/game/daily';
import {
  button,
  dayWith,
  expect,
  expectReviewing,
  expectSaved,
  heading,
  HOME_ZONE,
  madeReview,
  openQueue,
  openTab,
  packOf,
  play,
  readSave,
  row,
  savedGame,
  seed,
  test,
  text,
  zonedTime,
} from './helpers';

test.skip(({ isMobile }) => isMobile, 'Nothing here depends on the size of the screen');

const { day, plan } = dayWith(['caught', 'got-through', 'false-alarm']);
const tomorrow = addDays(day, 1);

// The far ends of the world's clocks: a mix-up of UTC and local days shows in at least one of them.
for (const zone of ['Pacific/Kiritimati', 'America/Los_Angeles']) {
  test.describe(`around midnight in ${zone}`, () => {
    test.use({ timezoneId: zone, time: '23:50:00' });

    /** Four of five done, a few minutes before midnight. */
    const almostDone = savedGame({
      reviews: plan.slice(0, 4).map((p, i) => madeReview(p.item, p.verdict, { day, at: zonedTime(day, `23:4${i}:00`, zone).getTime() })),
      shift: packOf(day),
      packs: [packOf(day)],
    });

    test('a page opened before midnight and sent after it finishes its own shift', async ({ page }) => {
      await seed(page, almostDone);
      await openQueue(page);
      await expect(text(page, '4 of 5 reviewed', true)).toBeVisible();
      await button(page, 'Continue with 5 of 5').click();
      await expectReviewing(page, plan[4].item);
      await page.clock.fastForward('20:00');
      await play(page, plan[4]);
      await expectSaved(page, plan);
      const { reviews } = (await readSave(page)).state;
      expect(reviews.map((r) => [r.day, r.mode])).toEqual(plan.map(() => [day, 'shift']));

      // What comes next is the report of that shift, not a page of the new one.
      await button(page, 'Read shift report').click();
      await expect(heading(page, `Shift ${shiftNumber(day)} report`, 1)).toBeVisible();
      await expect(text(page, 'Shift complete')).toBeVisible();

      await button(page, 'Queue').click();
      await expect(text(page, `Shift ${shiftNumber(tomorrow)}  ·`)).toBeVisible();
      await expect(text(page, '0 of 5 reviewed', true)).toBeVisible();
      await expect(text(page, '1 day', true)).toBeVisible();
      await expect(row(page, dailyCases(tomorrow)[0])).toHaveAccessibleName(/^Pull request 1\./);
    });

    test('a queue left open over midnight moves on to the new shift by itself', async ({ page }) => {
      await seed(page, savedGame());
      await openQueue(page);
      await expect(text(page, `Shift ${shiftNumber(day)}  ·`)).toBeVisible();
      for (const item of dailyCases(day)) await expect(row(page, item)).toBeVisible();
      await page.clock.fastForward('15:00');
      await expect(text(page, `Shift ${shiftNumber(tomorrow)}  ·`)).toBeVisible();
      for (const item of dailyCases(tomorrow)) await expect(row(page, item)).toBeVisible();
    });
  });
}

test('a shift finished after the date went back a day still leads to its own report', async ({ page }) => {
  await seed(
    page,
    savedGame({
      reviews: plan.slice(0, 4).map((p) => madeReview(p.item, p.verdict, { day })),
      shift: packOf(day),
      packs: [packOf(day)],
    })
  );
  await openQueue(page);
  await button(page, 'Continue with 5 of 5').click();
  await expectReviewing(page, plan[4].item);
  // A flight west over the date line, or a clock that was put right.
  await page.clock.setSystemTime(zonedTime(addDays(day, -1), '10:00:00', HOME_ZONE));
  await play(page, plan[4]);
  await expectSaved(page, plan);

  await button(page, 'Read shift report').click();
  await expect(heading(page, `Shift ${shiftNumber(day)} report`, 1)).toBeVisible();
  await expect(text(page, 'Shift complete')).toBeVisible();
  // The same address still works on a fresh page, once the save has been read.
  await page.reload();
  await expect(heading(page, `Shift ${shiftNumber(day)} report`, 1)).toBeVisible();
  await expect(text(page, 'Shift complete')).toBeVisible();
});

test('the shift starts at local midnight, not at midnight UTC', async ({ browser, baseURL, errors }) => {
  // One moment, two players: it is already tomorrow in Kiritimati and still today in Los Angeles.
  const now = zonedTime(day, '20:00:00', 'America/Los_Angeles');
  for (const [zone, expected] of [['America/Los_Angeles', day], ['Pacific/Kiritimati', tomorrow]] as const) {
    const context = await browser.newContext({ baseURL, timezoneId: zone, serviceWorkers: 'block' });
    // The error log watches only the context it was given, and these are new ones.
    errors.watch(context);
    await context.clock.install({ time: now });
    const page = await openTab(context);
    await seed(page, savedGame());
    await openQueue(page);
    await expect(text(page, `Shift ${shiftNumber(expected)}  ·`)).toBeVisible();
    for (const item of dailyCases(expected)) await expect(row(page, item)).toBeVisible();
    await context.close();
  }
});
