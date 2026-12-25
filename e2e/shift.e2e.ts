import type { Page } from '@playwright/test';
import type { Review } from '@/lib/game/stats';
import { CASES } from '../lib/game/cases';
import { addDays, dailyCases, shiftNumber } from '../lib/game/daily';
import { isGood, points, type Verdict } from '../lib/game/scoring';
import { shareText } from '../lib/game/stats';
import {
  button,
  caseWith,
  dayWith,
  decide,
  decisionFor,
  diagnose,
  diffLine,
  expect,
  expectReviewing,
  expectSaved,
  expectVerdict,
  goTo,
  heading,
  LABEL,
  lineFor,
  madeReview,
  openQueue,
  packOf,
  play,
  playShift,
  readSave,
  row,
  savedGame,
  seed,
  test,
  text,
  TODAY,
  type Planned,
} from './helpers';

const SQUARE: Record<Verdict, string> = {
  caught: '🟩',
  close: '🟩',
  'clean-approve': '🟩',
  'wrong-line': '🟨',
  'got-through': '🟥',
  'false-alarm': '🟥',
};

const { day, plan } = dayWith(['caught', 'got-through', 'false-alarm']);

/** Replaces the clipboard and the share sheet, and returns what the player would have shared. */
async function catchShares(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const shared: string[] = [];
    Object.assign(window, { shared });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => void shared.push(text) },
      configurable: true,
    });
    delete (Navigator.prototype as { share?: unknown }).share;
  });
  return () => page.evaluate(() => (window as unknown as { shared: string[] }).shared);
}

test('a whole shift: catch one, let one through, block a clean one, then read the report', async ({ page }) => {
  test.slow();
  const shares = await catchShares(page);
  await seed(page, savedGame());
  await openQueue(page);
  for (const [i, { item }] of plan.entries()) {
    await expect(row(page, item)).toHaveAccessibleName(new RegExp(`^Pull request ${i + 1}\\..*Not reviewed yet\\.$`));
  }

  await button(page, 'Start review').click();
  const played = [];
  for (const [i, planned] of plan.entries()) {
    await expect(text(page, `Pull request ${i + 1} of 5`)).toBeVisible();
    played.push(await play(page, planned));
    if (i < 4) await button(page, 'Next pull request').click();
  }
  await expectSaved(page, plan);
  await button(page, 'Read shift report').click();

  const total = played.reduce((n, p) => n + p.points, 0);
  const good = plan.filter((p) => isGood(p.verdict)).length;
  const incidents = plan.filter((p) => p.verdict === 'got-through' || p.verdict === 'false-alarm').length;
  await expect(heading(page, `Shift ${shiftNumber(day)} report`, 1)).toBeVisible();
  await expect(text(page, 'Shift complete')).toBeVisible();
  const number = text(page, total.toLocaleString('en-US'), true);
  await expect(number).toBeVisible();
  await expect(number).toHaveAttribute('aria-hidden', 'true');
  // A screen reader gets both at once, and not a number that still counts up.
  const points = page.getByText(/points this shift$/);
  await expect(points).toHaveText([`${total} points this shift`, 'points this shift']);
  expect(await points.evaluateAll((all) => all.map((el) => !!el.closest('[aria-hidden="true"]')))).toEqual([false, true]);
  await expect(text(page, `${good} of 5`, true)).toBeVisible();
  await expect(text(page, '1 day', true)).toBeVisible();
  for (const p of played) await expect(row(page, p.item)).toHaveAccessibleName(new RegExp(`Reviewed: ${LABEL[p.verdict]}\\.$`));
  // The lesson of every bug that got through is on the report, and of nothing else.
  for (const { item, verdict } of plan) {
    await expect(text(page, item.lesson, true)).toHaveCount(verdict === 'got-through' ? 1 : 0);
  }

  await button(page, 'Share').click();
  await expect(button(page, 'Copied to clipboard')).toBeVisible();
  const [shared] = await shares();
  const { state } = await readSave(page);
  expect(shared).toBe(shareText(day, state.reviews, state.packs));
  expect(shared.split('\n').slice(0, 3)).toEqual([
    `Got Through #${shiftNumber(day)}`,
    plan.map((p) => SQUARE[p.verdict]).join(''),
    `${good}/5 · ${Math.round((1 - incidents / 5) * 100)}% uptime`,
  ]);
  for (const { item } of plan) {
    expect(shared).not.toContain(item.title);
    expect(shared).not.toContain(item.repo);
    expect(shared).not.toContain(item.id);
  }
});

