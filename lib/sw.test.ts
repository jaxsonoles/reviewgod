/// <reference types="bun" />
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeServiceWorker } from '../tools/make_sw.mjs';
import { buildManifest, extractHtmlAssets, shouldInclude, toUrl } from '../tools/sw_manifest.mjs';
import { precache } from '../tools/sw_runtime.mjs';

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
    expect(manifest.urls).toContain('/practice.html');
    expect(manifest.urls.some((u) => u.includes('%40'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('/.'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('_sitemap.html'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('(tabs)'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('[id]') || u.includes('%5Bid%5D'))).toBe(false);
    expect(manifest.urls.some((u) => u.includes('not-found'))).toBe(false);

    expect(manifest.required).toContain('/index.html');
    expect(manifest.required).toContain(ENTRY_URL);
    expect(manifest.required).toContain(CSS_URL);
    expect(manifest.required).not.toContain('/practice.html');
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
    const files = new Set(['/index.html', ENTRY_URL, FONT_URL, '/practice.html', '/icon-192.png']);
    const required = new Set(['/index.html', ENTRY_URL]);
    const cache = new FakeCache();

    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === '/icon-192.png') return new Response('missing', { status: 404 });
      if (url.pathname === '/practice.html') throw new TypeError('network error');
      return new Response(`body:${url.pathname}`, { status: 200 });
    }) as typeof fetch;

    await precache(cache as unknown as Cache, { files, required, origin: ORIGIN, fetchImpl: fakeFetch });

    expect(await cache.match(`${ORIGIN}/index.html`)).toBeDefined();
    expect(await cache.match(`${ORIGIN}${ENTRY_URL}`)).toBeDefined();
    expect(await cache.match(`${ORIGIN}${FONT_URL}`)).toBeDefined();
    expect(await cache.match(`${ORIGIN}/icon-192.png`)).toBeUndefined();
    expect(await cache.match(`${ORIGIN}/practice.html`)).toBeUndefined();
  });

  it('fails install when index.html or an entry bundle fails to fetch', async () => {
    const files = new Set(['/index.html', ENTRY_URL, FONT_URL]);
    const required = new Set(['/index.html', ENTRY_URL]);

    const missingIndexFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === '/index.html') return new Response('gone', { status: 500 });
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
