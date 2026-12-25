import type { Page } from '@playwright/test';
import {
  button,
  dayWith,
  expect,
  expectReviewing,
  expectSaved,
  expectVerdict,
  goTo,
  heading,
  openQueue,
  play,
  row,
  savedGame,
  seed,
  test,
  text,
  type ErrorLog,
} from './helpers';

const { plan } = dayWith(['caught', 'got-through', 'false-alarm']);

test.skip(({ isMobile }) => !isMobile, 'The same service worker serves every screen, and phones are where the network goes away');
test.use({ serviceWorkers: 'allow' });

/** One visit with a connection, long enough for the game to be stored, then none. */
async function visitThenDisconnect(page: Page, errors: ErrorLog): Promise<void> {
  await seed(page, savedGame());
  await openQueue(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    await new Promise((done) => navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }));
  });
  await page.context().setOffline(true);
  errors.allow(/ERR_INTERNET_DISCONNECTED.*not-stored-anywhere/);
  // Make sure the network is really gone, or the rest of the test proves nothing.
  expect(await page.evaluate(() => fetch('/not-stored-anywhere', { method: 'POST' }).then(() => 'online', () => 'offline'))).toBe('offline');
}

test('after one visit a review can be played, reloaded and carried on without a network', async ({ page, errors }) => {
  test.slow();
  await visitThenDisconnect(page, errors);
  const bug = plan.findIndex((p) => p.verdict === 'caught');
  await row(page, plan[bug].item).click();
  const { points } = await play(page, plan[bug]);
  await page.reload();
  await expectVerdict(page, 'caught', points);
  await expectSaved(page, [plan[bug]]);

  await openQueue(page);
  await expect(text(page, '1 of 5 reviewed', true)).toBeVisible();
  const next = plan.findIndex((_, i) => i !== bug);
  await button(page, `Continue with ${next + 1} of 5`).click();
  await play(page, plan[next]);
  await expectSaved(page, [plan[bug], plan[next]]);
});

test('every screen can be opened by its address without a network, even ones never visited', async ({ page, errors }) => {
  await visitThenDisconnect(page, errors);
  for (const [path, title] of [
    ['/practice', 'Practice'],
    ['/postmortems', 'Post-mortems'],
    ['/you', 'Performance review'],
    ['/oncall', 'On call'],
    ['/licenses', 'Licences'],
  ] as const) {
    await page.goto(path);
    await expect(heading(page, title, 1)).toBeVisible();
  }
  await page.goto(`/review/${plan[3].item.id}?mode=shift&pos=4`);
  await expectReviewing(page, plan[3].item);
  await openQueue(page);
  await goTo(page, 'Practice');

  // Product bug: the service worker answers with the queue's page, which the game then has to throw away.
  errors.allow(/React error #418/);
  await page.goto('/no-such-page');
  await expect(heading(page, 'Nothing at this address', 1)).toBeVisible();
});