test('a finished shift is still finished, with the same points, after a reload', async ({ page }) => {
  test.slow();
  await seed(page, savedGame());
  await openQueue(page);
  await button(page, 'Start review').click();
  const played = await playShift(page, plan);
  await expectSaved(page, plan);
  await button(page, 'Queue').click();

  const good = plan.filter((p) => isGood(p.verdict)).length;
  const check = async () => {
    await expect(text(page, '5 of 5 reviewed', true)).toBeVisible();
    await expect(text(page, `Shift done. ${good} of 5 went well.`)).toBeVisible();
    await expect(button(page, 'Start review')).toBeHidden();
    for (const p of played) await expect(row(page, p.item)).toContainText(`${p.points} pts`);
  };
  await check();
  await page.reload();
  await check();

  // Opening a reviewed page shows its outcome, and there is no way to answer it again.
  await row(page, plan[0].item).click();
  await expectVerdict(page, plan[0].verdict, played[0].points);
  await expect(button(page, 'Approve')).toBeHidden();
  await expect(button(page, 'Retry')).toBeHidden();
});

test('a shift left half way goes on with the next page after a reload', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await button(page, 'Start review').click();
  await play(page, plan[0]);
  await button(page, 'Next pull request').click();
  await play(page, plan[1]);
  await page.reload();
  await expect(heading(page, 'Timeline')).toBeVisible();

  await openQueue(page);
  await expect(text(page, '2 of 5 reviewed', true)).toBeVisible();
  await button(page, 'Continue with 3 of 5').click();
  await expectReviewing(page, plan[2].item);
  await expectSaved(page, plan.slice(0, 2));
});

test.describe('scoring', () => {
  test.skip(({ isMobile }) => isMobile, 'The rules are the same on every screen');

  /** Opens a case in Practice as a first attempt, which counts like a shift review. */
  async function open(page: Page, item: Planned['item']): Promise<void> {
    await seed(page, savedGame());
    await page.goto(`/review/${item.id}`);
    await expectReviewing(page, item);
  }

  for (const verdict of ['close', 'wrong-line'] as const) {
    test(`a comment that ends as "${verdict}" earns something, but less than the exact line`, async ({ page }) => {
      const item = caseWith([verdict, 'caught'], (c) => c.diagnosis !== null);
      await open(page, item);
      const played = await play(page, { item, verdict, decision: decisionFor(item, verdict)! });
      expect(played.points).toBeGreaterThan(0);
      expect(played.points).toBeLessThan(points(item, 'caught', { hintUsed: false, diagnosisCorrect: true }));
      await expect(text(page, 'It got through')).toBeHidden();
    });
  }

  test('a hint costs 30% and is still used after leaving the page and coming back', async ({ page }) => {
    const item = caseWith(['caught'], (c) => c.difficulty === 2 && c.diagnosis !== null);
    await open(page, item);
    await button(page, 'Ask a teammate').click();
    await expect(text(page, item.hint)).toBeVisible();
    await page.reload();
    await expectReviewing(page, item);
    await expect(text(page, item.hint)).toBeVisible();
    await expect(button(page, 'Ask a teammate')).toBeHidden();

    await decide(page, item, decisionFor(item, 'caught')!);
    await diagnose(page, item, true);
    // A Medium catch is worth 150. The bonus is not reduced: 150 - 45 + 50.
    await expectVerdict(page, 'caught', 155);
    await expect(text(page, 'Asked a teammate, 30% off')).toBeVisible();
  });

  test('a wrong diagnosis gives no bonus, and keeps the points of the catch', async ({ page }) => {
    const item = caseWith(['caught'], (c) => c.difficulty === 1 && c.diagnosis !== null);
    await open(page, item);
    const played = await play(page, { item, verdict: 'caught', decision: decisionFor(item, 'caught')! }, { diagnosis: false });
    expect(played.points).toBe(100);
    await expect(text(page, 'Diagnosis missed')).toBeVisible();
  });

  test('leaving at the diagnosis question keeps the catch without the bonus, and the question does not come back', async ({ page }) => {
    const item = caseWith(['caught'], (c) => c.difficulty === 1 && c.diagnosis !== null);
    await open(page, item);
    await decide(page, item, decisionFor(item, 'caught')!);
    await expect(heading(page, item.diagnosis!.question)).toBeVisible();
    await page.reload();
    await expectVerdict(page, 'caught', 100);
    await expect.poll(async () => (await readSave(page)).state.reviews.map((r) => [r.verdict, r.diagnosisCorrect])).toEqual([['caught', null]]);
  });

  test('a reload right after picking an answer keeps that answer', async ({ page }) => {
    const item = caseWith(['caught'], (c) => c.difficulty === 1 && c.diagnosis !== null);
    await open(page, item);
    await decide(page, item, decisionFor(item, 'caught')!);
    await page.getByRole('radio', { name: item.diagnosis!.options[item.diagnosis!.correct] }).click();
    await page.reload();
    await expectVerdict(page, 'caught', 150);
  });
});

