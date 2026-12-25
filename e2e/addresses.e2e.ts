import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import { addDays, LAUNCH_DAY, shiftNumber } from '../lib/game/daily';
import {
  button,
  caseWith,
  dayWith,
  expect,
  expectReviewing,
  heading,
  openQueue,
  readSave,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

test.skip(({ isMobile }) => isMobile, 'Nothing here depends on the size of the screen');

const { day } = dayWith(['caught', 'got-through', 'false-alarm']);
const clean = caseWith(['clean-approve']);
const tutorial = CASES.find((c) => c.id === TUTORIAL_CASE_ID)!;

test('/tutorial opens the guided review by its address', async ({ page }) => {
  await seed(page, savedGame());
  const response = await page.goto('/tutorial');
  expect(response?.status()).toBe(200);
  await expectReviewing(page, tutorial);
  await expect(text(page, 'Step 1 of 6')).toBeVisible();
});

for (const id of ['no-such-case', '__proto__', 'constructor']) {
  test(`/review/${id} says there is no such pull request, and leads back to the queue`, async ({ page, errors }) => {
    errors.allow(/404/);
    // Product bug, see the test below: the server's page and the game's page differ.
    errors.allow(/React error #418/);
    await seed(page, savedGame());
    const response = await page.goto(`/review/${id}`);
    expect(response?.status()).toBe(404);
    await expect(heading(page, 'No pull request here', 1)).toBeVisible();
    await expect(button(page, 'Approve')).toBeHidden();
    await button(page, 'Go to the queue').click();
    await expect(heading(page, 'Queue', 1)).toBeVisible();
  });
}

// Product bug: the server answers with +not-found.html ("Nothing at this address"), the game draws "No pull
// request here", and React throws the page away with error #418.
test.fixme('an unknown review address opens without a script error', async ({ page, errors }) => {
  errors.allow(/404/);
  await seed(page, savedGame());
  await page.goto('/review/no-such-case');
  await expect(heading(page, 'No pull request here', 1)).toBeVisible();
});

for (const path of ['/no-such-page', '/review', '/tutorial/extra']) {
  test(`${path} answers 404 and leads back to the queue`, async ({ page, errors }) => {
    errors.allow(/404/);
    await seed(page, savedGame());
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    await expect(heading(page, 'Nothing at this address', 1)).toBeVisible();
    await button(page, 'Go to the queue').click();
    await expect(heading(page, 'Queue', 1)).toBeVisible();
  });
}

// Product bug: tools/play.mjs looks for "practice/.html" and answers 404, with a script error on top.
test.fixme('an address with a slash at the end opens the same screen', async ({ page }) => {
  await seed(page, savedGame());
  const response = await page.goto('/practice/');
  expect(response?.status()).toBe(200);
  await expect(heading(page, 'Practice', 1)).toBeVisible();
});

for (const [what, query] of [
  ['a shift it is not in', 'mode=shift&pos=2'],
  ['an on-call run that does not exist', 'mode=oncall&run=nope'],
  ['a mode that does not exist', 'mode=nonsense'],
] as const) {
  test(`a link to a review in ${what} opens it as practice`, async ({ page }) => {
    await seed(page, savedGame());
    await page.goto(`/review/${clean.id}?${query}`);
    await expectReviewing(page, clean);
    await expect(text(page, 'From the library')).toBeVisible();
    await button(page, 'Approve').click();
    await expect.poll(async () => (await readSave(page)).state.reviews.map((r) => r.mode)).toEqual(['practice']);
  });
}

test('a retry link for a case never reviewed does not promise no points and then give them', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto(`/review/${clean.id}?retry=1`);
  await expectReviewing(page, clean);
  await expect(text(page, 'Retry, no points')).toBeHidden();
  await button(page, 'Approve').click();
  await expect(text(page, /^\+\d+ points$/)).toBeVisible();
  // From now on the same address is a retry, and is called one.
  await expect.poll(async () => (await readSave(page)).state.reviews.length).toBe(1);
  await page.reload();
  await expectReviewing(page, clean);
  await expect(text(page, 'Retry, no points')).toBeVisible();
});

test('a report for a day without a shift says so, and a broken date means today', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await page.goto(`/report?day=${LAUNCH_DAY}`);
  await expect(heading(page, 'Shift 1 report', 1)).toBeVisible();
  await expect(text(page, 'You did not review anything in that shift.')).toBeVisible();
  await page.goto('/report?day=yesterday');
  await expect(heading(page, `Shift ${shiftNumber(day)} report`, 1)).toBeVisible();
  await button(page, 'Go to the queue').click();
  await expect(heading(page, 'Queue', 1)).toBeVisible();
});

for (const [what, date] of [
  ['that does not exist', '2026-99-99'],
  ['before the first shift', '1999-01-01'],
  ['that has not come yet', addDays(day, 1)],
] as const) {
  test(`a report for a date ${what} means today`, async ({ page }) => {
    await seed(page, savedGame());
    await page.goto(`/report?day=${date}`);
    await expect(heading(page, `Shift ${shiftNumber(day)} report`, 1)).toBeVisible();
  });
}
