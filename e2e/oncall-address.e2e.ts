import type { Page } from '@playwright/test';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { OnCallRun } from '@/lib/game/oncall';
import type { GameCase } from '@/lib/game/types';
import { CASES, TUTORIAL_CASE_ID } from '../lib/game/cases';
import { dailyCases } from '../lib/game/daily';
import {
  button,
  decide,
  decisionFor,
  expect,
  expectReviewing,
  expectVerdict,
  heading,
  madeReview,
  openQueue,
  openTab,
  play,
  readSave,
  row,
  SAVE_KEY,
  savedGame,
  seed,
  test as base,
  text,
  TODAY,
  type Planned,
} from './helpers';

// The host sees every address the game loads, so an on-call page must not say which run it belongs to (issue #219).

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

interface Host {
  url: string;
  /** everything the host was asked for, by the pages and by the service worker */
  requests: Seen[];
  /** the file of the export that answers a path, or null */
  fileFor: (pathname: string) => string | null;
}

/** A host of its own, because only a server knows for sure what it was sent. */
const test = base.extend<{ host: Host }>({
  host: async ({}, use, testInfo) => {
    // Not a plain import: Playwright turns those into require(), which cannot load this module.
    const { createHandler, resolveFile } = await import('../tools/play.mjs');
    const dist = join(testInfo.config.rootDir, '..', 'dist');
    const answer = createHandler(dist);
    const requests: Seen[] = [];
    const server = createServer((req, res) => {
      requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
      answer(req, res);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    await use({
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      requests,
      fileFor: (pathname) => resolveFile(dist, pathname),
    });
    await new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
  },
});

/** Everything that may follow the `?`. Each value is one of a few that all players share. */
const QUERY: Record<string, RegExp> = {
  mode: /^(?:shift|practice|oncall)$/,
  // The place in a shift, not a count of anything the player did.
  pos: /^[1-5]$/,
  retry: /^1$/,
};

/** What in an address is not the same for every player: a path that is no file of the game, or an unknown query. */
function unknownParts(address: string, host: Host): string[] {
  const url = new URL(address, host.url);
  const bad = [...url.searchParams].filter(([name, value]) => !Object.hasOwn(QUERY, name) || !QUERY[name].test(value)).map(([name, value]) => `${name}=${value}`);
  if (url.origin !== host.url) bad.push(url.origin);
  if (!host.fileFor(decodeURIComponent(url.pathname))) bad.push(url.pathname);
  if (url.hash) bad.push(url.hash);
  return bad;
}

/**
 * Every address the game gives the browser, at the moment it does. The review page takes a number out of its own
 * address, so the address is already clean by the time a test could look at it.
 */
async function recordAddresses(page: Page): Promise<string[]> {
  const given: string[] = [];
  await page.exposeFunction('addressGiven', (url: string) => void given.push(url));
  await page.addInitScript(() => {
    const { addressGiven } = window as unknown as { addressGiven: (url: string) => void };
    for (const name of ['pushState', 'replaceState'] as const) {
      const original = History.prototype[name];
      History.prototype[name] = function (state, title, url) {
        if (url != null) addressGiven(new URL(url, location.href).href);
        return original.call(this, state, title, url);
      };
    }
  });
  page.on('framenavigated', (frame) => given.push(frame.url()));
  return given;
}

/**
 * Every value a screen is opened with. The review page takes an old number out so soon that the router may never give
 * the browser the address that had it. But the router decodes each value for the screen first, and that shows here.
 */
async function recordValues(page: Page): Promise<string[]> {
  const values: string[] = [];
  await page.exposeFunction('valueDecoded', (value: string) => void values.push(value));
  await page.addInitScript(() => {
    const w = window as unknown as { valueDecoded: (value: string) => void };
    const original = window.decodeURIComponent;
    window.decodeURIComponent = (value) => {
      w.valueDecoded(String(value));
      return original(value);
    };
  });
  return values;
}

/** Where the links on the page lead, those of screens further back included, without the ones to other sites. */
const linksOn = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>('a[href]')]
      // "Skip to content" never becomes an address.
      .filter((a) => a.origin === location.origin && a.getAttribute('href') !== '#content')
      .map((a) => a.href)
  );