test('the comment box follows the picked line, and the comment is shown with the verdict', async ({ page }) => {
  const item = caseWith(['caught', 'wrong-line'], (c) => c.diagnosis !== null);
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await expect(button(page, 'Request changes')).toBeDisabled();

  await diffLine(page, item, lineFor(item, 'wrong-line')!).click();
  await expect(button(page, 'Request changes')).toBeEnabled();
  await button(page, 'Pick another line').click();
  await expect(button(page, 'Request changes')).toBeDisabled();

  await diffLine(page, item, lineFor(item, 'caught')!).click();
  await page.getByLabel('Comment for the author, optional').fill('Does this handle an empty list?');
  await button(page, 'Request changes').click();
  await diagnose(page, item, true);
  await expect(text(page, '“Does this handle an empty list?”')).toBeVisible();
});

test('the outcome tells the real history and links to the real commits', async ({ page }) => {
  const item = caseWith(['got-through'], (c) => c.outcome.type !== 'held' && c.outcome.daysLive > 1);
  const out = item.outcome;
  if (out.type === 'held') throw new Error('Expected a bug');
  await seed(page, savedGame());
  await page.goto(`/review/${item.id}`);
  await play(page, { item, verdict: 'got-through', decision: { type: 'approve' } });
  await expect(text(page, `Unfixed for ${out.daysLive} days`, true)).toBeVisible();
  await expect(text(page, item.happened, true)).toBeVisible();
  await expect(text(page, item.why, true)).toBeVisible();
  await expect(text(page, item.lesson, true)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Original commit' })).toHaveAttribute('href', item.original.url);
  await expect(page.getByRole('link', { name: /^(Revert|Fix) commit/ })).toHaveAttribute('href', out.fix.url);
});

test('finishing shifts on consecutive days builds a streak, and the share text says so', async ({ page }) => {
  test.slow();
  const shares = await catchShares(page);
  const yesterday = addDays(TODAY, -1);
  const reviews = dailyCases(yesterday).map((c, i) =>
    madeReview(c, c.kind === 'bug' ? 'caught' : 'clean-approve', { day: yesterday, at: Date.parse(`${yesterday}T15:0${i}:00Z`) })
  );
  await seed(page, savedGame({ reviews, packs: [packOf(yesterday)] }));
  await openQueue(page);
  await expect(text(page, '1 day', true)).toBeVisible();
  await button(page, 'Start review').click();
  await playShift(page, plan);
  await button(page, 'Read shift report').click();
  await expect(text(page, '2 days', true)).toBeVisible();
  await button(page, 'Share').click();
  await expect.poll(async () => (await shares())[0]).toContain('\nStreak 2 days');
  await button(page, 'Queue').click();
  await goTo(page, 'You');
  await expect(text(page, 'best streak 2')).toBeVisible();
});

test.describe('a report of an older day', () => {
  // The day before, so that the shift of today can be left alone.
  const before = addDays(day, -1);
  const older = (reviews: Review[], pack = packOf(before)) => savedGame({ reviews, packs: [pack] });
  const good = (on: string, count = 5) =>
    dailyCases(on).slice(0, count).map((c) => madeReview(c, c.kind === 'bug' ? 'caught' : 'clean-approve', { day: on }));

  /** Opens it the way a player does, from the strip on the queue. */
  async function openOlder(page: Page): Promise<void> {
    await openQueue(page);
    await page.getByRole('slider', { name: 'Daily uptime' }).focus();
    await page.keyboard.press('ArrowLeft');
    await page.getByRole('button', { name: /^Open the shift report for / }).click();
    await expect(heading(page, `Shift ${shiftNumber(before)} report`, 1)).toBeVisible();
  }

  test('says that the shift was not finished when it was not', async ({ page }) => {
    await seed(page, older(good(before, 2)));
    await openOlder(page);
    await expect(text(page, 'Shift not finished', true)).toBeVisible();
    await expect(text(page, 'Shift complete')).toHaveCount(0);
    await expect(text(page, '0 days', true)).toBeVisible();
  });

  test('says that the shift is complete, with the streak of that day', async ({ page }) => {
    // Three days ago and the day before that. The streak has ended since.
    const last = addDays(day, -3);
    const days = [addDays(last, -1), last];
    await seed(page, savedGame({ reviews: days.flatMap((d) => good(d)), packs: days.map(packOf) }));
    await openQueue(page);
    await expect(text(page, '0 days', true)).toBeVisible();
    await page.goto(`/report?day=${last}`);
    await expect(text(page, 'Shift complete')).toBeVisible();
    await expect(text(page, '2 days', true)).toBeVisible();
  });

  test('opens the review made in that shift, not the first one of the case', async ({ page }) => {
    const { item } = plan.find((p) => p.verdict === 'got-through')!;
    expect(decisionFor(item, 'caught')).toBeDefined();
    const first = madeReview(item, 'got-through', { day: addDays(before, -1), mode: 'practice' });
    const again = madeReview(item, 'caught', { day: before });
    // The case was dealt that day in place of the first one of the pack.
    const pack = { ...packOf(before), ids: [item.id, ...packOf(before).ids.slice(1)] };
    await seed(page, older([first, again], pack));
    await openOlder(page);
    await expect(row(page, item)).toContainText(`${again.points} pts`);
    await row(page, item).click();
    await expectVerdict(page, 'caught', again.points);
    await expect(text(page, 'Practice retry, no points')).toHaveCount(0);
    // The address alone is enough.
    await page.reload();
    await expectVerdict(page, 'caught', again.points);
    // Without the day it is the first one, as from the post-mortems.
    await page.goto(`/review/${item.id}?mode=practice`);
    await expectVerdict(page, 'got-through', 0);
  });

  test('shows and shares the same uptime after more was played', async ({ page }) => {
    const shares = await catchShares(page);
    const shift = good(before).map((r, i) => (i === 0 ? { ...r, verdict: 'got-through' as const, points: 0 } : r));
    const read = async (reviews: Review[]) => {
      await seed(page, older(reviews));
      await page.goto(`/report?day=${before}`);
      await expect(text(page, '80% uptime', true)).toBeVisible();
      await button(page, 'Share').click();
      await expect(button(page, 'Copied to clipboard')).toBeVisible();
      return (await shares())[0];
    };
    const shared = await read(shift);
    expect(shared).toContain('4/5 · 80% uptime');
    const bugs = CASES.filter((c) => c.kind === 'bug' && !shift.some((r) => r.caseId === c.id) && decisionFor(c, 'got-through'));
    const later = [
      madeReview(bugs[0], 'got-through', { day, mode: 'practice' }),
      madeReview(bugs[1], 'got-through', { day, mode: 'oncall', run: 'run-1' }),
    ];
    expect(await read([...shift, ...later])).toBe(shared);
  });
});

test('uptime reads the same on the queue, the report, the shared text and the You page', async ({ page }) => {
  const shares = await catchShares(page);
  // Two of three without an incident: 66.66…%, which used to be 66.7% on one screen and 67% on the others.
  const reviews = [...plan].sort((a, b) => Number(b.verdict === 'got-through') - Number(a.verdict === 'got-through')).slice(0, 3)
    .map((p, i) => madeReview(p.item, i === 0 ? 'got-through' : p.item.kind === 'bug' ? 'caught' : 'clean-approve', { day }));
  await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
  await openQueue(page);
  await expect(text(page, '66.6%', true)).toBeVisible();
  await goTo(page, 'You');
  await expect(text(page, '66.6%', true)).toBeVisible();
  await page.goto('/report');
  await expect(text(page, '66.6% uptime', true)).toBeVisible();
  await button(page, 'Share').click();
  await expect.poll(async () => (await shares())[0]).toContain('2/3 · 66.6% uptime');
});

/** Makes the browser refuse both ways to copy, the older one in the given way. */
async function refuseClipboard(page: Page, refusal: 'throws' | 'says no'): Promise<void> {
  await page.addInitScript((how) => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('blocked')) },
      configurable: true,
    });
    delete (Navigator.prototype as { share?: unknown }).share;
    document.execCommand = () => {
      if (how === 'throws') throw new Error('blocked');
      return false;
    };
  }, refusal);
}

