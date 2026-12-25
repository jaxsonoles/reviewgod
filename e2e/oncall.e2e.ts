import type { Page } from '@playwright/test';
import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import { addDays, dailyCases } from '../lib/game/daily';
import { isGood, points as scorePoints, type Verdict } from '../lib/game/scoring';
import type { GameCase } from '@/lib/game/types';
import {
  button,
  caseWith,
  decide,
  decisionFor,
  diagnose,
  expect,
  expectReviewing,
  expectSaved,
  goTo,
  heading,
  HOME_ZONE,
  LABEL,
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
  TODAY,
  type Played,
  zonedTime,
} from './helpers';

/** The order of the run in progress, as cases. */
async function runOrder(page: Page): Promise<GameCase[]> {
  await expect.poll(async () => (await readSave(page)).state.onCall.run?.order.length ?? 0).toBeGreaterThan(0);
  const { run } = (await readSave(page)).state.onCall;
  return run!.order.map((id) => CASES.find((c) => c.id === id)!);
}

const budget = (page: Page, left: number) => page.getByRole('img', { name: `Error budget: ${left} of 3 left`, exact: true });

const answer = (item: GameCase, good: boolean) => {
  const wanted: Verdict[] = item.kind === 'bug' ? (good ? ['caught', 'close'] : ['got-through']) : good ? ['clean-approve'] : ['false-alarm'];
  const verdict = wanted.find((v) => decisionFor(item, v))!;
  return { item, verdict, decision: decisionFor(item, verdict)! };
};

test('a run goes on until the third mistake, then reports what happened', async ({ page }) => {
  test.slow();
  await seed(page, savedGame());
  await openQueue(page);
  await button(page, 'Take the pager').click();
  await expect(budget(page, 3)).toBeVisible();
  const order = await runOrder(page);
  expect(order.map((c) => c.id)).not.toContain(TUTORIAL_CASE_ID);

  const played: Played[] = [];
  let left = 3;
  for (const [i, good] of [true, false, true, false, false].entries()) {
    await expect(text(page, `Page ${i + 1}`, true)).toBeVisible();
    await expect(budget(page, left)).toBeVisible();
    const done = await play(page, answer(order[i], good));
    expect(isGood(done.verdict)).toBe(good);
    if (!good) left -= 1;
    await expect(budget(page, left)).toBeVisible();
    played.push(done);
    if (left > 0) await button(page, 'Next page').click();
  }
  await expect(button(page, 'Next page')).toBeHidden();
  await button(page, 'See how the run went').click();

  const points = played.reduce((n, p) => n + p.points, 0).toLocaleString('en-US');
  await expect(heading(page, 'Out of error budget')).toBeVisible();
  await expect(text(page, 'You handled 5 pages first.')).toBeVisible();
  await expect(text(page, 'of 5', true)).toBeVisible();
  await expect(text(page, `Best run: 2 handled well, ${points} pts`)).toBeVisible();
  for (const p of played) await expect(row(page, p.item)).toHaveAccessibleName(new RegExp(`Reviewed: ${LABEL[p.verdict]}\\.$`));
  await expectSaved(page, played);

  // The run stays over, and the best run stays, after a reload.
  await page.reload();
  await expect(heading(page, 'Out of error budget')).toBeVisible();
  await expect(text(page, `Best run: 2 handled well, ${points} pts`)).toBeVisible();
  // It is not a shift: nothing of the day's queue is done, and there is no streak.
  await openQueue(page);
  await expect(text(page, '0 of 5 reviewed', true)).toBeVisible();
  await expect(text(page, '0 days', true)).toBeVisible();
});

