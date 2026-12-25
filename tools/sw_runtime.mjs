// Service worker runtime logic. Imported directly by tests and inlined into dist/sw.js.

export const NAV_TIMEOUT_MS = 3000;

/**
 * A copy of a response that a page load accepts. Browsers refuse to answer a page load with a response
 * that followed a redirect. The pages are asked for at the addresses Cloudflare Pages does not redirect, but
 * another host may still redirect one, such as /page to /page/.
 * @param {Response} res
 */
function withoutRedirect(res) {
  if (!res.redirected) return res;
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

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
  await cache.put(fullUrl, withoutRedirect(res));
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
 * The listed address that answers a page load. The list has the clean addresses (`/`, `/about`, `/guide/`);
 * the path may also be written with .html, with /index or with another slash at the end.
 * @param {string} pathname
 * @param {Set<string>} files
 * @returns {string | null}
 */
export function pageFor(pathname, files) {
  const clean = pathname.replace(/\/+$/, '');
  const page = clean.replace(/\.html$/, '').replace(/\/index$/, '');
  for (const p of [pathname, clean, page, page + '/']) {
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
  return (await cachesApi.match(new URL('/', origin).href)) || null;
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
          // The error page is not shown, so its download is stopped.
          if (cached) Promise.resolve(res?.body?.cancel?.()).catch(() => {});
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
 * Fetches a file the cache does not have. A file from the precache list is stored on the way, because it
 * can only be missing if it failed while the worker installed. Without this it would stay missing offline
 * until the next release.
 * @param {Request} request
 * @param {string} pathname
 * @param {{ files: Set<string>; origin: string; cacheName?: string; cachesApi: CacheStorage; fetchImpl: typeof fetch }} opts
 * @returns {Promise<Response>}
 */
async function fetchAndKeep(request, pathname, { files, origin, cacheName, cachesApi, fetchImpl }) {
  const res = await fetchImpl(request);
  // Only whole files: a 206 holds part of one, and a request with a Range header must not fill the cache.
  if (!cacheName || res.status !== 200 || !files.has(pathname) || request.headers.has('range')) return res;
  try {
    const cache = await cachesApi.open(cacheName);
    await cache.put(new URL(pathname, origin).href, withoutRedirect(res.clone()));
  } catch {
    // A full disk must not keep the file from the page.
  }
  return res;
}

/**
 * @param {Request} request
 * @param {{
 *   files: Set<string>;
 *   origin: string;
 *   cacheName?: string;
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
    cacheName,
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
  return cachesApi
    .match(request, { ignoreSearch: true })
    .then((hit) => hit || fetchAndKeep(request, url.pathname, { files, origin, cacheName, cachesApi, fetchImpl }));
}