/** A report to share, in a browser that refuses the clipboard in the given way. */
async function shareRefused(page: Page, refusal: 'throws' | 'says no'): Promise<void> {
  await refuseClipboard(page, refusal);
  const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
  await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
  await page.goto('/report');
  await button(page, 'Share').click();
  await expect(page.getByRole('button', { name: /Copied|Could not copy/ })).toHaveText('Could not copy. Try again');
}

test('a clipboard that throws is not called copied', async ({ page }) => {
  await shareRefused(page, 'throws');
});

test('a clipboard that says no is not called copied', async ({ page }) => {
  await shareRefused(page, 'says no');
});

test('the details of an error are called copied only when they were', async ({ page, errors }) => {
  errors.allow(/broken for this test/);
  await refuseClipboard(page, 'says no');
  // The points of a report are written with this, and nothing on the error screen is.
  await page.addInitScript(() => {
    Number.prototype.toLocaleString = () => {
      throw new Error('broken for this test');
    };
  });
  const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
  await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
  await page.goto('/report');
  await expect(heading(page, 'Something broke on our side', 1)).toBeVisible();
  await button(page, 'Copy details').click();
  await expect(page.getByRole('button', { name: /^(Copied|Could not copy)$/ })).toHaveText('Could not copy');

  // The same button, once the browser allows it.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (copied: string) => void Object.assign(window, { copied }) },
      configurable: true,
    });
  });
  await button(page, 'Could not copy').click();
  await expect(button(page, 'Copied')).toBeVisible();
  const copied = await page.evaluate(() => (window as unknown as { copied: string }).copied);
  expect(copied).toContain('broken for this test');
  expect(copied).toContain('Route: /report');
});