test('a page reviewed before the run earns nothing, and the rows add up to the points of the run', async ({ page }) => {
  const seen = caseWith(['caught', 'got-through'], (c) => c.difficulty === 3 && c.diagnosis !== null);
  const fresh = caseWith(['clean-approve']);
  const later = caseWith(['got-through'], (c) => c !== seen);
  await seed(
    page,
    savedGame({
      reviews: [madeReview(seen, 'got-through', { day: TODAY, mode: 'practice' })],
      onCall: { run: { id: 'run-1', startedAt: 1, order: [seen.id, fresh.id, later.id] }, best: null },
    })
  );
  await page.goto(`/review/${seen.id}?mode=oncall`);
  await expect(text(page, 'Page 1', true)).toBeVisible();
  await decide(page, seen, decisionFor(seen, 'caught')!);
  await diagnose(page, seen, true, { counted: false });
  await expect(heading(page, 'Caught it', 1)).toBeVisible();
  await expect(text(page, 'Seen before, no points').first()).toBeVisible();
  await button(page, 'Next page').click();
  const done = await play(page, answer(fresh, true));
  await button(page, 'Take a break').click();

  await expect(text(page, `2 pages handled, 2 went well, ${done.points} points from first attempts.`)).toBeVisible();
  await expect(row(page, seen).getByText('Seen before', { exact: true })).toBeVisible();
  await expect(row(page, seen).getByText('No points', { exact: true })).toBeVisible();
  await expect(row(page, seen)).not.toContainText('pts');
  await expect(row(page, fresh).getByText(`${done.points} pts`, { exact: true })).toBeVisible();
  await expect(row(page, fresh).getByText('Seen before')).toBeHidden();
});

test('a page of the run that is no longer in the game is named under the rows, with its points', async ({ page }) => {
  const seen = caseWith(['caught', 'got-through']);
  const fresh = caseWith(['clean-approve']);
  const onCall = { day: TODAY, mode: 'oncall', run: 'run-1' } as const;
  const kept = madeReview(fresh, 'clean-approve', onCall);
  const gone = { ...kept, caseId: 'case-from-an-older-version' };
  await seed(
    page,
    savedGame({
      reviews: [madeReview(seen, 'got-through', { day: TODAY, mode: 'practice' }), madeReview(seen, 'caught', onCall), kept, gone],
      onCall: { run: { id: 'run-1', startedAt: 1, order: [seen.id, fresh.id, gone.caseId, ...CASES.map((c) => c.id)] }, best: null },
    })
  );
  await page.goto('/oncall');
  await expect(text(page, `3 pages handled, 3 went well, ${kept.points + gone.points} points from first attempts.`)).toBeVisible();
  await expect(row(page, seen).getByText('No points', { exact: true })).toBeVisible();
  await expect(row(page, fresh).getByText(`${kept.points} pts`, { exact: true })).toBeVisible();
  await expect(text(page, `1 pull request from this run is no longer in the game. It earned ${gone.points} pts.`)).toBeVisible();
});

test('the On call list shows only the pages counted in the run, matching handled count', async ({ page }) => {
  const pool = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID && decisionFor(c, c.kind === 'bug' ? 'got-through' : 'false-alarm')).slice(0, 4);
  const miss = (c: GameCase) => (c.kind === 'bug' ? 'got-through' : 'false-alarm');
  const onCall = { day: TODAY, mode: 'oncall', run: 'run-over' } as const;
  const reviews = [
    madeReview(pool[0], miss(pool[0]), { ...onCall, at: 1000 }),
    madeReview(pool[1], miss(pool[1]), { ...onCall, at: 2000 }),
    madeReview(pool[2], miss(pool[2]), { ...onCall, at: 3000 }),
    // Recorded after the third miss (e.g. from another tab) and must not appear in the run's list.
    madeReview(pool[3], answer(pool[3], true).verdict, { ...onCall, at: 4000 }),
  ];
  await seed(
    page,
    savedGame({
      reviews,
      onCall: { run: { id: 'run-over', startedAt: 1, order: pool.map((c) => c.id) }, best: null },
    })
  );
  await page.goto('/oncall');
  await expect(heading(page, 'Out of error budget')).toBeVisible();
  await expect(text(page, 'You handled 3 pages first.')).toBeVisible();
  for (const c of pool.slice(0, 3)) await expect(row(page, c)).toBeVisible();
  await expect(row(page, pool[3])).toBeHidden();
});

