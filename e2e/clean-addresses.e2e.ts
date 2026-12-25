import type { Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { dayWith, expect, expectReviewing, expectSaved, heading, madeReview, openQueue, rawSave, savedGame, seed, test as base } from './helpers';

// The game is made to be hosted on Cloudflare Pages, which redirects /about.html to /about. The local server the other
// tests use does not. A browser refuses to show a stored page that came through a redirect, so these tests
// store the game from a server that redirects, and then stop that server.

const { day, plan } = dayWith(['caught']);
const { item } = plan[0];
const review = `/review/${item.id}?mode=shift&pos=1`;

/** What the first version of the game's worker did: it stored pages by file name, just as they came. */
const FIRST_WORKER = `
const FILES = ['/index.html', '/about.html', '/review/${item.id}.html'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open('got-through-first').then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  const page = new URL(e.request.url).pathname + '.html';
  e.respondWith(fetch(e.request).catch(async () => (await caches.match(page)) || caches.match('/index.html')));
});`;

interface Host {
  url: string;
  /** every path that was answered with a redirect */
  redirected: string[];
  /** sent as /sw.js in place of the built one */
  worker: string | null;
  stop: () => Promise<void>;
}

const test = base.extend<{ host: Host; uploadedOnly: boolean }>({
  /** the host also answers 404 for what the upload to Cloudflare Pages skips, such as folders named node_modules */
  uploadedOnly: [false, { option: true }],
  host: async ({ uploadedOnly }, use, testInfo) => {
    // Not a plain import: Playwright turns those into require(), which cannot load this module.
    const { createHandler } = await import('../tools/play.mjs');
    const answer = createHandler(join(testInfo.config.rootDir, '..', 'dist'), { cleanUrls: true, uploadedOnly });
    const server = createServer((req, res) => {
      if (req.url === '/sw.js' && host.worker !== null) {
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }).end(host.worker);
        return;
      }
      res.on('finish', () => {
        if (res.statusCode === 308) host.redirected.push(req.url ?? '');
      });
      answer(req, res);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const host: Host = {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      redirected: [],
      worker: null,
      stop: () =>
        new Promise((done) => {
          server.close(() => done());
          server.closeAllConnections();
        }),
    };
    await use(host);
    await host.stop();
  },
  baseURL: async ({ host }, use) => use(host.url),
});

test.skip(({ isMobile }) => !isMobile, 'The same service worker serves every screen, and phones are where the network goes away');
test.use({ serviceWorkers: 'allow' });

/** Waits until a worker has stored the game and answers for this page. */
async function stored(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    await new Promise((done) => navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }));
  });
}

const cacheNames = (page: Page) => page.evaluate(() => caches.keys());

/** The stored addresses, and those of stored pages that a browser would refuse to show. */
const cached = (page: Page) =>
  page.evaluate(async () => {
    const paths: string[] = [];
    const unusable: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const { pathname } = new URL(request.url);
        paths.push(pathname);
        if ((await cache.match(request))?.redirected) unusable.push(pathname);
      }
    }
    return { paths, unusable };
  });

/** With the host gone, the start page, a plain page and a review open by address, and again on reload. */
async function expectPagesOffline(page: Page): Promise<void> {
  await openQueue(page);
  await page.goto('/about');
  await expect(heading(page, 'How cases are made', 1)).toBeVisible();
  await page.goto(review);
  await expectReviewing(page, item);
  await page.reload();
  await expectReviewing(page, item);
}

test('pages stored from a host that redirects .html addresses open without a network', async ({ page, host }) => {
  await seed(page, savedGame());
  await openQueue(page);
  await stored(page);

  const { paths, unusable } = await cached(page);
  expect(paths).toEqual(expect.arrayContaining(['/', '/about', `/review/${item.id}`]));
  expect(paths.filter((p) => p.endsWith('.html'))).toEqual([]);
  expect(unusable).toEqual([]);
  expect(host.redirected).toEqual([]);

  await host.stop();
  await expectPagesOffline(page);
});

test('a player with the first worker and its unusable pages moves to the new one and keeps the save', async ({ page, host }) => {
  test.slow();
  host.worker = FIRST_WORKER;
  await seed(page, savedGame({ reviews: [madeReview(item, 'caught', { day, mode: 'practice' })] }));
  await openQueue(page);
  await stored(page);
  expect(await cacheNames(page)).toEqual(['got-through-first']);
  expect((await cached(page)).unusable).toContain('/about.html');
  const save = await rawSave(page);

  host.worker = null;
  await openQueue(page);
  await expect.poll(async () => (await cacheNames(page)).includes('got-through-first'), { timeout: 30_000 }).toBe(false);
  await stored(page);
  expect(await cacheNames(page)).toEqual([expect.stringMatching(/^got-through-[0-9a-f]{12}$/)]);

  await host.stop();
  await expectPagesOffline(page);
  await expectSaved(page, [{ item, verdict: 'caught' }]);
  expect(JSON.parse((await rawSave(page))!).state.reviews).toEqual(JSON.parse(save!).state.reviews);
});

test.describe('on a host that got only what is uploaded', () => {
  test.use({ uploadedOnly: true });

  const FONTS = [
    'IBMPlexMono_400Regular', 'IBMPlexMono_500Medium', 'IBMPlexMono_600SemiBold',
    'IBMPlexSans_400Regular', 'IBMPlexSans_500Medium', 'IBMPlexSans_600SemiBold', 'IBMPlexSans_700Bold',
  ];
  /** Has the browser load every font the page declares, used on it or not, and gives the status of each. */
  const loadFonts = (page: Page) =>
    page.evaluate(async () => {
      const faces = await Promise.all([...document.fonts].map((f) => f.load().catch(() => f)));
      return Object.fromEntries(faces.map((f) => [f.family.replace(/["']/g, ''), f.status]));
    });
  const ALL_LOADED = Object.fromEntries(FONTS.map((f) => [f, 'loaded']));

  test('every file kept for offline play is there, and the fonts load with and without a network', async ({ page, host, request }) => {
    const fonts: [string, number, boolean][] = [];
    page.on('response', (r) => {
      const { pathname } = new URL(r.url());
      if (pathname.endsWith('.ttf')) fonts.push([pathname, r.status(), r.fromServiceWorker()]);
    });

    const worker = await (await request.get('/sw.js')).text();
    const files: string[] = JSON.parse(worker.match(/^const FILES = new Set\((\[.*\])\);$/m)![1]);
    expect(files.filter((f) => f.endsWith('.ttf'))).toHaveLength(FONTS.length);
    const answers = await Promise.all(files.map(async (f) => [f, (await request.get(f)).status()] as const));
    expect(answers.filter(([, status]) => status !== 200)).toEqual([]);

    await seed(page, savedGame());
    await openQueue(page);
    expect(await loadFonts(page)).toEqual(ALL_LOADED);
    expect(fonts.filter(([, status]) => status !== 200)).toEqual([]);
    expect(new Set(fonts.map(([path]) => path)).size).toBe(FONTS.length);
    await stored(page);
    expect((await cached(page)).paths.sort()).toEqual(files.map((f) => new URL(f, host.url).pathname).sort());

    await host.stop();
    fonts.length = 0;
    await openQueue(page);
    expect(await loadFonts(page)).toEqual(ALL_LOADED);
    expect(fonts.filter(([, status, fromWorker]) => status !== 200 || !fromWorker)).toEqual([]);
    expect(new Set(fonts.map(([path]) => path)).size).toBe(FONTS.length);
  });
});
