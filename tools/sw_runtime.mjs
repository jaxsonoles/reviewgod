// Service worker runtime logic. Imported directly by tests and inlined into dist/sw.js.

export const NAV_TIMEOUT_MS = 3000;

/**
 * @param {Cache} cache
 * @param {string} url
 * @param {string} origin
 * @param {typeof fetch} fetchImpl
 * @param {RequestInit} requestInit
 */
async function cacheOne(cache, url, origin, fetchImpl, requestInit) {
  const fullUrl = new URL(url, origin).href;
  const req = new Request(fullUrl, requestInit);
  const res = await fetchImpl(req);
  if (!res.ok) throw new Error(`Precache failed for ${url}: ${res.status}`);
  await cache.put(fullUrl, res);
}

/**
 * Precache required files atomically (install fails if any required file fails)
 * and optional files on a best-effort basis (one bad optional file does not abort install).
 * Requests bypass the HTTP cache by default so HTML and hashed bundles stay in sync.
 * @param {Cache} cache
 * @param {{ files: Set<string>; required: Set<string>; origin: string; fetchImpl?: typeof fetch; requestInit?: RequestInit }} opts
 */
export async function precache(
  cache,
  { files, required, origin, fetchImpl = fetch, requestInit = { cache: 'reload' } },
) {
  const reqUrls = [...required];
  const optUrls = [...files].filter((u) => !required.has(u));
  await Promise.all(reqUrls.map((u) => cacheOne(cache, u, origin, fetchImpl, requestInit)));
  await Promise.allSettled(optUrls.map((u) => cacheOne(cache, u, origin, fetchImpl, requestInit)));
}

/**
 * @param {string} pathname
 * @param {Set<string>} files
 * @returns {string | null}
 */
export function pageFor(pathname, files) {
  const clean = pathname.replace(/\/+$/, '');
  for (const p of [clean, clean + '.html', clean + '/index.html']) {
    if (p && files.has(p)) return p;
  }
  return null;
}

/**
 * @param {string} pathname
 * @param {Set<string>} files
 * @param {string} origin
 * @param {CacheStorage} cachesApi
 * @returns {Promise<Response | null>}
 */
async function cachedPage(pathname, files, origin, cachesApi) {
  const page = pageFor(pathname, files);
  if (page) {
    const hit = await cachesApi.match(new URL(page, origin).href);
    if (hit) return hit;
  }
  return (await cachesApi.match(new URL('/index.html', origin).href)) || null;
}

/**
 * Network-first navigation with a fast cached fallback on timeout, rejection, or 5xx.
 * Passes 4xx responses through, waits for the network when no cached page exists,
 * and safely discards responses or errors that arrive after the timeout fallback wins.
 * @param {Request} request
 * @param {string} pathname
 * @param {{ files: Set<string>; origin: string; cachesApi: CacheStorage; fetchImpl: typeof fetch; timeoutMs: number; setTimer: typeof setTimeout; clearTimer: typeof clearTimeout }} opts
 * @returns {Promise<Response>}
 */
function handleNavigate(request, pathname, { files, origin, cachesApi, fetchImpl, timeoutMs, setTimer, clearTimer }) {
  const cachedPromise = cachedPage(pathname, files, origin, cachesApi).catch(() => null);
  const networkPromise = Promise.resolve().then(() => fetchImpl(request));
  networkPromise.catch(() => {});

  return new Promise((resolve) => {
    let settled = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;

    const finish = (/** @type {Response} */ res) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      resolve(res);
    };

    timer = setTimer(async () => {
      timer = null;
      const cached = await cachedPromise;
      if (cached) finish(cached);
    }, timeoutMs);

    networkPromise.then(
      async (res) => {
        if (settled) {
          Promise.resolve(res?.body?.cancel?.()).catch(() => {});
          return;
        }
        if (res.status >= 500) {
          const cached = await cachedPromise;
          finish(cached || res);
          return;
        }
        finish(res);
      },
      async () => {
        if (settled) return;
        const cached = await cachedPromise;
        finish(cached || Response.error());
      },
    );
  });
}

/**
 * @param {Request} request
 * @param {{
 *   files: Set<string>;
 *   origin: string;
 *   cachesApi?: CacheStorage;
 *   fetchImpl?: typeof fetch;
 *   timeoutMs?: number;
 *   setTimer?: typeof setTimeout;
 *   clearTimer?: typeof clearTimeout;
 * }} opts
 * @returns {Promise<Response> | null}
 */
export function handleFetch(
  request,
  {
    files,
    origin,
    cachesApi = caches,
    fetchImpl = fetch,
    timeoutMs = NAV_TIMEOUT_MS,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  },
) {
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== origin) return null;
  if (request.mode === 'navigate') {
    return handleNavigate(request, url.pathname, {
      files,
      origin,
      cachesApi,
      fetchImpl,
      timeoutMs,
      setTimer,
      clearTimer,
    });
  }
  return cachesApi.match(request, { ignoreSearch: true }).then((hit) => hit || fetchImpl(request));
}