test('leaving the last page of a run at the diagnosis question shows the new best on the Queue card', async ({ page }) => {
  const finalCase = caseWith(['caught'], (c) => c.diagnosis !== null);
  const firstCase = CASES.find((c) => c.id !== TUTORIAL_CASE_ID && c !== finalCase && decisionFor(c, c.kind === 'bug' ? 'caught' : 'clean-approve'))!;
  const firstRev = madeReview(firstCase, firstCase.kind === 'bug' ? 'caught' : 'clean-approve', {
    day: TODAY,
    mode: 'oncall',
    run: 'run-last',
  });
  await seed(
    page,
    savedGame({
      reviews: [firstRev],
      onCall: { run: { id: 'run-last', startedAt: 1000, order: [firstCase.id, finalCase.id] }, best: null },
    })
  );

  await openQueue(page);
  await expect(text(page, /Best run:/)).toBeHidden();
  await button(page, 'Continue the run').click();
  await expect(text(page, 'Page 2', true)).toBeVisible();
  await decide(page, finalCase, decisionFor(finalCase, 'caught')!);
  await expect(heading(page, finalCase.diagnosis!.question)).toBeVisible();

  // Leave before answering the diagnosis question: commitOnLeave records the review and ends the run.
  await page.goBack();
  await expect(heading(page, 'Today’s shift')).toBeVisible();

  const totalPoints = firstRev.points + scorePoints(finalCase, 'caught', { hintUsed: false, diagnosisCorrect: null });
  await expect(text(page, `Best run: 2 handled well, ${totalPoints.toLocaleString('en-US')} pts`)).toBeVisible();
  await expect.poll(async () => (await readSave(page)).state.onCall.best).toEqual({ good: 2, points: totalPoints });
});

test('a run can be left and picked up at the same page, with the same budget', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/oncall');
  await button(page, 'Take the pager').click();
  const order = await runOrder(page);
  await play(page, answer(order[0], false));
  await button(page, 'Take a break').click();
  await expect(text(page, '1 page handled, 0 went well')).toBeVisible();
  await page.reload();
  await expect(budget(page, 2)).toBeVisible();
  await button(page, 'Continue the run').click();
  await expect(text(page, 'Page 2', true)).toBeVisible();
  await expectReviewing(page, order[1]);
});

test('starting over asks first, and a new run has a full budget', async ({ page }) => {
  await seed(page, savedGame());
  await page.goto('/oncall');
  await button(page, 'Take the pager').click();
  const order = await runOrder(page);
  await play(page, answer(order[0], true));
  await button(page, 'Take a break').click();
  await button(page, 'Start over').click();
  await button(page, 'Keep this run').click();
  await expect(text(page, 'Run in progress')).toBeVisible();
  await button(page, 'Start over').click();
  await button(page, 'Start a new run').click();
  await expect(text(page, 'Page 1', true)).toBeVisible();
  await expect(budget(page, 3)).toBeVisible();
  const { state } = await readSave(page);
  expect(state.onCall.run!.order[0]).not.toBe(order[0].id);
  expect(state.onCall.best?.good).toBe(1);
});

test('the report of a run can be shared without giving anything away', async ({ page }) => {
  await page.addInitScript(() => {
    const shared: string[] = [];
    Object.assign(window, { shared });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void shared.push(t) }, configurable: true });
    delete (Navigator.prototype as { share?: unknown }).share;
  });
  await seed(page, savedGame());
  await page.goto('/oncall');
  await button(page, 'Take the pager').click();
  const order = await runOrder(page);
  for (let i = 0; i < 3; i++) {
    await play(page, answer(order[i], false));
    await button(page, i < 2 ? 'Next page' : 'See how the run went').click();
  }
  await button(page, 'Share').click();
  await expect(button(page, 'Copied to clipboard')).toBeVisible();
  const [shared] = await page.evaluate(() => (window as unknown as { shared: string[] }).shared);
  expect(shared.split('\n').slice(0, 3)).toEqual(['Got Through, on call', '0 of 3 handled well', 'Error budget left: 0 of 3']);
  for (const item of order.slice(0, 3)) {
    expect(shared).not.toContain(item.title);
    expect(shared).not.toContain(item.repo);
  }
});

test('on call can be started from Practice too', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await goTo(page, 'Practice');
  await button(page, 'Take the pager').click();
  await expect(text(page, 'Page 1', true)).toBeVisible();
});

test('a fast double tap on Take the pager opens one on-call page and Back returns to where the player started', async ({ page }) => {
  const pushed: string[] = [];
  await page.exposeFunction('recordPush', (url: string) => void pushed.push(url));
  await page.addInitScript(() => {
    const orig = History.prototype.pushState;
    History.prototype.pushState = function (state, title, url) {
      if (url != null) (window as unknown as { recordPush: (u: string) => void }).recordPush(String(url));
      return orig.call(this, state, title, url);
    };
  });
  await seed(page, savedGame());
  await openQueue(page);
  const btn = button(page, 'Take the pager');
  await btn.evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await expect(text(page, 'Page 1', true)).toBeVisible();
  const order = await runOrder(page);
  await expectReviewing(page, order[0]);
  const opened = await page.evaluate(() =>
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith('got-through-oncall:'))
      .map((k) => [k, sessionStorage.getItem(k)])
  );
  expect(opened).toHaveLength(1);
  expect(pushed.filter((u) => u.startsWith('/review/'))).toHaveLength(1);
  await page.goBack();
  await expect(heading(page, 'Today’s shift')).toBeVisible();
  await expect(text(page, 'From the library')).toBeHidden();
});

