/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { handleFetch, precache } from './sw_runtime.mjs';

const ORIGIN = 'https://got-through.test';
const CACHE = 'got-through-test';
const FONT = '/assets/fonts/Plex.ttf';

class FakeCache {
  readonly entries = new Map<string, Response>();
  failPut = false;

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    if (this.failPut) throw new Error('QuotaExceededError');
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

  async open(name: string): Promise<FakeCache> {
    let cache = this.stores.get(name);
    if (!cache) this.stores.set(name, (cache = new FakeCache()));
    return cache;
  }

  async match(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<Response | undefined> {
    for (const cache of this.stores.values()) {
      const hit = await cache.match(request, options);
      if (hit) return hit;
    }
    return undefined;
  }
}

/** A response as fetch gives it after the host answered /page.html with a redirect to /page. */
function redirected(body: string, init?: ResponseInit): Response {
  const res = new Response(body, init);
  Object.defineProperty(res, 'redirected', { value: true });
  return res;
}

const pathOf = (input: RequestInfo | URL) =>
  new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname;

describe('pages cached from a host that redirects .html addresses', () => {
  it('stores a copy that is not marked as redirected, with the same body, status and headers', async () => {
    const cache = new FakeCache();
    const fetchImpl = (async (input: RequestInfo | URL) =>
      pathOf(input) === '/practice.html'
        ? redirected('<html>practice</html>', { status: 200, headers: { 'content-type': 'text/html', 'x-test': 'kept' } })
        : new Response('ok')) as typeof fetch;

    await precache(cache as unknown as Cache, {
      files: new Set(['/index.html', '/practice.html']),
      required: new Set(['/index.html']),
      origin: ORIGIN,
      fetchImpl,
    });

    const stored = cache.entries.get(`${ORIGIN}/practice.html`)!;
    expect(stored.redirected).toBe(false);
    expect(stored.status).toBe(200);
    expect(stored.headers.get('content-type')).toBe('text/html');
    expect(stored.headers.get('x-test')).toBe('kept');
    expect(await stored.text()).toBe('<html>practice</html>');
  });

  it('stores a response that was not redirected as it is', async () => {
    const cache = new FakeCache();
    const plain = new Response('home');
    await precache(cache as unknown as Cache, {
      files: new Set(['/index.html']),
      required: new Set(['/index.html']),
      origin: ORIGIN,
      fetchImpl: (async () => plain) as unknown as typeof fetch,
    });
    expect(cache.entries.get(`${ORIGIN}/index.html`)).toBe(plain);
  });
});

describe('a precache file that failed during install', () => {
  const files = new Set(['/index.html', FONT]);

  function setUp(fetchImpl: typeof fetch) {
    const cachesApi = new FakeCacheStorage();
    const fetchFile = (path: string, init?: RequestInit) =>
      handleFetch(new Request(`${ORIGIN}${path}`, init), {
        files,
        origin: ORIGIN,
        cacheName: CACHE,
        cachesApi: cachesApi as unknown as CacheStorage,
        fetchImpl,
      })!;
    return { cachesApi, fetchFile };
  }

  it('is stored the first time the network serves it, and then works offline', async () => {
    let online = true;
    let calls = 0;
    const { cachesApi, fetchFile } = setUp((async () => {
      calls++;
      if (!online) throw new TypeError('offline');
      return new Response('TTF-BYTES', { status: 200 });
    }) as unknown as typeof fetch);

    const first = await fetchFile(FONT);
    expect(await first.text()).toBe('TTF-BYTES');
    expect((await cachesApi.open(CACHE)).entries.has(`${ORIGIN}${FONT}`)).toBe(true);

    online = false;
    const second = await fetchFile(FONT);
    expect(await second.text()).toBe('TTF-BYTES');
    expect(calls).toBe(1);
  });

  it('is stored under its plain address when the request has a query string', async () => {
    const { cachesApi, fetchFile } = setUp((async () => new Response('TTF-BYTES')) as unknown as typeof fetch);
    await fetchFile(`${FONT}?v=2`);
    expect([...(await cachesApi.open(CACHE)).entries.keys()]).toEqual([`${ORIGIN}${FONT}`]);
  });

  it('is not stored when the network answers with an error, a partial file or a range request', async () => {
    for (const status of [404, 500, 206]) {
      const { cachesApi, fetchFile } = setUp((async () => new Response('x', { status })) as unknown as typeof fetch);
      const res = await fetchFile(FONT);
      expect(res.status).toBe(status);
      expect((await cachesApi.open(CACHE)).entries.size).toBe(0);
    }
    const { cachesApi, fetchFile } = setUp((async () => new Response('part', { status: 200 })) as unknown as typeof fetch);
    await fetchFile(FONT, { headers: { range: 'bytes=0-3' } });
    expect((await cachesApi.open(CACHE)).entries.size).toBe(0);
  });

  it('does not store files that are not in the precache list', async () => {
    const { cachesApi, fetchFile } = setUp((async () => new Response('{}')) as unknown as typeof fetch);
    const res = await fetchFile('/metadata.json');
    expect(await res.text()).toBe('{}');
    expect(cachesApi.stores.get(CACHE)?.entries.size ?? 0).toBe(0);
  });

  it('still reaches the page when the cache cannot be written', async () => {
    const { cachesApi, fetchFile } = setUp((async () => new Response('TTF-BYTES')) as unknown as typeof fetch);
    (await cachesApi.open(CACHE)).failPut = true;
    const res = await fetchFile(FONT);
    expect(await res.text()).toBe('TTF-BYTES');
  });

  it('is left alone when the worker was not given a cache name', async () => {
    const cachesApi = new FakeCacheStorage();
    const res = await handleFetch(new Request(`${ORIGIN}${FONT}`), {
      files,
      origin: ORIGIN,
      cachesApi: cachesApi as unknown as CacheStorage,
      fetchImpl: (async () => new Response('TTF-BYTES')) as unknown as typeof fetch,
    })!;
    expect(await res.text()).toBe('TTF-BYTES');
    expect(cachesApi.stores.size).toBe(0);
  });
});
