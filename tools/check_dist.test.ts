/// <reference types="bun" />
import { afterEach, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  BUNDLE_BUDGET, checkBundleSize, checkDist, checkFiles, checkHeaders, checkNoSourceMaps, checkNothingLocal,
  checkReferences, checkServiceWorker, checkWebManifest, expectedPages, headersFor, listFiles, parseHeaders,
} from './check_dist.mjs';
import { hashInlineContent, renderHeaders } from './headers.mjs';
import { writeServiceWorker } from './make_sw.mjs';
import { HEADERS } from './prepare_dist.mjs';

const ENTRY = '_expo/static/js/web/entry-abc123.js';
const CSS = '_expo/static/css/global-def456.css';
const FONT = 'assets/node_modules/@fonts/Mono_400.abc.ttf';
const PAGES = ['index.html', 'practice.html', 'review/[id].html', 'review/some-case.html', '+not-found.html'];
const page = (body: string) => `<html><head><link rel="stylesheet" href="/${CSS}"/><link rel="manifest" href="/manifest.json"/>
<link rel="apple-touch-icon" href="/icon.png"/><style>@font-face{src:url(/${FONT})}</style></head><body>${body}<script src="/${ENTRY}" defer></script></body></html>`;

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'got-through-dist-'));
  dirs.push(dir);
  put(dir, files);
  return dir;
}

function put(dir: string, files: Record<string, string>) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

/** A small export with a real service worker, made after `changes` are applied. */
function fakeExport(changes: Record<string, string> = {}): string {
  const dir = folder({
    ...Object.fromEntries(PAGES.map((p) => [p, page(p)])),
    '404.html': page('404.html'), '_headers': HEADERS,
    'sw-register.js': "if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');",
    'manifest.json': JSON.stringify({ name: 'Got Through', icons: [{ src: '/icon.png' }] }),
    'icon.png': 'PNG', [ENTRY]: 'console.log("app");', [CSS]: 'body{margin:0}', [FONT]: 'TTF',
    ...changes,
  });
  writeServiceWorker(dir);
  return dir;
}

const check = (dir: string, options = {}) => checkDist(dir, { pages: PAGES, folders: [], ...options });

describe('a finished export', () => {
  it('passes when it is complete, and is measured', () => {
    const dir = fakeExport();
    expect(check(dir)).toEqual({ pages: PAGES.length, precached: 9, size: gzipSync('console.log("app");').length });
  });

  it('that was never built is told apart from a broken one', () => {
    expect(() => check(join(tmpdir(), 'got-through-never-built'))).toThrow(/does not exist\. Run: bun run build:web/);
  });

  it('fails as a whole when any one part of it is wrong', () => {
    const broken: [RegExp, (dir: string) => void][] = [
      [/practice\.html is missing/, (d) => rmSync(join(d, 'practice.html'))],
      [/404\.html is missing/, (d) => rmSync(join(d, '404.html'))],
      [/_headers is missing/, (d) => rmSync(join(d, '_headers'))],
      [/_sitemap\.html must not be in the export/, (d) => put(d, { '_sitemap.html': page('sitemap') })],
      [/\(tabs\)\/index\.html must not be in the export/, (d) => put(d, { '(tabs)/index.html': page('tabs') })],
      [/Cache-Control: no-cache/, (d) => put(d, { '_headers': '/_expo/*\n  Cache-Control: public, max-age=31536000, immutable\n' })],
      [/sw\.js is not valid JavaScript/, (d) => put(d, { 'sw.js': 'const = 1' })],
      [/not in the export/, (d) => rmSync(join(d, FONT))],
      [/manifest\.json is not valid JSON/, (d) => put(d, { 'manifest.json': '{' })],
      [/is a source map/, (d) => put(d, { [`${ENTRY}.map`]: '{}' })],
      [/local address/, (d) => put(d, { [ENTRY]: 'fetch("http://localhost:8081")' })],
    ];
    for (const [problem, breakIt] of broken) {
      const dir = fakeExport();
      breakIt(dir);
      expect(() => check(dir)).toThrow(problem);
    }
    expect(() => check(fakeExport(), { budget: 10 })).toThrow(/over the budget of 10/);
  });
});