test('a second tap that is handled late, long after the first, still opens one on-call page', async ({ page }) => {
  await seed(page, savedGame());
  await openQueue(page);
  // A busy phone handles the second tap late, while the first page is still opening.
  await button(page, 'Take the pager').evaluate((el) => {
    const { now } = Date;
    (el as HTMLElement).click();
    Date.now = () => now() + 60_000;
    (el as HTMLElement).click();
    Date.now = now;
  });
  await expect(text(page, 'Page 1', true)).toBeVisible();
  const opened = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('got-through-oncall:')));
  expect(opened).toHaveLength(1);
  await page.goBack();
  await expect(heading(page, 'Today’s shift')).toBeVisible();
});

test.describe('a tap right after coming back is not taken for a double tap', () => {
  /** Stops the time of day, so that however slow this machine is, no time passes between the taps. */
  const stopTime = (page: Page) => page.clock.setFixedTime(zonedTime(TODAY, '10:30:00', HOME_ZONE));

  const runId = async (page: Page) => (await readSave(page)).state.onCall.run?.id;

  /** A run with one page handled, and two more whose right answer is to approve. */
  async function seedRun(page: Page): Promise<GameCase[]> {
    const done = caseWith(['got-through']);
    // A run skips the cases of today's shift.
    const today = new Set(dailyCases(TODAY).map((c) => c.id));
    const cleans = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID && c.kind === 'clean' && !today.has(c.id)).slice(0, 2);
    await seed(
      page,
      savedGame({
        reviews: [madeReview(done, 'got-through', { day: TODAY, mode: 'oncall', run: 'run-1' })],
        onCall: { run: { id: 'run-1', startedAt: 1, order: [done, ...cleans].map((c) => c.id) }, best: null },
      })
    );
    return cleans;
  }

  for (const tab of ['Queue', 'Practice'] as const) {
    test(`Take the pager on ${tab}, Back, and Take the pager again`, async ({ page }) => {
      await seed(page, savedGame());
      await openQueue(page);
      if (tab === 'Practice') await goTo(page, 'Practice');
      await stopTime(page);
      await button(page, 'Take the pager').click();
      await expect(text(page, 'Page 1', true)).toBeVisible();
      const first = await runId(page);
      await page.goBack();
      await expect(text(page, 'Page 1', true)).toBeHidden();

      await button(page, 'Take the pager').click();
      await expect(text(page, 'Page 1', true)).toBeVisible();
      await expect.poll(() => runId(page)).not.toBe(first);
    });
  }

  test('Continue the run, Back, and Start over', async ({ page }) => {
    await seedRun(page);
    await page.goto('/oncall');
    await stopTime(page);
    await button(page, 'Continue the run').click();
    await expect(text(page, 'Page 2', true)).toBeVisible();
    await page.goBack();
    await button(page, 'Start over').click();
    await button(page, 'Start a new run').click();
    await expect(text(page, 'Page 1', true)).toBeVisible();
    await expect(budget(page, 3)).toBeVisible();
    await expect.poll(() => runId(page)).not.toBe('run-1');
  });

  test('Continue the run, Approve, Take a break, and Continue the run', async ({ page }) => {
    const [second, third] = await seedRun(page);
    await page.goto('/oncall');
    await stopTime(page);
    await button(page, 'Continue the run').click();
    await expect(text(page, 'Page 2', true)).toBeVisible();
    await play(page, answer(second, true));
    await button(page, 'Take a break').click();
    await button(page, 'Continue the run').click();
    await expect(text(page, 'Page 3', true)).toBeVisible();
    await expectReviewing(page, third);
  });
});

