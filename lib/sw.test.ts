/// <reference types="bun" />
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeServiceWorker } from '../tools/make_sw.mjs';
import { buildManifest, extractHtmlAssets, shouldInclude, toUrl } from '../tools/sw_manifest.mjs';
import { handleFetch, NAV_TIMEOUT_MS, pageFor, precache } from '../tools/sw_runtime.mjs';

const ORIGIN = 'https://got-through.test';
const FONT_REL = 'assets/node_modules/@expo-google-fonts/ibm-plex-mono/400Regular/IBMPlexMono_400Regular.ttf';
const FONT_URL = `/${FONT_REL}`;
const ENTRY_REL = '_expo/static/js/web/entry-abc123.js';
const ENTRY_URL = `/${ENTRY_REL}`;
const CSS_REL = '_expo/static/css/global-def456.css';
const CSS_URL = `/${CSS_REL}`;

const tempDirs: string[] = [];

function makeTempDist(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'got-through-sw-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function sampleDistFiles(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    'index.html': `<!doctype html>
<html>
<head>
  <link rel="manifest" href="/manifest.json" />
  <link rel="apple-touch-icon" href="/icon-192.png" />
  <link rel="stylesheet" href="${CSS_URL}" />
  <style>@font-face { font-family: "IBM Plex Mono"; src: url(${FONT_URL}) format("truetype"); }</style>
  <script src="${ENTRY_URL}" defer></script>
</head>
<body><a href="/practice">Practice</a><a href="https://example.com">External</a></body>
</html>`,
    'practice.html': '<html><body>Practice</body></html>',
    'manifest.json': '{"name":"Got Through"}',
    'icon-192.png': 'PNG',
    [ENTRY_REL]: 'console.log("app");',
    [CSS_REL]: 'body { margin: 0; }',
    [FONT_REL]: 'TTF-BYTES',
    'assets/spaced icon.png': 'SPACED',
    // Files that must be excluded from precache:
    '_expo/.routes.json': '{}',
    '.DS_Store': 'junk',
    '_sitemap.html': '<html>sitemap</html>',
    '+not-found.html': '<html>404</html>',
    'review/[id].html': '<html>template</html>',
    '(tabs)/index.html': '<html>tabs index</html>',
    '(tabs)/practice.html': '<html>tabs practice</html>',
    'metadata.json': '{}',
    'sw.js': '// old worker',
    '_expo/static/js/web/entry-abc123.js.map': '{}',
    ...overrides,
  };
}

class FakeCache {
  readonly entries = new Map<string, Response>();

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = typeof request === 'string' ? request : request instanceof URL ? request.href : request.url;
    this.entries.set(key, response);
  }

  async match(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<Response | undefined> {
    const raw = typeof request === 'string' ? request : request instanceof URL ? request.href : request.url;
    const url = new URL(raw, ORIGIN);
    if (options?.ignoreSearch) url.search = '';
    const hit = this.entries.get(url.href);
    return hit ? hit.clone() : undefined;
  }
}

class FakeCacheStorage {
  readonly stores = new Map<string, FakeCache>();

  async has(name: string): Promise<boolean> {
    return this.stores.has(name);
  }

  async open(name: string): Promise<FakeCache> {
    let cache = this.stores.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.stores.set(name, cache);
    }
    return cache;
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }

  async match(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<Response | undefined> {
    for (const cache of this.stores.values()) {
      const hit = await cache.match(request, options);
      if (hit) return hit;
    }
    return undefined;
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('service worker manifest (#15)', () => {
  it('keeps literal @ in font URLs and encodes spaces', () => {
    expect(toUrl(FONT_REL)).toBe(FONT_URL);
    expect(toUrl(FONT_REL)).not.toContain('%40');
    expect(toUrl('assets/spaced icon.png')).toBe('/assets/spaced%20icon.png');
  });

  it('skips dotfiles, sitemap, not-found, route groups, template routes, maps, and metadata', () => {
    expect(shouldInclude('_expo/.routes.json')).toBe(false);
    expect(shouldInclude('.DS_Store')).toBe(false);
    expect(shouldInclude('_sitemap.html')).toBe(false);
    expect(shouldInclude('+not-found.html')).toBe(false);
    expect(shouldInclude('(tabs)/index.html')).toBe(false);
    expect(shouldInclude('review/[id].html')).toBe(false);
    expect(shouldInclude('_expo/static/js/web/entry-abc123.js.map')).toBe(false);
    expect(shouldInclude('metadata.json')).toBe(false);
    expect(shouldInclude('sw.js')).toBe(false);

    expect(shouldInclude('index.html')).toBe(true);
    expect(shouldInclude('practice.html')).toBe(true);
    expect(shouldInclude(FONT_REL)).toBe(true);
    expect(shouldInclude(ENTRY_REL)).toBe(true);
  });

  it('includes every index.html href, src, and url() path verbatim and excludes unwanted files', () => {
    const dir = makeTempDist(sampleDistFiles());
    const manifest = buildManifest(dir);

    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    const htmlAssets = extractHtmlAssets(html);
    expect(htmlAssets).toContain('/manifest.json');
    expect(htmlAssets).toContain('/icon-192.png');
    expect(htmlAssets).toContain(CSS_URL);
    expect(htmlAssets).toContain(FONT_URL);
    expect(htmlAssets).toContain(ENTRY_URL);
    for (const asset of htmlAssets) {
      expect(manifest.urls).toContain(asset);
    }

    expect(manifest.urls).toContain('/assets/spaced%20icon.png');
    expect(manifest.urls).toContain('/practice');
    expect(manifest.urls.some((u) => u.endsWith('.html'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('%40'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('/.'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('_sitemap'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('(tabs)'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('[id]') || u.includes('%5Bid%5D'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('not-found'))).toBe(false);

    expect(manifest.required).toContain('/');
    expect(manifest.required).toContain(ENTRY_URL);
    expect(manifest.required).toContain(CSS_URL);
    expect(manifest.required).not.toContain('/practice');
    expect(manifest.required).not.toContain('/icon-192.png');
  });

  it('fails the build when index.html references an asset missing from FILES', () => {
    const dir = makeTempDist(
      sampleDistFiles({
        'index.html': '<html><head><link rel="stylesheet" href="/_expo/static/css/missing.css" /></head></html>',
      }),
    );
    expect(() => buildManifest(dir)).toThrow(/missing from precache list.*missing\.css/);
  });

  it('produces the exact same cache name from two different folders with identical files', () => {
    const files = sampleDistFiles();
    const dirA = makeTempDist(files);
    const dirB = makeTempDist(files);
    expect(dirA).not.toBe(dirB);

    const manifestA = buildManifest(dirA);
    const manifestB = buildManifest(dirB);
    expect(manifestA.version).toBe(manifestB.version);
    expect(manifestA.cacheName).toBe(manifestB.cacheName);

    const dirC = makeTempDist(sampleDistFiles({ 'practice.html': '<html><body>Updated</body></html>' }));
    const manifestC = buildManifest(dirC);
    expect(manifestC.version).not.toBe(manifestA.version);
  });
});

describe('service worker precache reliability (#15)', () => {
  it('still completes install when an optional file fails to fetch', async () => {
    const files = new Set(['/', ENTRY_URL, FONT_URL, '/practice', '/icon-192.png']);
    const required = new Set(['/', ENTRY_URL]);
    const cache = new FakeCache();

    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === '/icon-192.png') return new Response('missing', { status: 404 });
      if (url.pathname === '/practice') throw new TypeError('network error');
      return new Response(`body:${url.pathname}`, { status: 200 });
    }) as typeof fetch;

    await precache(cache as unknown as Cache, { files, required, origin: ORIGIN, fetchImpl: fakeFetch });

    expect(await cache.match(`${ORIGIN}/`)).toBeDefined();
    expect(await cache.match(`${ORIGIN}${ENTRY_URL}`)).toBeDefined();
    expect(await cache.match(`${ORIGIN}${FONT_URL}`)).toBeDefined();
    expect(await cache.match(`${ORIGIN}/icon-192.png`)).toBeUndefined();
    expect(await cache.match(`${ORIGIN}/practice`)).toBeUndefined();
  });

  it('fails install when the start page or an entry bundle fails to fetch', async () => {
    const files = new Set(['/', ENTRY_URL, FONT_URL]);
    const required = new Set(['/', ENTRY_URL]);

    const missingIndexFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === '/') return new Response('gone', { status: 500 });
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    await expect(
      precache(new FakeCache() as unknown as Cache, { files, required, origin: ORIGIN, fetchImpl: missingIndexFetch }),
    ).rejects.toThrow(/Precache failed/);

    const missingEntryFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === ENTRY_URL) throw new TypeError('offline');
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    await expect(
      precache(new FakeCache() as unknown as Cache, { files, required, origin: ORIGIN, fetchImpl: missingEntryFetch }),
    ).rejects.toThrow(/offline/);
  });

  it('writes a self-contained dist/sw.js that caches and serves fonts with literal @ offline', async () => {
    const dir = makeTempDist(sampleDistFiles());
    const info = writeServiceWorker(dir);
    const source = readFileSync(join(dir, 'sw.js'), 'utf8');

    expect(source).not.toMatch(/^\s*(import|export)\b/m);
    expect(source).toContain(JSON.stringify(FONT_URL));

    // Execute the generated single-file worker inside a minimal sandbox.
    const listeners = new Map<string, (e: any) => void>();
    const fakeCaches = new FakeCacheStorage();
    let networkOnline = true;
    const fakeFetch = (async (input: RequestInfo | URL) => {
      if (!networkOnline) throw new TypeError('offline');
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return new Response(`served:${url.pathname}`, { status: 200 });
    }) as typeof fetch;

    const fakeSelf = {
      addEventListener: (type: string, fn: (e: any) => void) => listeners.set(type, fn),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    };

    const runWorker = new Function('self', 'caches', 'fetch', 'location', source);
    runWorker(fakeSelf, fakeCaches, fakeFetch, { origin: ORIGIN });

    let installDone: Promise<unknown> | undefined;
    listeners.get('install')!({ waitUntil: (p: Promise<unknown>) => (installDone = p) });
    await installDone;

    networkOnline = false;
    let fetchPromise: Promise<Response> | undefined;
    listeners.get('fetch')!({
      request: new Request(`${ORIGIN}${FONT_URL}`),
      respondWith: (p: Promise<Response>) => (fetchPromise = p),
    });
    const res = await fetchPromise!;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(`served:${FONT_URL}`);
    expect(info.cacheName).toMatch(/^got-through-[0-9a-f]{12}$/);
  });
});

function makeFakeTimers() {
  let nextId = 1;
  const scheduled = new Map<number, { fn: () => void; ms: number }>();
  const cleared: number[] = [];

  const setTimer = ((fn: () => void, ms: number) => {
    const id = nextId++;
    scheduled.set(id, { fn, ms });
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;

  const clearTimer = ((id: ReturnType<typeof setTimeout>) => {
    const num = id as unknown as number;
    cleared.push(num);
    scheduled.delete(num);
  }) as unknown as typeof clearTimeout;

  const flushNext = () => {
    const first = scheduled.entries().next();
    if (first.done) throw new Error('No pending timers');
    const [id, entry] = first.value;
    scheduled.delete(id);
    entry.fn();
  };

  return { setTimer, clearTimer, scheduled, cleared, flushNext };
}

function navRequest(path: string, origin = ORIGIN): Request {
  return { url: `${origin}${path}`, method: 'GET', mode: 'navigate' } as unknown as Request;
}

describe('service worker fresh precache and navigation fallback (#16)', () => {
  it('bypasses the HTTP cache on every install request', async () => {
    const files = new Set(['/', ENTRY_URL, '/practice', FONT_URL]);
    const required = new Set(['/', ENTRY_URL]);
    const cache = new FakeCache();
    const seen: { url: string; cache: RequestCache }[] = [];

    const fakeFetch = (async (input: RequestInfo | URL) => {
      const req = input as Request;
      seen.push({ url: req.url, cache: req.cache });
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    await precache(cache as unknown as Cache, { files, required, origin: ORIGIN, fetchImpl: fakeFetch });

    expect(seen.length).toBe(files.size);
    for (const entry of seen) {
      expect(entry.cache).toBe('reload');
    }
  });

  it('resolves .html URLs, clean routes, trailing slashes, and root in pageFor', () => {
    const files = new Set(['/', '/practice', '/about', '/guide/', '/both', '/both/', '/icon.png']);
    expect(pageFor('/practice.html', files)).toBe('/practice');
    expect(pageFor('/practice.html/', files)).toBe('/practice');
    expect(pageFor('/practice', files)).toBe('/practice');
    expect(pageFor('/practice/', files)).toBe('/practice');
    expect(pageFor('/', files)).toBe('/');
    expect(pageFor('//', files)).toBe('/');
    expect(pageFor('/index.html', files)).toBe('/');
    expect(pageFor('/index', files)).toBe('/');
    expect(pageFor('/guide', files)).toBe('/guide/');
    expect(pageFor('/guide/', files)).toBe('/guide/');
    expect(pageFor('/guide/index.html', files)).toBe('/guide/');
    expect(pageFor('/both', files)).toBe('/both');
    expect(pageFor('/both/', files)).toBe('/both/');
    expect(pageFor('/icon.png', files)).toBe('/icon.png');
    expect(pageFor('/review/some-bug', files)).toBeNull();
    expect(pageFor('/review/index-out-of-range', files)).toBeNull();
  });

  it('falls back to the cached page on navigation timeout and ignores late network responses', async () => {
    const files = new Set(['/', '/practice']);
    const cachesApi = new FakeCacheStorage();
    const c = await cachesApi.open('got-through-test');
    await c.put(`${ORIGIN}/practice`, new Response('cached-practice', { status: 200 }));
    await c.put(`${ORIGIN}/`, new Response('cached-index', { status: 200 }));

    const timers = makeFakeTimers();
    let resolveNetwork!: (res: Response) => void;
    const fakeFetch = (() => new Promise<Response>((r) => (resolveNetwork = r))) as unknown as typeof fetch;

    const resPromise = handleFetch(navRequest('/practice.html'), {
      files,
      origin: ORIGIN,
      cachesApi: cachesApi as unknown as CacheStorage,
      fetchImpl: fakeFetch,
      timeoutMs: NAV_TIMEOUT_MS,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    })!;

    expect(timers.scheduled.size).toBe(1);
    expect([...timers.scheduled.values()][0].ms).toBe(NAV_TIMEOUT_MS);

    timers.flushNext();
    const res = await resPromise;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('cached-practice');

    // A late network response arriving after timeout must cancel cleanly and not throw.
    let cancelled = false;
    const lateStream = new ReadableStream({
      cancel() {
        cancelled = true;
      },
    });
    resolveNetwork(new Response(lateStream, { status: 200 }));
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelled).toBe(true);
  });

  it('ignores a late network rejection after the cached timeout fallback already won', async () => {
    const files = new Set(['/']);
    const cachesApi = new FakeCacheStorage();
    const c = await cachesApi.open('got-through-test');
    await c.put(`${ORIGIN}/`, new Response('cached-index', { status: 200 }));

    const timers = makeFakeTimers();
    let rejectNetwork!: (err: Error) => void;
    const fakeFetch = (() => new Promise<Response>((_, rej) => (rejectNetwork = rej))) as unknown as typeof fetch;

    const resPromise = handleFetch(navRequest('/'), {
      files,
      origin: ORIGIN,
      cachesApi: cachesApi as unknown as CacheStorage,
      fetchImpl: fakeFetch,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    })!;

    timers.flushNext();
    expect(await (await resPromise).text()).toBe('cached-index');

    rejectNetwork(new TypeError('late network failure'));
    await Promise.resolve();
    await Promise.resolve();
  });

  it('waits for the network instead of failing when timeout fires with no cached page', async () => {
    const files = new Set(['/', '/practice']);
    const cachesApi = new FakeCacheStorage(); // completely empty cache

    const timers = makeFakeTimers();
    let resolveNetwork!: (res: Response) => void;
    const fakeFetch = (() => new Promise<Response>((r) => (resolveNetwork = r))) as unknown as typeof fetch;

    let resolved = false;
    const resPromise = handleFetch(navRequest('/practice'), {
      files,
      origin: ORIGIN,
      cachesApi: cachesApi as unknown as CacheStorage,
      fetchImpl: fakeFetch,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    })!.then((res) => {
      resolved = true;
      return res;
    });

    timers.flushNext();
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toBe(false);

    resolveNetwork(new Response('slow-network-ok', { status: 200 }));
    const res = await resPromise;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('slow-network-ok');
  });

  it('falls back to cache on 5xx responses and passes 4xx responses through', async () => {
    const files = new Set(['/', '/practice']);
    const cachesApi = new FakeCacheStorage();
    const c = await cachesApi.open('got-through-test');
    await c.put(`${ORIGIN}/practice`, new Response('cached-practice', { status: 200 }));
    await c.put(`${ORIGIN}/`, new Response('cached-index', { status: 200 }));

    // 5xx -> cached copy
    const timers5xx = makeFakeTimers();
    const res503 = await handleFetch(navRequest('/practice.html'), {
      files,
      origin: ORIGIN,
      cachesApi: cachesApi as unknown as CacheStorage,
      fetchImpl: (async () => new Response('Bad Gateway', { status: 502 })) as unknown as typeof fetch,
      setTimer: timers5xx.setTimer,
      clearTimer: timers5xx.clearTimer,
    })!;
    expect(res503.status).toBe(200);
    expect(await res503.text()).toBe('cached-practice');
    expect(timers5xx.scheduled.size).toBe(0);

    // 4xx -> pass through without replacing with cache
    const timers4xx = makeFakeTimers();
    const res404 = await handleFetch(navRequest('/practice'), {
      files,
      origin: ORIGIN,
      cachesApi: cachesApi as unknown as CacheStorage,
      fetchImpl: (async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch,
      setTimer: timers4xx.setTimer,
      clearTimer: timers4xx.clearTimer,
    })!;
    expect(res404.status).toBe(404);
    expect(await res404.text()).toBe('Not Found');
    expect(timers4xx.scheduled.size).toBe(0);
  });

  it('returns fast 200 responses and cancels the timeout timer', async () => {
    const files = new Set(['/']);
    const cachesApi = new FakeCacheStorage();
    const timers = makeFakeTimers();

    const res = await handleFetch(navRequest('/'), {
      files,
      origin: ORIGIN,
      cachesApi: cachesApi as unknown as CacheStorage,
      fetchImpl: (async () => new Response('fresh-home', { status: 200 })) as unknown as typeof fetch,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    })!;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('fresh-home');
    expect(timers.scheduled.size).toBe(0);
    expect(timers.cleared.length).toBe(1);
  });

  it('leaves non-GET and cross-origin requests untouched', () => {
    const files = new Set(['/', '/practice']);
    const cachesApi = new FakeCacheStorage();
    const fakeFetch = (() => {
      throw new Error('should not fetch');
    }) as unknown as typeof fetch;

    const postReq = new Request(`${ORIGIN}/practice`, { method: 'POST' });
    expect(
      handleFetch(postReq, {
        files,
        origin: ORIGIN,
        cachesApi: cachesApi as unknown as CacheStorage,
        fetchImpl: fakeFetch,
      }),
    ).toBeNull();

    const crossOriginReq = new Request('https://other.example/index.html', { method: 'GET' });
    expect(
      handleFetch(crossOriginReq, {
        files,
        origin: ORIGIN,
        cachesApi: cachesApi as unknown as CacheStorage,
        fetchImpl: fakeFetch,
      }),
    ).toBeNull();
  });

  it('generates a self-contained sw.js that uses cache:reload on install, falls back on 5xx, and ignores cross-origin/POST', async () => {
    const dir = makeTempDist(sampleDistFiles());
    writeServiceWorker(dir);
    const source = readFileSync(join(dir, 'sw.js'), 'utf8');

    const listeners = new Map<string, (e: any) => void>();
    const fakeCaches = new FakeCacheStorage();
    const installCacheModes: RequestCache[] = [];
    let fail500 = false;
    const fakeFetch = (async (input: RequestInfo | URL) => {
      if (fail500) return new Response('Server Error', { status: 503 });
      const req = input as Request;
      installCacheModes.push(req.cache);
      const url = new URL(req.url);
      return new Response(`body:${url.pathname}`, { status: 200 });
    }) as typeof fetch;

    const fakeSelf = {
      addEventListener: (type: string, fn: (e: any) => void) => listeners.set(type, fn),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    };

    new Function('self', 'caches', 'fetch', 'location', source)(fakeSelf, fakeCaches, fakeFetch, { origin: ORIGIN });

    let installDone: Promise<unknown> | undefined;
    listeners.get('install')!({ waitUntil: (p: Promise<unknown>) => (installDone = p) });
    await installDone;
    expect(installCacheModes.length).toBeGreaterThan(0);
    expect(installCacheModes.every((m) => m === 'reload')).toBe(true);

    // 503 on /practice.html falls back to the cached /practice (not the start page)
    fail500 = true;
    let navPromise: Promise<Response> | undefined;
    listeners.get('fetch')!({
      request: navRequest('/practice.html'),
      respondWith: (p: Promise<Response>) => (navPromise = p),
    });
    const navRes = await navPromise!;
    expect(navRes.status).toBe(200);
    expect(await navRes.text()).toBe('body:/practice');

    // Cross-origin and POST must not call respondWith
    let responded = false;
    listeners.get('fetch')!({
      request: new Request('https://other.example/foo'),
      respondWith: () => (responded = true),
    });
    listeners.get('fetch')!({
      request: new Request(`${ORIGIN}/practice`, { method: 'POST' }),
      respondWith: () => (responded = true),
    });
    expect(responded).toBe(false);
  });
});