describe('the pages an export must have', () => {
  it('come from the routes in app/ and from the cases', () => {
    const app = folder(Object.fromEntries(
      ['_layout.tsx', '+html.tsx', '+not-found.tsx', 'about.tsx', '(tabs)/_layout.tsx', '(tabs)/index.tsx', '(tabs)/you.tsx',
        'review/[id].tsx', 'data+api.ts', 'notes.md'].map((f) => [f, 'x'])));
    expect(expectedPages(app, ['some-case'])).toEqual(
      ['+not-found.html', 'about.html', 'index.html', 'review/[id].html', 'review/some-case.html', 'you.html']);
  });

  it('include every screen of the real app', () => {
    const pages = expectedPages(join(import.meta.dirname, '..', 'app'), []);
    for (const p of ['index.html', 'practice.html', 'you.html', 'about.html', 'review/[id].html', '+not-found.html']) expect(pages).toContain(p);
    expect(pages.filter((p) => p.includes('_layout') || p.includes('+html') || p.includes('('))).toEqual([]);
  });

  it('must each exist and hold something', () => {
    for (const f of ['index.html', 'sw.js', 'sw-register.js', 'manifest.json', '+not-found.html', '404.html', '_headers', 'review/some-case.html']) {
      const dir = fakeExport();
      put(dir, { [f]: ' \n' });
      expect(() => checkFiles(dir, PAGES)).toThrow(`${f} is empty`);
      rmSync(join(dir, f));
      expect(() => checkFiles(dir, PAGES)).toThrow(`${f} is missing`);
    }
  });

  it('must not include _sitemap.html or route-group duplicates', () => {
    expect(() => checkFiles(fakeExport({ '_sitemap.html': '<html>sitemap</html>' }), PAGES)).toThrow('_sitemap.html must not be in the export');
    expect(() => checkFiles(fakeExport({ '(tabs)/index.html': '<html>tabs</html>' }), PAGES)).toThrow('(tabs)/index.html must not be in the export');
  });

  it('must match in upper and lower case, even on a disk that does not care', () => {
    expect(() => checkFiles(fakeExport(), ['Practice.html'])).toThrow('Practice.html is missing');
  });
});