test('starting on call puts today’s unplayed shift cases last, and continuing an older run skips them', async ({ page }) => {
  const todayPack = dailyCases(TODAY);
  const shiftIds = new Set(todayPack.map((c) => c.id));
  const others = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID && !shiftIds.has(c.id));

  // 1. Starting on call while today's shift is unplayed puts all 5 shift cases at the very end
  await seed(page, savedGame());
  await openQueue(page);
  await button(page, 'Take the pager').click();
  const order = await runOrder(page);
  expect(new Set(order.slice(-shiftIds.size).map((c) => c.id))).toEqual(shiftIds);
  expect(order.slice(0, -shiftIds.size).some((c) => shiftIds.has(c.id))).toBe(false);

  // 2. Continuing an older run from yesterday whose order opens with today's shift cases skips them
  const yesterday = addDays(TODAY, -1);
  const carriedOrder = [others[0], todayPack[0], todayPack[1], others[1], others[2], ...todayPack.slice(2), ...others.slice(3)];
  await seed(
    page,
    savedGame({
      shift: packOf(yesterday),
      packs: [packOf(yesterday)],
      reviews: [madeReview(others[0], others[0].kind === 'bug' ? 'caught' : 'clean-approve', { day: yesterday, mode: 'oncall', run: 'run-yesterday' })],
      onCall: {
        run: { id: 'run-yesterday', startedAt: 1000, order: carriedOrder.map((c) => c.id) },
        best: null,
      },
    })
  );
  await openQueue(page);
  await button(page, 'Continue the run').click();
  await expect(text(page, 'Page 2', true)).toBeVisible();
  await expectReviewing(page, others[1]);

  // Next page also skips today's unplayed shift cases
  await play(page, answer(others[1], true));
  await button(page, 'Next page').click();
  await expect(text(page, 'Page 3', true)).toBeVisible();
  await expectReviewing(page, others[2]);
});

test.describe('reloading an open on-call page', () => {
  test.use({ time: '23:55:00' });

  test('stays on call after midnight even when the open case becomes part of the new day’s shift', async ({ page }) => {
    const todayIds = new Set(dailyCases(TODAY).map((c) => c.id));
    const tomorrow = addDays(TODAY, 1);
    const tomorrowPack = dailyCases(tomorrow);
    const tomorrowIds = new Set(tomorrowPack.map((c) => c.id));
    const tomorrowShiftCase = tomorrowPack.find((c) => !todayIds.has(c.id))!;
    const others = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID && !todayIds.has(c.id) && !tomorrowIds.has(c.id));

    const carriedOrder = [others[0], tomorrowShiftCase, others[1], ...others.slice(2)];
    await seed(
      page,
      savedGame({
        shift: packOf(TODAY),
        packs: [packOf(TODAY)],
        reviews: [
          madeReview(others[0], others[0].kind === 'bug' ? 'caught' : 'clean-approve', {
            day: TODAY,
            mode: 'oncall',
            run: 'run-midnight',
          }),
        ],
        onCall: {
          run: { id: 'run-midnight', startedAt: 1000, order: carriedOrder.map((c) => c.id) },
          best: null,
        },
      })
    );

    await openQueue(page);
    await button(page, 'Continue the run').click();
    await expect(text(page, 'Page 2', true)).toBeVisible();
    await expectReviewing(page, tomorrowShiftCase);

    // Cross midnight so `tomorrowShiftCase` is now an unplayed shift case for the new day, then reload.
    await page.clock.fastForward('10:00');
    await page.reload();

    await expect(text(page, 'Page 2', true)).toBeVisible();
    await expect(text(page, 'From the library')).toBeHidden();
    await expect(budget(page, 3)).toBeVisible();
    await expectReviewing(page, tomorrowShiftCase);

    // Answering records the review in the on-call run and updates the error budget.
    await play(page, answer(tomorrowShiftCase, false));
    await expect(budget(page, 2)).toBeVisible();
    await expect
      .poll(async () =>
        (await readSave(page)).state.reviews
          .filter((r) => r.caseId === tomorrowShiftCase.id)
          .map((r) => `${r.mode}:${r.run ?? ''}`)
      )
      .toEqual(['oncall:run-midnight']);

    // Next page moves on without repeating the case.
    await button(page, 'Next page').click();
    await expect(text(page, 'Page 3', true)).toBeVisible();
    await expectReviewing(page, others[1]);
  });

  test('keeps a hint taken before midnight on on-call and practice pages after midnight', async ({ page }) => {
    const todayIds = new Set(dailyCases(TODAY).map((c) => c.id));
    const tomorrowIds = new Set(dailyCases(addDays(TODAY, 1)).map((c) => c.id));
    const onCallCase = caseWith(['clean-approve'], (c) => !todayIds.has(c.id) && !tomorrowIds.has(c.id));
    const practiceCase = CASES.find((c) => c.id !== TUTORIAL_CASE_ID && c !== onCallCase && !todayIds.has(c.id) && !tomorrowIds.has(c.id))!;

    await seed(
      page,
      savedGame({
        onCall: { run: { id: 'run-hint', startedAt: 1000, order: [onCallCase.id, practiceCase.id] }, best: null },
      })
    );

    // Ask for the hint on an on-call page before midnight, then leave.
    await page.goto(`/review/${onCallCase.id}?mode=oncall`);
    await expectReviewing(page, onCallCase);
    await button(page, 'Ask a teammate').click();
    await expect(text(page, onCallCase.hint)).toBeVisible();

    // Ask for the hint on a practice page before midnight, then leave.
    await page.goto(`/review/${practiceCase.id}?mode=practice`);
    await expectReviewing(page, practiceCase);
    await button(page, 'Ask a teammate').click();
    await expect(text(page, practiceCase.hint)).toBeVisible();

    await page.goto('/oncall');
    await expect(heading(page, 'On call', 1)).toBeVisible();

    // Cross midnight and come back to both pages: both hints must still be applied.
    await page.clock.fastForward('10:00');

    await page.goto(`/review/${onCallCase.id}?mode=oncall`);
    await expectReviewing(page, onCallCase);
    await expect(text(page, onCallCase.hint)).toBeVisible();
    await expect(button(page, 'Ask a teammate')).toBeHidden();
    await decide(page, onCallCase, { type: 'approve' });
    await expect(text(page, '+70 points', true)).toBeVisible();
    await expect
      .poll(async () => (await readSave(page)).state.reviews.find((r) => r.caseId === onCallCase.id)?.hintUsed)
      .toBe(true);

    await page.goto(`/review/${practiceCase.id}?mode=practice`);
    await expectReviewing(page, practiceCase);
    await expect(text(page, practiceCase.hint)).toBeVisible();
    await expect(button(page, 'Ask a teammate')).toBeHidden();
  });
});

