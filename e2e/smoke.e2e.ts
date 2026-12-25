import { expect, test, type Page } from '@playwright/test';
import { savedGame, seed } from './helpers';

/** Collects anything the page throws or logs as an error, so a test can assert there was none. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

test('a new player lands on the introduction and can skip to the queue', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page).toHaveTitle('Welcome - Got Through');
  await expect(page.getByText('First day on the team')).toBeVisible();

  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByText('Today’s shift').first()).toBeVisible();
  await expect(page.getByText('First day on the team')).toBeHidden();
  expect(errors).toEqual([]);
});

/** Each screen's own heading, which is also its title. */
const SCREENS = {
  '/practice': 'Practice',
  '/postmortems': 'Post-mortems',
  '/you': 'Performance review',
  '/about': 'How cases are made',
  '/licenses': 'Licences',
};

for (const [path, title] of Object.entries(SCREENS)) {
  test(`${path} loads directly without errors`, async ({ page }) => {
    // A player who has seen the introduction, or some screens would send them there first.
    await seed(page, savedGame());
    const errors = watchErrors(page);
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(`${title} - Got Through`);
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('an unknown address answers 404 with the in-app not-found page', async ({ page }) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Nothing at this address' })).toBeVisible();
});

test('the game still opens with the network off after one visit', async ({ page, context }) => {
  await page.goto('/');
  // The service worker precaches every file; wait until it controls the page.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
      );
    }
  });

  await context.setOffline(true);
  const errors = watchErrors(page);
  await page.reload();
  await expect(page.getByText('First day on the team')).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByText('Today’s shift').first()).toBeVisible();
  await page.goto('/practice');
  await expect(page.getByRole('heading', { name: 'Practice', exact: true, level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});
