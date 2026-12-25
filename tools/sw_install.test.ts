/// <reference types="bun" />
// Runs the generated dist/sw.js itself, so a fix that is only wired up in make_sw.mjs is tested too.
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeServiceWorker } from './make_sw.mjs';
import { handleFetch } from './sw_runtime.mjs';

const ORIGIN = 'https://got-through.test';
const ENTRY = '/_expo/static/js/web/entry-abc123.js';
const ICON = '/icon-192.png';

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
    return this.entries.get(url.href)?.clone();
  }
}

class FakeCacheStorage {
  readonly stores = new Map<string, FakeCache>();

  async has(name: string): Promise<boolean> {
    return this.stores.has(name);
  }

  async open(name: string): Promise<FakeCache> {
    let cache = this.stores.get(name);
    if (!cache) this.stores.set(name, (cache = new FakeCache()));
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

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

/** A small export with one required script and one optional icon, and its generated worker. */
function build() {
  const dir = mkdtempSync(join(tmpdir(), 'got-through-sw-install-'));
  tempDirs.push(dir);
  const files: Record<string, string> = {
    'index.html': `<!doctype html><html><head><script src="${ENTRY}" defer></script></head><body>Queue</body></html>`,
    'practice.html': '<html><body>Practice</body></html>',
    [ENTRY.slice(1)]: 'console.log("app");',
    [ICON.slice(1)]: 'PNG',
  };
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return writeServiceWorker(dir);
}

type Answer = (path: string) => Response | Promise<Response>;

/** Starts the generated worker with a fake network and cache storage. */
function startWorker(source: string, caches: FakeCacheStorage, answer: Answer) {
  const listeners = new Map<string, (e: any) => void>();
  const asked: string[] = [];
  const fakeFetch = async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    asked.push(url.pathname);
    return answer(url.pathname);
  };
  const fakeSelf = {
    addEventListener: (type: string, fn: (e: any) => void) => listeners.set(type, fn),
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
  };
  new Function('self', 'caches', 'fetch', 'location', source)(fakeSelf, caches, fakeFetch, { origin: ORIGIN });

  return {
    asked,
    install(): Promise<unknown> {
      let done: Promise<unknown> | undefined;
      listeners.get('install')!({ waitUntil: (p: Promise<unknown>) => (done = p) });
      return done!;
    },
    fetch(path: string): Promise<Response> {
      let res: Promise<Response> | undefined;
      listeners.get('fetch')!({ request: new Request(ORIGIN + path), respondWith: (p: Promise<Response>) => (res = p) });
      return res!;
    },
  };
}

const ok: Answer = (path) => new Response(`served:${path}`, { status: 200 });
const offline: Answer = () => Promise.reject(new TypeError('offline'));

describe('the generated worker, when a file fails while it installs', () => {
  it('stores an optional file the first time it loads, so it is there offline', async () => {
    const { source } = build();
    const caches = new FakeCacheStorage();
    let network: Answer = (path) => (path === ICON ? new Response('busy', { status: 503 }) : ok(path));
    const worker = startWorker(source, caches, (path) => network(path));

    await worker.install();
    network = ok;
    expect(await (await worker.fetch(ICON)).text()).toBe(`served:${ICON}`);

    network = offline;
    const res = await worker.fetch(ICON);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(`served:${ICON}`);
  });

  it('leaves no cache behind when a required file fails and no cache was there before', async () => {
    const { source } = build();
    const caches = new FakeCacheStorage();
    const worker = startWorker(source, caches, (path) => (path === ENTRY ? offline(path) : ok(path)));

    await expect(worker.install()).rejects.toThrow();
    expect(await caches.keys()).toEqual([]);
  });

  it('keeps a cache that was there before, because the worker before it still uses it', async () => {
    const { source, cacheName } = build();
    const caches = new FakeCacheStorage();
    // The first worker installs. A second worker with the same files, so the same cache name, then fails.
    await startWorker(source, caches, ok).install();
    const second = startWorker(source, caches, (path) => (path === ENTRY ? offline(path) : ok(path)));

    await expect(second.install()).rejects.toThrow();
    expect(await caches.keys()).toEqual([cacheName]);
    const page = await caches.match(`${ORIGIN}/practice.html`);
    expect(await page?.text()).toBe('served:/practice.html');
    const script = await caches.match(ORIGIN + ENTRY);
    expect(await script?.text()).toBe(`served:${ENTRY}`);
  });
});

describe('a server error on a page load', () => {
  function errorPage(): { response: Response; cancelled: () => boolean } {
    let cancelled = false;
    const body = new ReadableStream({
      pull() {},
      cancel() {
        cancelled = true;
      },
    });
    return { response: new Response(body, { status: 502 }), cancelled: () => cancelled };
  }

  const navigate = (path: string) => new Request(ORIGIN + path, { headers: { accept: 'text/html' }, mode: 'navigate' as RequestMode });

  it('stops the download of the error page when a cached page is shown in its place', async () => {
    const caches = new FakeCacheStorage();
    await (await caches.open('got-through-test')).put(`${ORIGIN}/practice.html`, new Response('cached-practice'));
    const page = errorPage();

    const res = await handleFetch(navigate('/practice'), {
      files: new Set(['/index.html', '/practice.html']),
      origin: ORIGIN,
      cachesApi: caches as unknown as CacheStorage,
      fetchImpl: (async () => page.response) as unknown as typeof fetch,
    })!;

    expect(await res.text()).toBe('cached-practice');
    expect(page.cancelled()).toBe(true);
  });

  it('shows the error page, and leaves it whole, when no cached page can stand in', async () => {
    const page = errorPage();
    const res = await handleFetch(navigate('/practice'), {
      files: new Set(['/index.html', '/practice.html']),
      origin: ORIGIN,
      cachesApi: new FakeCacheStorage() as unknown as CacheStorage,
      fetchImpl: (async () => page.response) as unknown as typeof fetch,
    })!;

    expect(res.status).toBe(502);
    expect(page.cancelled()).toBe(false);
  });
});