test('without the clipboard API the older copy command still copies the whole text', async ({ page }) => {
  await page.addInitScript(() => {
    const shared: string[] = [];
    Object.assign(window, { shared });
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    delete (Navigator.prototype as { share?: unknown }).share;
    document.execCommand = () => {
      const field = document.activeElement as HTMLTextAreaElement;
      shared.push(field.value.slice(field.selectionStart, field.selectionEnd));
      return true;
    };
  });
  const reviews = plan.map((p) => madeReview(p.item, p.verdict, { day }));
  await seed(page, savedGame({ reviews, shift: packOf(day), packs: [packOf(day)] }));
  await page.goto('/report');
  await button(page, 'Share').click();
  await expect(button(page, 'Copied to clipboard')).toBeFocused();
  const shared = await page.evaluate(() => (window as unknown as { shared: string[] }).shared);
  expect(shared).toEqual([shareText(day, reviews, [packOf(day)])]);
});

test.describe('with animations on', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('the introduction, a hint and the verdict all arrive', async ({ page }) => {
    const item = caseWith(['caught'], (c) => c.diagnosis !== null);
    await page.goto('/');
    await expect(heading(page, 'First day on the team', 1)).toBeVisible();
    await page.reload();
    await expect(heading(page, 'First day on the team', 1)).toBeVisible();
    // The next step is the one that still fades in.
    await button(page, 'Next').click();
    await expect(heading(page, 'Some of them broke things', 1)).toBeVisible();
    await page.goto(`/review/${item.id}`);
    await play(page, { item, verdict: 'caught', decision: decisionFor(item, 'caught')! }, { hint: true });
  });
});