const onCallUrl = (item: GameCase) => `/review/${item.id}?mode=oncall`;
const addressOf = (page: Page) => page.evaluate(() => location.pathname + location.search + location.hash);

const wrong = (item: GameCase): Planned => {
  const verdict = item.kind === 'bug' ? 'got-through' : 'false-alarm';
  return { item, verdict, decision: decisionFor(item, verdict)! };
};

/** Cases outside today's shift, in the order of the runs below. Each can be answered wrong. */
const shiftIds = new Set(dailyCases(TODAY).map((c) => c.id));
const order = CASES.filter((c) => c.id !== TUTORIAL_CASE_ID && !shiftIds.has(c.id) && decisionFor(c, wrong(c).verdict)).slice(0, 6);
const runOf = (id: string, startedAt: number, cases = order): OnCallRun => ({ id, startedAt, order: cases.map((c) => c.id) });
const OLD = runOf('run-1000', 1000);
const NEW = runOf('run-2000', 2000);
const during = (run: OnCallRun, answered = 1) =>
  savedGame({
    reviews: order.slice(0, answered).map((c) => madeReview(c, wrong(c).verdict, { day: TODAY, mode: 'oncall', run: run.id })),
    onCall: { run, best: null },
  });

/** The mode and run of every saved review of a case. */
const filedUnder = async (page: Page, item: GameCase) =>
  (await readSave(page)).state.reviews.filter((r) => r.caseId === item.id).map((r) => `${r.mode}:${r.run ?? ''}`);

async function expectOnCall(page: Page, item: GameCase, pos: number): Promise<void> {
  await expect(text(page, `Page ${pos}`, true)).toBeVisible();
  await expectReviewing(page, item);
}

async function expectPractice(page: Page, item: GameCase): Promise<void> {
  await expect(text(page, 'From the library', true)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 }).filter({ visible: true })).toBeVisible();
  await expect(text(page, /^Page \d+$/)).toBeHidden();
  expect(new URL(page.url()).pathname).toBe(`/review/${item.id}`);
}

