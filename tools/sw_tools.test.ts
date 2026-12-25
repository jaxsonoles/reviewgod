/// <reference types="bun" />
// More on the service worker tools. The main tests are in lib/sw.test.ts.
import { afterEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { renderHeaders } from './headers.mjs';
import { renderServiceWorker } from './make_sw.mjs';
import { buildManifest, extractHtmlAssets, extractRequiredAssets, shouldInclude, toAddress, toUrl } from './sw_manifest.mjs';
import { handleFetch } from './sw_runtime.mjs';

const ORIGIN = 'https://got-through.test';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'got-through-sw-tools-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

describe('reading what a page uses', () => {
  it('finds addresses in double quotes, single quotes and no quotes', () => {
    const html = `<link href="/a.css"><link rel=icon href='/b.png'><script src=/c.js></script><style>x{src:url('/d.ttf')} y{src:url( /e.ttf )}</style>`;
    expect(extractHtmlAssets(html).sort()).toEqual(['/a.css', '/b.png', '/c.js', '/d.ttf', '/e.ttf']);
  });

  it('drops the query and the hash, and names each file once', () => {
    expect(extractHtmlAssets('<img src="/a.png?v=1"><img src="/a.png#x"><img src=" /a.png ">')).toEqual(['/a.png']);
  });

  it('leaves out other sites, inline data, the start page and links to pages', () => {
    const html = `<script src="https://x.test/a.js"></script><script src="//x.test/a.js"></script><img src="data:image/png;base64,AA">
      <link rel="canonical" href="/"><img src=""><a href="/practice">Practice</a>`;
    expect(extractHtmlAssets(html)).toEqual([]);
  });

  it('needs only scripts and style sheets to start', () => {
    const html = `<link href="/a.css" rel="stylesheet"><link rel='preload stylesheet' href='/b.css'><link rel=stylesheet href=/c.css>
      <link rel="icon" href="/i.png"><link rel="preload" as="style" href="/p.css"><img src="/x.png"><script defer src="/m.js"></script><script>1</script>`;
    expect(extractRequiredAssets(html).sort()).toEqual(['/a.css', '/b.css', '/c.css', '/m.js']);
  });
});

describe('the list of files to keep', () => {
  it('writes # and ? in a file name so they are not taken for a hash or a query', () => {
    expect(new URL(toUrl('a/x#1?.png'), ORIGIN).pathname).toBe('/a/x%231%3F.png');
  });

  it('has each page at the address a host answers without a redirect, and other files by their name', () => {
    const wanted = {
      'index.html': '/', 'about.html': '/about', 'review/some-case.html': '/review/some-case', 'guide/index.html': '/guide/',
      'my-index.html': '/my-index', 'a.html.png': '/a.html.png', 'sw-register.js': '/sw-register.js', 'a b.html': '/a%20b',
    };
    expect(Object.fromEntries(Object.keys(wanted).map((rel) => [rel, toAddress(rel)]))).toEqual(wanted);
    const m = buildManifest(folder({ 'index.html': '', 'about.html': '', 'review/some-case.html': '', 'guide/index.html': '' }));
    expect(m.urls).toEqual(['/about', '/guide/', '/', '/review/some-case']);
    expect(m.required).toEqual(['/']);
  });

  it('does not share a cache with the worker that kept the same pages under their .html names', () => {
    // The version of these two files as that worker counted it: the name of each file and its bytes.
    const old = createHash('sha256').update('about.html\0A\0index.html\0I\0').digest('hex').slice(0, 12);
    expect(buildManifest(folder({ 'index.html': 'I', 'about.html': 'A' })).version).not.toBe(old);
  });

  it('leaves out only the worker at the top, not a file of the same name elsewhere', () => {
    expect(shouldInclude('sw.js')).toBe(false);
    expect(shouldInclude('assets/sw.js')).toBe(true);
  });

  it('leaves out 404.html and the host _headers file', () => {
    expect(shouldInclude('404.html')).toBe(false);
    expect(shouldInclude('sub/404.html')).toBe(false);
    expect(shouldInclude('_headers')).toBe(false);
    const m = buildManifest(folder({
      'index.html': '<script src="/boot.js"></script>',
      'boot.js': '1',
      '404.html': '<html>404</html>',
      '_headers': '/*\n  Cache-Control: no-cache\n',
    }));
    expect(m.urls).toEqual(['/boot.js', '/']);
  });

  it('cannot be made without a start page', () => {
    expect(() => buildManifest(folder({ 'about.html': 'x' }))).toThrow(/Missing index\.html/);
  });

  it('requires every bundle, also one that only a later screen loads', () => {
    const later = '_expo/static/js/web/later-1.js';
    const m = buildManifest(folder({ 'index.html': '<script src="/boot.js"></script>', 'boot.js': '1', [later]: '2', 'a.png': '3' }));
    expect(m.required).toEqual([`/${later}`, '/boot.js', '/']);
    expect(m.urls).toEqual([`/${later}`, '/a.png', '/boot.js', '/']);
  });

  it('gets a new version when a file is renamed or its bytes move to the next file', () => {
    const version = (files: Record<string, string>) => buildManifest(folder({ 'index.html': '', ...files })).version;
    const versions = [version({ a: 'xy', b: 'z' }), version({ a: 'x', b: 'yz' }), version({ a: 'xy', c: 'z' }), version({ a: 'xy' })];
    expect(new Set(versions).size).toBe(4);
  });

  it('gets a new cache when only a header changes, because stored pages keep the headers they came with', () => {
    const before = renderHeaders();
    const after = before.replace("img-src 'self'", "img-src 'none'");
    expect(after).not.toBe(before);
    const [old, same, changed] = [before, before, after].map((_headers) => buildManifest(folder({ 'index.html': '', _headers })));
    expect(same.cacheName).toBe(old.cacheName);
    expect(changed.cacheName).not.toBe(old.cacheName);
    expect(changed.urls).toEqual(['/']);
    expect(changed.required).toEqual(['/']);
  });
});

describe('the finished worker', () => {
  it('on taking over, deletes older versions of the game and no one else’s caches', async () => {
    const source = renderServiceWorker({ version: 'new', cacheName: 'got-through-new', urls: ['/'], required: ['/'] });
    const names = new Set(['got-through-old', 'got-through-new', 'another-app', 'my-got-through-old']);
    const listeners = new Map<string, (e: unknown) => void>();
    let claimed = false;
    const self = { addEventListener: (t: string, f: (e: unknown) => void) => listeners.set(t, f), clients: { claim: async () => (claimed = true) } };
    const caches = { keys: async () => [...names], delete: async (n: string) => names.delete(n) };
    new Function('self', 'caches', 'fetch', 'location', source)(self, caches, null, { origin: ORIGIN });

    let done: Promise<unknown> | undefined;
    listeners.get('activate')!({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect([...names]).toEqual(['got-through-new', 'another-app', 'my-got-through-old']);
    expect(claimed).toBe(true);
  });
});

describe('files a page asks for', () => {
  const ask = (path: string, cached: Record<string, string>, fetchImpl: typeof fetch) =>
    handleFetch(new Request(ORIGIN + path), {
      files: new Set(), origin: ORIGIN, fetchImpl,
      cachesApi: {
        match: async (r: Request, o?: CacheQueryOptions) => {
          const url = new URL(r.url);
          const body = cached[o?.ignoreSearch ? url.pathname : url.pathname + url.search];
          return body === undefined ? undefined : new Response(body);
        },
      } as unknown as CacheStorage,
    })!;
  const offline = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;

  it('come from the cache without touching the network, whatever the query', async () => {
    expect(await (await ask('/a.js?v=2', { '/a.js': 'kept' }, offline)).text()).toBe('kept');
  });

  it('come from the network when they were not kept, and fail when that is down', async () => {
    const online = (async () => new Response('fresh')) as unknown as typeof fetch;
    expect(await (await ask('/b.js', {}, online)).text()).toBe('fresh');
    await expect(ask('/b.js', {}, offline)).rejects.toThrow('offline');
  });
});