describe('the service worker', () => {
  it('gives the list of files it keeps, with spaces and @ written as in the list', () => {
    const dir = fakeExport({ 'assets/with space.png': 'PNG' });
    expect(checkServiceWorker(dir)).toEqual(expect.arrayContaining(['/index.html', `/${FONT}`, '/assets/with%20space.png']));
  });

  const rewrite = (dir: string, from: RegExp, to: string) => {
    const source = readFileSync(join(dir, 'sw.js'), 'utf8');
    expect(source).toMatch(from);
    put(dir, { 'sw.js': source.replace(from, to) });
  };

  it('must be a script a browser can parse, not a module', () => {
    for (const source of ['function {', 'export const a = 1;', "import './x.js';"]) {
      expect(() => checkServiceWorker(folder({ 'sw.js': source }))).toThrow(/^sw\.js is not valid JavaScript: ./);
    }
    const badReg = fakeExport();
    put(badReg, { 'sw-register.js': 'function {' });
    expect(() => checkServiceWorker(badReg)).toThrow(/^sw-register\.js is not valid JavaScript: ./);
  });

  it('must have a list of files', () => {
    expect(() => checkServiceWorker(folder({ 'sw.js': 'self.x = 1;' }))).toThrow('sw.js has no FILES list');
  });

  it('may not list a file that is gone, because an install would fail or leave a hole offline', () => {
    const dir = fakeExport();
    rmSync(join(dir, 'icon.png'));
    expect(() => checkServiceWorker(dir)).toThrow('sw.js lists /icon.png, which is not in the export');
  });

  it('must list index.html and everything it requires, and never 404.html or _headers', () => {
    const noIndex = fakeExport();
    rewrite(noIndex, /"\/index\.html",/, '');
    expect(() => checkServiceWorker(noIndex)).toThrow('sw.js does not list /index.html');
    const extra = fakeExport();
    rewrite(extra, /REQUIRED = new Set\(\[/, 'REQUIRED = new Set(["/gone.js",');
    expect(() => checkServiceWorker(extra)).toThrow('sw.js requires /gone.js but does not list it');
    for (const forbidden of ['/404.html', '/_headers']) {
      const bad = fakeExport();
      rewrite(bad, /FILES = new Set\(\[/, `FILES = new Set([${JSON.stringify(forbidden)},`);
      expect(() => checkServiceWorker(bad)).toThrow(`sw.js must not list ${forbidden}`);
    }
  });
});

describe('the Cloudflare Pages _headers file', () => {
  const withHeaders = (text: string, extra: Record<string, string> = {}) => folder({ '_headers': text, ...extra });

  it('passes for the generated cache and security rules and evaluates Cloudflare rule combining', () => {
    const rules = checkHeaders(withHeaders(HEADERS));
    expect(headersFor(rules, '/')['cache-control']).toBe('no-cache');
    expect(headersFor(rules, '/practice')['cache-control']).toBe('no-cache');
    expect(headersFor(rules, '/sw.js')['cache-control']).toBe('no-cache');
    expect(headersFor(rules, '/sw-register.js')['cache-control']).toBe('no-cache');
    expect(headersFor(rules, '/manifest.json')['cache-control']).toBe('no-cache');
    expect(headersFor(rules, `/${ENTRY}`)['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(headersFor(rules, `/${FONT}`)['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(headersFor(rules, '/')['x-frame-options']).toBe('DENY');
    expect(headersFor(rules, `/${ENTRY}`)['x-content-type-options']).toBe('nosniff');
  });

  it('catches overlapping Cache-Control rules that forget to detach the earlier value', () => {
    const combined = HEADERS.replaceAll('  ! Cache-Control\n', '');
    expect(() => checkHeaders(withHeaders(combined))).toThrow(/got no-cache, public, max-age=31536000, immutable/);
  });

  it('catches rules that only match .html and miss clean URLs like /practice', () => {
    const htmlOnly = `/\n  Cache-Control: no-cache\n/*.html\n  Cache-Control: no-cache\n/sw.js\n  Cache-Control: no-cache\n/manifest.json\n  Cache-Control: no-cache\n/_expo/*\n  Cache-Control: public, max-age=31536000, immutable\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`;
    expect(() => checkHeaders(withHeaders(htmlOnly))).toThrow(/\/practice Cache-Control: no-cache \(got none\)/);
  });

  it('catches a cached service worker', () => {
    const cachedSw = `${HEADERS}\n/sw.js\n  ! Cache-Control\n  Cache-Control: public, max-age=3600\n`;
    expect(() => checkHeaders(withHeaders(cachedSw))).toThrow(/\/sw\.js Cache-Control: no-cache/);
  });

  it('catches missing or weakened security headers', () => {
    const drop = (name: string) => HEADERS.replace(new RegExp(`^  ${name}:.*\\n`, 'm'), '');
    const swap = (from: string, to: string) => {
      expect(HEADERS).toContain(from);
      return HEADERS.replace(from, to);
    };
    expect(() => checkHeaders(withHeaders(drop('Content-Security-Policy')))).toThrow(/Content-Security-Policy/);
    expect(() => checkHeaders(withHeaders(drop('Strict-Transport-Security')))).toThrow(/Strict-Transport-Security/);
    expect(() => checkHeaders(withHeaders(swap('max-age=31536000; includeSubDomains', 'max-age=300; includeSubDomains')))).toThrow(/Strict-Transport-Security/);
    expect(() => checkHeaders(withHeaders(drop('X-Content-Type-Options')))).toThrow(/X-Content-Type-Options/);
    expect(() => checkHeaders(withHeaders(drop('X-Frame-Options')))).toThrow(/X-Frame-Options/);
    expect(() => checkHeaders(withHeaders(swap('X-Frame-Options: DENY', 'X-Frame-Options: SAMEORIGIN')))).toThrow(/X-Frame-Options/);
    expect(() => checkHeaders(withHeaders(drop('Referrer-Policy')))).toThrow(/Referrer-Policy/);
    expect(() => checkHeaders(withHeaders(swap('strict-origin-when-cross-origin', 'unsafe-url')))).toThrow(/Referrer-Policy/);
    expect(() => checkHeaders(withHeaders(drop('Permissions-Policy')))).toThrow(/Permissions-Policy/);
    expect(() => checkHeaders(withHeaders(swap('camera=(), ', '')))).toThrow(/camera=\(\)/);
    expect(() => checkHeaders(withHeaders(drop('Cross-Origin-Opener-Policy')))).toThrow(/Cross-Origin-Opener-Policy/);
  });

  it('catches weakened CSP directives', () => {
    const swap = (from: string, to: string) => {
      expect(HEADERS).toContain(from);
      return HEADERS.replace(from, to);
    };
    expect(() => checkHeaders(withHeaders(swap("script-src 'self'", "script-src 'self' 'unsafe-inline'")))).toThrow(/script-src must not allow 'unsafe-inline'/);
    expect(() => checkHeaders(withHeaders(swap("script-src 'self'", "script-src 'self' 'unsafe-eval'")))).toThrow(/script-src must not allow 'unsafe-eval'/);
    expect(() => checkHeaders(withHeaders(swap("script-src 'self'", "script-src 'self' https://cdn.example.com")))).toThrow(/script-src must not allow https:\/\/cdn\.example\.com/);
    expect(() => checkHeaders(withHeaders(swap("frame-ancestors 'none'", "frame-ancestors 'self'")))).toThrow(/frame-ancestors 'none'/);
    expect(() => checkHeaders(withHeaders(swap("object-src 'none'", "object-src 'self'")))).toThrow(/object-src 'none'/);
    expect(() => checkHeaders(withHeaders(swap("form-action 'none'", "form-action 'self'")))).toThrow(/form-action 'none'/);
    expect(() => checkHeaders(withHeaders(swap("connect-src 'self'", "connect-src 'self' https://api.example.com")))).toThrow(/connect-src 'self'/);
    expect(() => checkHeaders(withHeaders(swap("font-src 'self'", "font-src 'self' https://fonts.gstatic.com")))).toThrow(/font-src 'self'/);
    expect(() => checkHeaders(withHeaders(swap("img-src 'self' data:", "img-src 'self' https:")))).toThrow(/img-src must not allow https:/);
  });

  it('checks every built HTML page against the CSP for inline scripts, inline styles, event handlers, and hash drift', () => {
    const hydrate = 'globalThis.__EXPO_ROUTER_HYDRATE__=true;';
    const hydrateHash = hashInlineContent(hydrate);
    const htmlWithHydrate = `<html><body><script type="module">${hydrate}</script></body></html>`;

    // Matching computed hash passes.
    checkHeaders(withHeaders(renderHeaders([hydrateHash]), { 'index.html': htmlWithHydrate }));

    // Unhashed inline script fails.
    expect(() => checkHeaders(withHeaders(HEADERS, { 'index.html': htmlWithHydrate }))).toThrow(/inline script.*would block/);

    // Drifted inline script content fails.
    expect(() =>
      checkHeaders(withHeaders(renderHeaders([hydrateHash]), { 'index.html': '<html><body><script type="module">globalThis.__EXPO_ROUTER_HYDRATE__=false;</script></body></html>' })),
    ).toThrow(/inline script.*would block/);

    // Stale/unused hash in _headers fails.
    expect(() => checkHeaders(withHeaders(renderHeaders([hydrateHash]), { 'index.html': '<html><body>clean</body></html>' }))).toThrow(
      /does not match any inline script in the export/,
    );

    // Inline event handlers and javascript: URLs fail.
    expect(() => checkHeaders(withHeaders(HEADERS, { 'index.html': '<html><body><button onclick="alert(1)">x</button></body></html>' }))).toThrow(
      /inline event handler button\[onclick\]/,
    );
    expect(() => checkHeaders(withHeaders(HEADERS, { 'index.html': '<html><body><a href="javascript:alert(1)">x</a></body></html>' }))).toThrow(
      /javascript: URL in a\[href\]/,
    );

    // Inline <style> and style= attributes fail when style-src does not allow them.
    const strictStyle = HEADERS.replace("style-src 'self' 'unsafe-inline'", "style-src 'self'");
    expect(() => checkHeaders(withHeaders(strictStyle, { 'index.html': '<html><head><style>body{margin:0}</style></head></html>' }))).toThrow(
      /inline style.*would block/,
    );
    expect(() => checkHeaders(withHeaders(strictStyle, { 'index.html': '<html><body><div style="color:red"></div></body></html>' }))).toThrow(
      /inline style attribute.*would block/,
    );

    // Hashed inline <style> passes when style-src lists its exact hash and no style= attribute is used.
    const styleHash = hashInlineContent('body{margin:0}');
    const hashedStyle = HEADERS.replace("style-src 'self' 'unsafe-inline'", `style-src 'self' ${styleHash}`);
    checkHeaders(withHeaders(hashedStyle, { 'index.html': '<html><head><style>body{margin:0}</style></head></html>' }));

    // Adding a hash alongside 'unsafe-inline' in style-src disables 'unsafe-inline' in browsers, so style= must fail.
    const mixedStyle = HEADERS.replace("style-src 'self' 'unsafe-inline'", `style-src 'self' 'unsafe-inline' ${styleHash}`);
    expect(() => checkHeaders(withHeaders(mixedStyle, { 'index.html': '<html><head><style>body{margin:0}</style></head><body><div style="color:red"></div></body></html>' }))).toThrow(
      /inline style attribute.*would block/,
    );
  });

  it('catches invalid Cloudflare Pages syntax and platform limits', () => {
    expect(() => parseHeaders('')).toThrow(/has no rules/);
    expect(() => parseHeaders('  Cache-Control: no-cache\n')).toThrow(/before any path/);
    expect(() => parseHeaders('practice\n  Cache-Control: no-cache\n')).toThrow(/must start with \//);
    expect(() => parseHeaders('/*/*\n  Cache-Control: no-cache\n')).toThrow(/more than one \*/);
    expect(() => parseHeaders('/*\n  !Cache-Control\n')).toThrow(/one space after !/);
    expect(() => parseHeaders('/*\n  !  Cache-Control\n')).toThrow(/one space after !/);
    expect(() => parseHeaders('/*\n  !\tCache-Control\n')).toThrow(/one space after !/);
    expect(() => parseHeaders('/_expo/*\n  Cache-Control: no-cache\n/*\n  X-A: b\n/_expo/*\n  X-C: d\n')).toThrow(/line 5 repeats the path \/_expo\/\*/);
    expect(() => parseHeaders('/*\n  bad-line\n')).toThrow(/not a Header: value line/);
    expect(() => parseHeaders('/*\n')).toThrow(/has no headers/);
    expect(() => parseHeaders(`/*\n  X-Big: ${'a'.repeat(2000)}\n`)).toThrow(/2000-character limit/);
    const tooMany = Array.from({ length: 101 }, (_, i) => `/p${i}\n  Cache-Control: no-cache`).join('\n');
    expect(() => parseHeaders(tooMany)).toThrow(/limit of 100/);
  });
});

describe('what the pages use', () => {
  const uses: Record<string, string> = {
    script: '<script src="/gone.js"></script>', style: '<link rel="stylesheet" href="/gone.js">',
    font: '<style>@font-face{src:url("/gone.js")}</style>', icon: '<link rel="icon" href="/gone.js">',
  };

  it('must exist, whichever page and kind of file it is', () => {
    for (const p of ['practice.html', 'review/[id].html', '+not-found.html']) {
      for (const html of Object.values(uses)) {
        const dir = fakeExport({ [p]: html });
        expect(() => checkReferences(dir, checkServiceWorker(dir))).toThrow(`${p} uses /gone.js, which is not in the export`);
      }
    }
  });

  it('must be kept for playing offline', () => {
    const dir = fakeExport();
    const kept = checkServiceWorker(dir).filter((u) => u !== `/${CSS}`);
    expect(() => checkReferences(dir, kept)).toThrow(/global-def456\.css, which sw\.js does not list/);
  });

  it('may be on another site, or be a link to a page', () => {
    const dir = fakeExport({ 'practice.html': '<script src="https://example.com/x.js"></script><a href="/gone">Gone</a>' });
    checkReferences(dir, checkServiceWorker(dir));
  });
});

describe('the web manifest', () => {
  const withManifest = (manifest: unknown) => folder({ 'manifest.json': JSON.stringify(manifest), 'icon.png': 'PNG' });

  it('finds icons by absolute and relative address', () => {
    for (const src of ['/icon.png', 'icon.png', './icon.png?v=2']) checkWebManifest(withManifest({ icons: [{ src }] }));
  });

  it('must have icons, and each must exist', () => {
    for (const manifest of [null, [], {}, { icons: [] }, { icons: 'icon.png' }]) {
      expect(() => checkWebManifest(withManifest(manifest))).toThrow('manifest.json has no icons');
    }
    expect(() => checkWebManifest(withManifest({ icons: [{ sizes: '1x1' }] }))).toThrow('an icon without a src');
    expect(() => checkWebManifest(withManifest({ icons: [{ src: '/icon.png' }, { src: '/big.png' }] }))).toThrow('uses the icon /big.png');
  });
});

describe('source maps', () => {
  it('are not shipped, as files, links or inside a script', () => {
    expect(() => checkNoSourceMaps(folder({ 'a/b.js.map': '{}' }))).toThrow('a/b.js.map is a source map');
    for (const comment of ['//# sourceMappingURL=a.js.map', '//# sourceMappingURL=data:application/json;base64,e30=', '/*# sourceMappingURL=a.css.map */']) {
      expect(() => checkNoSourceMaps(folder({ 'a.css': `x\n${comment}` }))).toThrow('a.css points to a source map');
    }
    checkNoSourceMaps(folder({ 'a.js': 'const roadmap = "sourceMappingURL";' }));
  });
});

describe('the size of the JavaScript', () => {
  it('may reach the budget but not pass it', () => {
    const dir = fakeExport();
    const size = checkBundleSize(dir);
    expect(checkBundleSize(dir, size)).toBe(size);
    expect(() => checkBundleSize(dir, size - 1)).toThrow(`is ${size} bytes gzipped, over the budget of ${size - 1}`);
  });

  it('counts every script the first page loads, and no others', () => {
    const two = '<script src="/a.js"></script><script src="/b.js"></script>';
    const dir = folder({ 'index.html': two, 'a.js': 'a', 'b.js': 'bb', 'c.js': 'ccc' });
    expect(checkBundleSize(dir)).toBe(gzipSync('a').length + gzipSync('bb').length);
  });

  it('is an error when the first page loads none', () => {
    expect(() => checkBundleSize(folder({ 'index.html': '<p>Hi</p>' }))).toThrow('loads no JavaScript bundle');
  });
});

describe('traces of the build machine', () => {
  const local = (text: string, options = {}) => () => checkNothingLocal(folder({ 'a.js': text }), { folders: [], ...options });

  it('are found in local addresses', () => {
    for (const url of ['http://localhost', 'http://localhost:8081/x', 'https://LOCALHOST/', 'ws://localhost:1', 'http://127.0.0.1:80', 'http://0.0.0.0/', 'http://[::1]:80/']) {
      expect(local(`fetch("${url}")`)).toThrow(`a.js contains the local address ${url}`);
    }
    expect(local('fetch(`http://localhost:${port}/`)')).toThrow('local address http://localhost');
  });

  it('are not seen in a host name or in the word alone', () => {
    for (const text of ['http://localhost.example.com/', 'http://localhosts/', 'http://127.0.0.11/', "{hostname:'localhost'}", 'localhost:8080', 'https://example.com/localhost']) {
      expect(local(text)).not.toThrow();
    }
  });

  it('are found in the folder it was built in, however the path is written', () => {
    const win = { folders: ['D:\\work\\my game'] };
    for (const text of ['"D:\\work\\my game\\a.ts"', '"D:\\\\work\\\\my game\\\\a.ts"', 'd:/work/my game/a.ts', 'file:///D:/work/my%20game/a.ts']) {
      expect(local(text, win)).toThrow('a.js contains a path from the build machine');
    }
    expect(local('at /srv/build/a.ts', { folders: ['/srv/build/'] })).toThrow('build machine: /srv/build');
    expect(local('/srv/builder and https://x.com/srv/build', { folders: ['/srv/build'] })).not.toThrow();
    expect(local('a / b', { folders: ['/'] })).not.toThrow();
  });

  it('are found in anyone’s home folder', () => {
    for (const path of ['/home/runner/work', '/Users/sam/game', 'C:\\Users\\sam', 'C:\\\\Users\\\\sam', 'c:/Users/sam']) {
      expect(local(`"${path}"`)).toThrow('build machine');
    }
    for (const text of ['https://example.com/home/page/', '"/home"', '"/Users"', 'the /home/ folder']) expect(local(text)).not.toThrow();
  });

  it('are found in every kind of file', () => {
    for (const f of ['practice.html', 'b.css', 'data.json', '_expo/.routes.json']) {
      expect(() => checkNothingLocal(folder({ [f]: 'http://localhost:1' }), { folders: [] })).toThrow(`${f} contains`);
    }
  });

  it('may be quoted by a case, but only the very same text', () => {
    const caseText = JSON.stringify({ why: 'https://localhost/Foo%20Bar came back wrong', s: 'open("/home/sam/x")' });
    expect(local('"https://localhost/Foo%20Bar" "/home/sam/x"', { caseText })).not.toThrow();
    expect(local('"https://localhost/Foo"', { caseText })).toThrow('local address');
    expect(local('"/home/alex/x"', { caseText })).toThrow('build machine');
    expect(local('"/home/sam/x"', { caseText, folders: ['/home/sam'] })).toThrow('build machine');
  });
});

describe('listing files', () => {
  it('gives sorted paths with forward slashes, hidden files too', () => {
    expect(listFiles(folder({ 'b/c.js': '', a: '', 'b/.hidden': '' }))).toEqual(['a', 'b/.hidden', 'b/c.js']);
    expect(listFiles(folder({}))).toEqual([]);
  });
});

describe('running the file', () => {
  const run = (dir: string, env = {}) =>
    spawnSync(process.execPath, [join(import.meta.dirname, 'check_dist.mjs'), dir], { encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '', ...env } });

  it('fails with the first problem, marked as an error on GitHub', () => {
    const dir = fakeExport();
    rmSync(join(dir, 'index.html'));
    const here = run(dir);
    expect(here.status).toBe(1);
    expect(here.stderr.trim()).toBe('Export check failed: index.html is missing');
    expect(run(dir, { GITHUB_ACTIONS: 'true' }).stderr.trim()).toBe('::error::index.html is missing');
  });

  it('prints the size and succeeds for an export with every page of the app', () => {
    const root = join(import.meta.dirname, '..');
    const ids = JSON.parse(readFileSync(join(root, 'content', 'cases.json'), 'utf8')).cases.map((c: { id: string }) => c.id);
    const pages = expectedPages(join(root, 'app'), ids);
    const { status, stdout, stderr } = run(fakeExport(Object.fromEntries(pages.map((p) => [p, page(p)]))));
    expect(stderr).toBe('');
    expect(stdout).toMatch(new RegExp(`JavaScript bundle: \\d+ bytes gzipped \\(budget ${BUNDLE_BUDGET}\\)`));
    expect(status).toBe(0);
  });
});