test.describe('what the host is sent during a run', () => {
  test.use({ serviceWorkers: 'allow', baseURL: async ({ host }, use) => use(host.url) });

  test('no request and no address says which run, visit or device it is', async ({ page, host }) => {
    test.slow();
    const given = await recordAddresses(page);
    const values = await recordValues(page);
    const links: string[] = [];
    const readLinks = async () => void links.push(...(await linksOn(page)));
    await seed(page, savedGame());
    await openQueue(page);
    // From here on the service worker answers, and asks the host for each page itself.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (navigator.serviceWorker.controller) return;
      await new Promise((done) => navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }));
    });

    await button(page, 'Take the pager').click();
    await expect(text(page, 'Page 1', true)).toBeVisible();
    await expect.poll(async () => (await readSave(page)).state.onCall.run?.id).toBeTruthy();
    const run = (await readSave(page)).state.onCall.run!;
    const cases = run.order.map((id) => CASES.find((c) => c.id === id)!);

    // A wrong answer, a reload of an open page and of an answered one, a break, Back, Forward, and the end of the run.
    await readLinks();
    await play(page, wrong(cases[0]));
    await readLinks();
    await page.reload();
    await expectVerdict(page, wrong(cases[0]).verdict, 0);
    await button(page, 'Next page').click();
    await expectOnCall(page, cases[1], 2);
    await readLinks();
    await page.reload();
    await expectOnCall(page, cases[1], 2);
    await page.goBack();
    await expect(heading(page, 'Today’s shift')).toBeVisible();
    await readLinks();
    await page.goForward();
    await expectOnCall(page, cases[1], 2);
    await play(page, wrong(cases[1]));
    await button(page, 'Take a break').click();
    await expect(row(page, cases[1])).toBeVisible();
    await readLinks();
    await button(page, 'Continue the run').click();
    await play(page, wrong(cases[2]));
    await button(page, 'See how the run went').click();
    await expect(heading(page, 'Out of error budget')).toBeVisible();
    await readLinks();
    await row(page, cases[0]).click();
    await expectVerdict(page, wrong(cases[0]).verdict, 0);
    await readLinks();
    await page.reload();
    await expectVerdict(page, wrong(cases[0]).verdict, 0);

    const pages = host.requests.map((r) => r.url).filter((url) => url.startsWith('/review/') && url.includes('?'));
    expect.soft([...new Set(pages)].sort(), 'pages asked from the host').toEqual([onCallUrl(cases[0]), onCallUrl(cases[1])].sort());
    const strange = (addresses: string[]) =>
      [...new Set(addresses)].map((address) => ({ address, unknown: unknownParts(address, host) })).filter((a) => a.unknown.length);
    expect.soft(strange(host.requests.flatMap((r) => [r.url, r.headers.referer ?? '/'])), 'sent to the host').toEqual([]);
    expect.soft(strange(given), 'given to the browser').toEqual([]);
    expect.soft(strange(links), 'in a link').toEqual([]);
    expect.soft([...new Set(values)].filter((value) => value.includes(String(run.startedAt))), 'handed to a screen').toEqual([]);
    // Nor does anything else in the requests, wherever it might be put.
    expect(host.requests.filter((r) => JSON.stringify(r).includes(String(run.startedAt)) || r.headers.cookie !== undefined || r.method !== 'GET')).toEqual([]);

    // The run went to three pages, and the On call screen linked to all of them. If not, the lists above saw nothing.
    for (const c of cases.slice(0, 3)) {
      expect(given).toContain(host.url + onCallUrl(c));
      expect(links).toContain(host.url + onCallUrl(c));
      expect(values).toContain(c.id);
    }
  });

  test('the check above finds a number, an id, an unknown path and a fragment', async ({ host }) => {
    const review = `/review/${order[0].id}`;
    for (const fine of ['/', '/oncall', '/sw.js', review, `${review}?mode=oncall`, `${review}?mode=shift&pos=5`, `${review}?mode=practice&retry=1`])
      expect(unknownParts(fine, host)).toEqual([]);
    for (const bad of [
      `${review}?mode=oncall&run=run-1798182045116`,
      `${review}?mode=1798182045116`,
      `${review}?mode=shift&pos=1798182045116`,
      `${review}?v=3f47aeef-713f-477c-82d2-b23748f2d7e6`,
      `${review}/1798182045116`,
      `${review}?mode=oncall#run-1798182045116`,
    ])
      expect(unknownParts(bad, host), bad).toHaveLength(1);
  });
});