test('stays on call when another tab finishes an earlier shift case and the open page reloads', async ({ page, context }) => {
  const todayPack = dailyCases(TODAY);
  const shiftIds = new Set(todayPack.map((c) => c.id));
  const others = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID && !shiftIds.has(c.id));
  const yesterday = addDays(TODAY, -1);

  const carriedOrder = [others[0], todayPack[0], others[1], ...todayPack.slice(1), ...others.slice(2)];
  await seed(
    page,
    savedGame({
      shift: packOf(yesterday),
      packs: [packOf(yesterday)],
      reviews: [
        madeReview(others[0], others[0].kind === 'bug' ? 'caught' : 'clean-approve', {
          day: yesterday,
          mode: 'oncall',
          run: 'run-tabs',
        }),
      ],
      onCall: {
        run: { id: 'run-tabs', startedAt: 1000, order: carriedOrder.map((c) => c.id) },
        best: null,
      },
    })
  );

  // Tab 1 continues the run: todayPack[0] is deferred, so it opens others[1] as Page 2.
  await openQueue(page);
  await button(page, 'Continue the run').click();
  await expect(text(page, 'Page 2', true)).toBeVisible();
  await expectReviewing(page, others[1]);

  // Tab 2 plays todayPack[0] in today's shift, making todayPack[0] the new nextId in run-tabs.
  const tab2 = await openTab(context);
  await openQueue(tab2);
  await row(tab2, todayPack[0]).click();
  await play(tab2, answer(todayPack[0], true));
  await tab2.close();

  // Tab 1 reloads: others[1] is no longer nextId, yet it must remain an on-call page.
  await page.reload();
  await expect(text(page, 'Page 2', true)).toBeVisible();
  await expect(text(page, 'From the library')).toBeHidden();
  await expectReviewing(page, others[1]);

  await play(page, answer(others[1], true));
  await expect
    .poll(async () =>
      (await readSave(page)).state.reviews
        .filter((r) => r.caseId === others[1].id)
        .map((r) => `${r.mode}:${r.run ?? ''}`)
    )
    .toEqual(['oncall:run-tabs']);

  // Nothing skipped: Next page now deals todayPack[0].
  await button(page, 'Next page').click();
  await expect(text(page, 'Page 3', true)).toBeVisible();
  await expectReviewing(page, todayPack[0]);
});
