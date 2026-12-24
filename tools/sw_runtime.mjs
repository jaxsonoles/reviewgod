// Service worker runtime logic. Imported directly by tests and inlined into dist/sw.js.

/**
 * @param {Cache} cache
 * @param {string} url
 * @param {string} origin
 * @param {typeof fetch} fetchImpl
 * @param {RequestInit} [requestInit]
 */
async function cacheOne(cache, url, origin, fetchImpl, requestInit) {
  const fullUrl = new URL(url, origin).href;
  const req = requestInit ? new Request(fullUrl, requestInit) : new Request(fullUrl);
  const res = await fetchImpl(req);
  if (!res.ok) throw new Error(`Precache failed for ${url}: ${res.status}`);
  await cache.put(fullUrl, res);
}

/**
 * Precache required files atomically (install fails if any required file fails)
 * and optional files on a best-effort basis (one bad optional file does not abort install).
 * @param {Cache} cache
 * @param {{ files: Set<string>; required: Set<string>; origin: string; fetchImpl?: typeof fetch; requestInit?: RequestInit }} opts
 */
export async function precache(cache, { files, required, origin, fetchImpl = fetch, requestInit }) {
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
  const clean = pathname.replace(/\/$/, '');
  for (const p of [clean + '.html', clean + '/index.html']) if (files.has(p)) return p;
  return null;
}

/**
 * @param {Request} request
 * @param {{ files: Set<string>; origin: string; cachesApi?: CacheStorage; fetchImpl?: typeof fetch }} opts
 * @returns {Promise<Response> | null}
 */
export function handleFetch(request, { files, origin, cachesApi = caches, fetchImpl = fetch }) {
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== origin) return null;
  if (request.mode === 'navigate') {
    // Pages: network first so updates arrive, the cached page when offline.
    return fetchImpl(request).catch(async () => {
      const page = pageFor(url.pathname, files);
      return (
        (page && (await cachesApi.match(new URL(page, origin).href))) ||
        (await cachesApi.match(new URL('/index.html', origin).href)) ||
        Response.error()
      );
    });
  }
  return cachesApi.match(request, { ignoreSearch: true }).then((hit) => hit || fetchImpl(request));
}