test.describe('an on-call page', () => {
  test.skip(({ isMobile }) => isMobile, 'Nothing here depends on the size of the screen');

  test('is still the same page after a reload, with its place, its budget and its hint', async ({ page }) => {
    await seed(page, during(OLD));
    await page.goto('/oncall');
    await button(page, 'Continue the run').click();
    await expectOnCall(page, order[1], 2);
    await button(page, 'Ask a teammate').click();
    await expect(text(page, order[1].hint)).toBeVisible();
    await page.reload();
    await expectOnCall(page, order[1], 2);
    await expect(text(page, order[1].hint)).toBeVisible();
    await expect(page.getByRole('img', { name: 'Error budget: 2 of 3 left', exact: true })).toBeVisible();
    expect(await addressOf(page)).toBe(onCallUrl(order[1]));
    await play(page, wrong(order[1]), { diagnosis: false });
    expect(await filedUnder(page, order[1])).toEqual([`oncall:${OLD.id}`]);
  });

  for (const reload of [false, true]) {
    test(`comes back with Back and Forward${reload ? ', also after a reload' : ''}`, async ({ page }) => {
      // Back works only once the game has taken over the page, so what was on it is waited for.
      const maybeReload = async (shown: () => Promise<void>) => {
        if (!reload) return;
        await page.reload();
        await shown();
      };
      await seed(page, savedGame({ onCall: { run: OLD, best: null } }));
      await page.goto('/oncall');
      await button(page, 'Take the pager').click();
      await expect(text(page, 'Page 1', true)).toBeVisible();
      const cases = (await readSave(page)).state.onCall.run!.order.map((id) => CASES.find((c) => c.id === id)!);
      await maybeReload(() => expectOnCall(page, cases[0], 1));
      await page.goBack();
      await expect(button(page, 'Take the pager')).toBeVisible();
      await page.goForward();
      await expectOnCall(page, cases[0], 1);
      await maybeReload(() => expectOnCall(page, cases[0], 1));
      await play(page, wrong(cases[0]));
      await button(page, 'Next page').click();
      await expectOnCall(page, cases[1], 2);
      await maybeReload(() => expectOnCall(page, cases[1], 2));
      await page.goBack();
      await expect(text(page, '1 page handled, 0 went well')).toBeVisible();
      await row(page, cases[0]).click();
      await expectVerdict(page, wrong(cases[0]).verdict, 0);
      await maybeReload(() => expectVerdict(page, wrong(cases[0]).verdict, 0));
      await page.goBack();
      await expect(text(page, '1 page handled, 0 went well')).toBeVisible();
      await page.goForward();
      await expectVerdict(page, wrong(cases[0]).verdict, 0);
      await expect(text(page, 'Page 1', true)).toBeVisible();
    });
  }

  test('that is opened in a new tab is the page the run waits at, or one it has an answer for, and nothing else', async ({ page, context }) => {
    await seed(page, during(OLD));
    await page.goto(onCallUrl(order[1]));
    await expectOnCall(page, order[1], 2);
    await page.goto(onCallUrl(order[0]));
    await expectVerdict(page, wrong(order[0]).verdict, 0);
    await expect(text(page, 'Page 1', true)).toBeVisible();
    // Every case is somewhere in the order of a run. That alone does not make an old address a page of this one.
    const other = await openTab(context);
    await other.goto(onCallUrl(order[3]));
    await expectReviewing(other, order[3]);
    await expectPractice(other, order[3]);
  });

  for (const [what, save] of [
    ['without a run', savedGame()],
    ['after the run ended', during(OLD, 3)],
  ] as const) {
    test(`that is opened ${what} is practice, and stays practice`, async ({ page }) => {
      await seed(page, save);
      await page.goto(onCallUrl(order[4]));
      await expectReviewing(page, order[4]);
      await expectPractice(page, order[4]);
      await page.reload();
      await expectReviewing(page, order[4]);
      await expectPractice(page, order[4]);
      await decide(page, order[4], wrong(order[4]).decision);
      await expect.poll(() => filedUnder(page, order[4])).toEqual(['practice:']);
    });
  }
});

test.describe('a page whose run was replaced in another tab', () => {
  test.skip(({ isMobile }) => isMobile, 'Nothing here depends on the size of the screen');

  /** One tab has the first page of a run open. Another starts a new run, which happens to open with the same case. */
  async function replacedElsewhere(page: Page, other: Page): Promise<void> {
    await seed(page, savedGame({ onCall: { run: OLD, best: null } }));
    await page.goto(onCallUrl(order[0]));
    await expectOnCall(page, order[0], 1);
    await other.goto('/manifest.json');
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [SAVE_KEY, JSON.stringify(savedGame({ onCall: { run: NEW, best: null } }))] as const);
  }

  test('does not answer for the new run', async ({ page, context }) => {
    await replacedElsewhere(page, await openTab(context));
    await play(page, wrong(order[0]));
    await expect.poll(() => filedUnder(page, order[0])).toEqual([`oncall:${OLD.id}`]);
    await expect(button(page, 'Next page')).toBeHidden();
    await expect(button(page, 'See how the run went')).toBeVisible();
    expect((await readSave(page)).state.onCall.run?.id).toBe(NEW.id);
  });

  test('is practice after a reload, and a page of the new run once that is continued', async ({ page, context }) => {
    const other = await openTab(context);
    await replacedElsewhere(page, other);
    await page.reload();
    await expectReviewing(page, order[0]);
    await expectPractice(page, order[0]);

    // The tab that knows nothing of the old run opens the same address in the new one.
    await other.goto(onCallUrl(order[0]));
    await expectOnCall(other, order[0], 1);

    // And so does this one, when the player asks for the run and not for an old page.
    await seed(page, during(NEW));
    await page.goto('/oncall');
    await button(page, 'Continue the run').click();
    await expectOnCall(page, order[1], 2);
    await page.reload();
    await expectOnCall(page, order[1], 2);
  });
});

