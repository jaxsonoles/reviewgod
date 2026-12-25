import { CATEGORY_LABELS } from '../lib/game/cases';
import { rankFor } from '../lib/game/stats';
import {
  button,
  caseWith,
  dayWith,
  decisionFor,
  expect,
  goTo,
  heading,
  LABEL,
  madeReview,
  openQueue,
  packOf,
  play,
  playShift,
  row,
  savedGame,
  seed,
  test,
  text,
} from './helpers';

const { day, plan } = dayWith(['caught', 'got-through', 'false-alarm', 'wrong-line']);
test.use({ day });

test('before anything is played, post-mortems and the record say so', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/postmortems');
  await expect(text(page, 'No post-mortems yet')).toBeVisible();
  await button(page, 'Go to the queue').click();
  await expect(heading(page, 'Queue', 1)).toBeVisible();
  await goTo(page, 'You');
  await expect(text(page, 'No bugs seen yet')).toBeVisible();
  await expect(text(page, 'No clean ones yet')).toBeVisible();
  await expect(text(page, 'No reviews yet')).toBeVisible();
  await expect(text(page, /^0 of \d+$/)).toBeVisible();
});

test('post-mortems and the record show what was played', async ({ page }) => {
  test.slow();
  await seed(page, savedGame());
  await openQueue(page);
  await button(page, 'Start review').click();
  const played = await playShift(page, plan);
  await button(page, 'Queue').click();
  await goTo(page, 'Post-mortems');

  const groups = [
    { title: 'Got through', verdicts: ['got-through'] },
    { title: 'Missed the mark', verdicts: ['false-alarm', 'wrong-line'] },
    { title: 'Handled', verdicts: ['caught', 'close', 'clean-approve'] },
  ];
  // The ones to learn from come first, and inside a group the latest.
  const expected = groups.flatMap((g) => played.filter((p) => g.verdicts.includes(p.verdict)).reverse());
  const names = await page.getByRole('link', { name: /Reviewed: / }).evaluateAll((all) => all.map((a) => a.getAttribute('aria-label') ?? ''));
  expect(names).toHaveLength(played.length);
  for (const [i, p] of expected.entries()) {
    expect(names[i]).toContain(p.item.repo);
    expect(names[i]).toMatch(new RegExp(`Reviewed: ${LABEL[p.verdict]}\\.$`));
  }
  for (const g of groups) await expect(heading(page, g.title, 2)).toBeVisible();

  await goTo(page, 'You');
  const total = played.reduce((n, p) => n + p.points, 0);
  const { rank, next } = rankFor(total);
  await expect(text(page, rank.title, true)).toBeVisible();
  await expect(text(page, `${total.toLocaleString('en-US')} / ${next!.min.toLocaleString('en-US')} pts`)).toBeVisible();
  const bugs = played.filter((p) => p.item.kind === 'bug');
  const cleans = played.filter((p) => p.item.kind === 'clean');
  const share = (part: number, of: number) => `${Math.round((part / of) * 100)}%`;
  const stat = (label: string, value: string) => expect(text(page, new RegExp(`^${label}$`)).locator('xpath=..')).toContainText(value);
  await stat('Catch rate', share(bugs.filter((p) => p.verdict === 'caught').length, bugs.length));
  await stat('False alarms', share(1, cleans.length));
  await stat('Uptime', share(3, 5));
  await stat('Reviewed', '5');
  for (const { item, verdict } of bugs) {
    const label = CATEGORY_LABELS[item.category!];
    const same = bugs.filter((p) => p.item.category === item.category);
    await expect(page.getByRole('progressbar', { name: `${label}: ${same.filter((p) => p.verdict === 'caught').length} of ${same.length} caught` })).toBeVisible();
    expect(verdict).not.toBe('close');
  }
});