test.describe('an address from before, with the number of the run in it', () => {
  test.skip(({ isMobile }) => isMobile, 'Nothing here depends on the size of the screen');

  test('opens its page, with the hint asked for then, and loses the number without a new step in the history', async ({ page }) => {
    await seed(page, during(OLD));
    // Not the page the run waits at: only the number says that it is one.
    const item = order[2];
    await page.evaluate(
      ([key, value]) => sessionStorage.setItem(key, value),
      [`got-through-attempt:oncall|${item.id}|${OLD.id}||${TODAY}`, JSON.stringify({ ms: 42_000, hintUsed: true })] as const
    );
    await page.goto('/oncall');
    await expect(button(page, 'Continue the run')).toBeVisible();
    await page.goto(`${onCallUrl(item)}&run=${OLD.id}`);
    await expectOnCall(page, item, 2);
    await expect(text(page, item.hint)).toBeVisible();
    await expect.poll(() => addressOf(page)).toBe(onCallUrl(item));

    await page.reload();
    await expectOnCall(page, item, 2);
    await page.goBack();
    await expect(button(page, 'Continue the run')).toBeVisible();
    await page.goForward();
    await expectOnCall(page, item, 2);
    expect(await addressOf(page)).toBe(onCallUrl(item));
    await play(page, wrong(item), { diagnosis: false });
    const saved = (await readSave(page)).state.reviews.find((r) => r.caseId === item.id)!;
    expect(saved).toMatchObject({ mode: 'oncall', run: OLD.id, hintUsed: true });
    expect(saved.seconds).toBeGreaterThanOrEqual(42);
  });

  const waiting = savedGame({ onCall: { run: NEW, best: null } });
  for (const [what, save, number, shown] of [
    ['another run, even if the new one waits at the same case', waiting, OLD.id, 'practice'],
    ['no run at all', waiting, 'nonsense', 'practice'],
    ['nothing', waiting, '', 'practice'],
    ['a run when there is none', savedGame(), OLD.id, 'practice'],
    ['a run when nothing was ever saved', null, OLD.id, 'practice'],
    // Its number is right, so the address stays. The run has no open pages left.
    ['a run that has ended', during(OLD, 3), OLD.id, 'oncall'],
  ] as const) {
    test(`of ${what} opens practice, now and after a reload, and loses the number too`, async ({ page }) => {
      const item = save?.state.reviews.length ? order[4] : order[0];
      if (save) await seed(page, save);
      await page.goto(`${onCallUrl(item)}&run=${number}`);
      await expectReviewing(page, item);
      await expectPractice(page, item);
      await expect.poll(() => addressOf(page)).toBe(`/review/${item.id}?mode=${shown}`);
      await page.reload();
      await expectReviewing(page, item);
      await expectPractice(page, item);
      await decide(page, item, wrong(item).decision);
      await expect.poll(() => filedUnder(page, item)).toEqual(['practice:']);
      expect((await readSave(page)).state.onCall.run).toEqual(save?.state.onCall.run ?? null);
    });
  }

  for (const [what, number] of [
    ['another run', OLD.id],
    ['no run at all', 'nonsense'],
  ] as const) {
    test(`of ${what} leaves the page of the current run, one step back, on call`, async ({ page }) => {
      const item = order[1];
      await seed(page, during(NEW));
      await page.goto('/oncall');
      await button(page, 'Continue the run').click();
      await expectOnCall(page, item, 2);
      await page.goto(`${onCallUrl(item)}&run=${number}`);
      await expectReviewing(page, item);
      await expectPractice(page, item);

      await page.goBack();
      await expectOnCall(page, item, 2);
      await expect(page.getByRole('img', { name: 'Error budget: 2 of 3 left', exact: true })).toBeVisible();
      await play(page, wrong(item), { diagnosis: false });
      expect(await filedUnder(page, item)).toEqual([`oncall:${NEW.id}`]);
    });
  }
});