test('a medal is announced when it is earned, and is dated on the You page', async ({ page }) => {
  const item = caseWith(['caught'], (c) => c.outcome.type !== 'held' && c.outcome.daysLive > 366);
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await play(page, { item, verdict: 'caught', decision: decisionFor(item, 'caught')! });
  const medal = page.getByRole('link', { name: /^Commendation earned: / });
  await expect(medal).toBeVisible();
  const title = (await medal.getAttribute('aria-label'))!.match(/^Commendation earned: (.+?)\. /)![1];
  await medal.click();
  await expect(heading(page, 'Performance review', 1)).toBeVisible();
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  // Read out in this order, and nothing twice: the date alone is only for the eye.
  const earned = page.getByRole('listitem').filter({ hasText: `Earned ${date}.` });
  await expect(earned).toBeVisible();
  await expect(earned.getByText(date, { exact: true })).toBeVisible();
  const told = await earned.evaluate((el) => {
    const parts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const out: string[] = [];
    while (parts.nextNode()) if (!parts.currentNode.parentElement!.closest('[aria-hidden="true"]')) out.push(parts.currentNode.nodeValue!);
    return out;
  });
  expect(told).toEqual([title, `Earned ${date}.`, expect.stringMatching(/\w/)]);
  await expect(earned).not.toHaveAttribute('aria-label');
});

test('crossing a rank is celebrated once, with a dialog that can be closed', async ({ page }) => {
  await page.removeLocatorHandler(button(page, 'Back to work'));
  // One good review short of the next rank.
  const item = caseWith(['clean-approve']);
  const old = madeReview(caseWith(['got-through']), 'got-through', { day, mode: 'practice' });
  const next = rankFor(0).next!;
  await seed(page, savedGame({ reviews: [{ ...old, points: next.min - 50 }] }));
  await page.goto(`/review/${item.id}`);
  await play(page, { item, verdict: 'clean-approve', decision: { type: 'approve' } });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`Promotion${next.title}`);
  await button(page, 'Back to work').click();
  await expect(dialog).toBeHidden();
  await button(page, 'Practice').click();
  await goTo(page, 'You');
  await expect(text(page, next.title, true)).toBeVisible();
  // Back on the reviewed case, well past the delay the dialog opens with: it must not come again.
  await page.goto(`/review/${item.id}`);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.clock.fastForward(5000);
  await expect(dialog).toBeHidden();
});

test('the uptime strip tells the story of each day, by keyboard too', async ({ page }) => {
  const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
  await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
  await openQueue(page);
  await expect(text(page, 'Major incident today')).toBeVisible();
  await expect(text(page, '60%', true).first()).toBeVisible();
  const strip = page.getByRole('slider', { name: 'Daily uptime' });
  await expect(strip).toHaveAttribute('aria-valuetext', 'Today: incident, 2 of 5 good');
  await strip.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(strip).toHaveAttribute('aria-valuetext', /: no shift reviewed$/);
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: /^Open the shift report for / }).click();
  await expect(text(page, 'Shift complete')).toBeVisible();
});

test('the theme and haptics are remembered', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/you');
  await expect(page.getByRole('radio', { name: 'System theme' })).toBeChecked();
  const paper = () => page.evaluate(() => getComputedStyle(document.querySelector('[role="heading"], h1')!).color);
  await page.getByRole('radio', { name: 'Light theme' }).click();
  const light = await paper();
  await page.getByRole('radio', { name: 'Dark theme' }).click();
  await expect.poll(paper).not.toBe(light);
  const dark = await paper();
  await page.getByRole('switch', { name: 'Haptics' }).click();
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Dark theme' })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Haptics' })).not.toBeChecked();
  await expect.poll(paper).toBe(dark);
});

test('the chosen theme, and no other, has a mark that does not depend on colour', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/you');
  const themes = page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio');
  await expect(themes).toHaveCount(3);
  const marks = new Set<string>();
  for (let chosen = 0; chosen < 3; chosen++) {
    await themes.nth(chosen).click();
    await expect(themes.nth(chosen)).toBeChecked();
    const drawn = await themes.evaluateAll((all) => all.map((el) => el.querySelector('svg')!.innerHTML));
    expect(new Set(drawn).size).toBe(3);
    marks.add(drawn[chosen]);
  }
  // The same mark on each of them.
  expect(marks.size).toBe(1);
});
