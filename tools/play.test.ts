/// <reference types="bun" />
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { spawn } from 'node:child_process';
import * as fc from 'fast-check';
import { createReadStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { hashOf, headersFor, parseHeaders, renderHeaders } from './headers.mjs';
import { createHandler, headerPath, resolveFile } from './play.mjs';

const FOREVER = 'public, max-age=31536000, immutable';
const ENTRY = '_expo/static/js/web/entry-abc123.js';

// The export sits next to files that must never be served.
let root: string;
let dist: string;

function write(rel: string, content = rel) {
  const full = join(root, ...rel.split('/'));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'got-through-play-'));
  dist = join(root, 'dist');
  for (const f of ['secret.txt', 'secret.html', 'index.html', 'dist.html', 'dist-old/secret.txt']) write(f, 'SECRET');
  for (const f of ['index.html', 'practice.html', '404.html', '+not-found.html', 'review/some-case.html', 'guide/index.html', 'sw.js',
    'manifest.json', 'favicon.ico', 'icon-192.png', 'logo.svg', 'data.bin', 'with space.txt', 'both.html', 'both/index.html',
    ENTRY, '_expo/static/css/global-abc.css', 'assets/font.ttf', 'assets/font.woff2']) write(`dist/${f}`);
  write('dist/_headers', renderHeaders());
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

const servers: Server[] = [];
afterEach(() => {
  while (servers.length > 0) servers.pop()!.close();
});

async function start(options?: Parameters<typeof createHandler>[1], folder = dist): Promise<number> {
  const server = createServer(createHandler(folder, options));
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return (server.address() as AddressInfo).port;
}

/** Sends the path exactly as written: fetch() would tidy up `..` before it left. */
function raw(port: number, path: string): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    let text = '';
    const socket = connect(port, '127.0.0.1', () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    });
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => (text += chunk));
    socket.on('error', fail);
    socket.on('close', () => done({ status: Number(text.split(' ')[1]), text }));
  });
}

describe('finding the file for a path', () => {
  const found = (path: string) => resolveFile(dist, path)?.slice(dist.length + 1).split(sep).join('/') ?? null;

  it('serves a page with or without .html, and a folder by its index page', () => {
    expect(found('/')).toBe('index.html');
    expect(found('/index.html')).toBe('index.html');
    expect(found('/practice')).toBe('practice.html');
    expect(found('/practice.html')).toBe('practice.html');
    expect(found('/review/some-case')).toBe('review/some-case.html');
    expect(found('/guide')).toBe('guide/index.html');
    expect(found('/guide/')).toBe('guide/index.html');
  });

  it('prefers the page over the folder when both exist', () => {
    expect(found('/both')).toBe('both.html');
  });

  it('finds nothing for a missing page, _headers, or a folder without an index page', () => {
    for (const path of ['/nope', '/_headers', '/_HEADERS', '/_headers/', '/_headers//', '/_headers\\', '/review', '/review/', '/review/other', '/assets']) expect(found(path)).toBeNull();
  });

  it('never leaves the export, however the way out is written', () => {
    const ways = ['/..', '/../', '/../secret.txt', '/../secret', '/../index.html', '/practice/../../secret.txt', '/./.././secret.txt',
      '..', '../secret.txt', '\\..\\secret.txt', '/..\\secret.txt', '/_expo\\..\\..\\secret', '/../dist-old/secret.txt',
      join(root, 'secret.txt'), `/${join(root, 'secret.txt')}`, '//secret.txt'];
    for (const path of ways) expect({ path, file: resolveFile(dist, path) }).toEqual({ path, file: null });
  });

  it('finds nothing for a path with a colon, which on Windows can name another stream of a file', () => {
    for (const path of ['/_headers::$DATA', '/_headers:x', '/index.html::$DATA', '/C:/secret.txt']) expect([path, found(path)]).toEqual([path, null]);
  });

  it('gives a path the headers of the place it leads to', () => {
    expect(headerPath('/_expo/../index.html')).toBe('/index.html');
    expect(headerPath('/_expo\\..\\index.html')).toBe('/index.html');
    expect(headerPath('/assets/./a.png')).toBe('/assets/a.png');
    expect(headerPath('/_expo/static/js/web/a.js')).toBe('/_expo/static/js/web/a.js');
    expect(headerPath('/')).toBe('/');
  });

  it('answers null for a null byte and for a path longer than any file name', () => {
    expect(resolveFile(dist, '/index.html\0')).toBeNull();
    expect(resolveFile(dist, '/index.html\0.png')).toBeNull();
    expect(resolveFile(dist, '/' + 'a'.repeat(100_000))).toBeNull();
    expect(resolveFile(dist, '/' + 'a/'.repeat(20_000))).toBeNull();
  });

  it('stays inside the export for any mix of path pieces', async () => {
    const piece = fc.constantFrom('..', '.', '', 'secret', 'secret.txt', 'dist', 'dist-old', 'index.html', 'practice', 'assets', '\0', 'C:', '%2e%2e');
    const path = fc.array(fc.tuple(fc.constantFrom('/', '\\', '//'), piece), { maxLength: 6 }).map((p) => p.flat().join(''));
    await fc.assert(
      fc.property(path, (p) => {
        const file = resolveFile(dist, p);
        return file === null || file.startsWith(dist + sep);
      }),
      { seed: 7, numRuns: 300 },
    );
  });

  it('stays inside the export when the path comes back to its root, as in /practice%2f..', async () => {
    // `dist` + '.html' is a file next to the export, and it must not be served.
    expect(resolveFile(dist, '/practice/..')).toBe(join(dist, 'index.html'));
    expect(resolveFile(dist, '/')).toBe(join(dist, 'index.html'));
    const port = await start();
    for (const path of ['/practice%2f..', '/practice/..', '/..', '/.']) {
      expect((await raw(port, path)).text).not.toContain('SECRET');
    }
  });
});

describe('answering a request', () => {
  it('sends each kind of file with its own content type', async () => {
    const port = await start();
    const kinds: Record<string, string> = {
      '/': 'text/html; charset=utf-8', '/sw.js': 'text/javascript; charset=utf-8',
      '/_expo/static/css/global-abc.css': 'text/css; charset=utf-8', '/manifest.json': 'application/json',
      '/icon-192.png': 'image/png', '/favicon.ico': 'image/x-icon', '/logo.svg': 'image/svg+xml',
      '/assets/font.ttf': 'font/ttf', '/assets/font.woff2': 'font/woff2', '/data.bin': 'application/octet-stream',
    };
    for (const [path, type] of Object.entries(kinds)) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      expect({ path, status: res.status, type: res.headers.get('content-type') }).toEqual({ path, status: 200, type });
      await res.text();
    }
  });

  it('sends the file itself, and ignores the query', async () => {
    const port = await start();
    expect(await (await fetch(`http://127.0.0.1:${port}/practice?from=share`)).text()).toBe('dist/practice.html');
    expect(await (await fetch(`http://127.0.0.1:${port}/with%20space.txt`)).text()).toBe('dist/with space.txt');
  });

  it('lets browsers keep hashed files for a year and makes them ask again for the rest', async () => {
    const port = await start();
    const rules = { [`/${ENTRY}`]: FOREVER, '/assets/font.ttf': FOREVER, '/': 'no-cache', '/practice': 'no-cache', '/sw.js': 'no-cache', '/manifest.json': 'no-cache' };
    for (const [path, rule] of Object.entries(rules)) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      expect({ path, rule: res.headers.get('cache-control') }).toEqual({ path, rule });
      await res.text();
    }
  });

  it('answers a missing page with the 404 page, which is never kept', async () => {
    const port = await start();
    for (const path of ['/nope', '/_headers', '/_expo/static/js/web/entry-old.js', '/assets/gone.png']) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      expect({ path, status: res.status, cache: res.headers.get('cache-control') }).toEqual({ path, status: 404, cache: 'no-cache' });
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(await res.text()).toBe('dist/404.html');
    }
  });

  it('never sends a file from outside the export', async () => {
    const port = await start();
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/%2e%2e%2fsecret.txt', '/..%2fsecret', '/..%5csecret.txt', '/%5c..%5csecret.txt',
      '/_expo/..%2f..%2fsecret.txt', '/..%2fdist-old%2fsecret.txt', '/%252e%252e%252fsecret.txt', '/index.html%00', '/..%2f%00',
      `/${encodeURIComponent(join(root, 'secret.txt'))}`, '/' + 'a'.repeat(5000)]) {
      const { status, text } = await raw(port, path);
      expect({ path, status }).toEqual({ path, status: 404 });
      expect(text).not.toContain('SECRET');
    }
  });

  it('sends every header Cloudflare Pages would send, on pages, files and the 404 page', async () => {
    const port = await start();
    for (const [path, as] of [['/', '/'], ['/practice', '/practice'], [`/${ENTRY}`, `/${ENTRY}`], ['/nope', '/404.html']]) {
      const wanted = headersFor(parseHeaders(renderHeaders()), as);
      expect(Object.keys(wanted)).toContain('content-security-policy');
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      expect({ path, headers: Object.fromEntries(res.headers) }).toMatchObject({ path, headers: wanted });
      await res.text();
    }
  });

  it('follows a rebuilt _headers, and serves nothing without a good one', async () => {
    const folder = join(root, 'rebuilt');
    for (const f of ['index.html', '404.html']) write(`rebuilt/${f}`);
    const port = await start(undefined, folder);
    const visit = () => fetch(`http://127.0.0.1:${port}/`);
    expect((await visit()).status).toBe(503);
    write('rebuilt/_headers', 'not a rule');
    expect((await visit()).status).toBe(503);
    for (const script of ['one();', 'two();']) {
      write('rebuilt/_headers', renderHeaders([hashOf(script)]));
      const res = await visit();
      expect(res.status).toBe(200);
      expect(res.headers.get('content-security-policy')).toContain(hashOf(script));
    }
  });

  it('answers 400 to an address that cannot be decoded, and keeps running', async () => {
    const port = await start();
    for (const path of ['/%', '/%zz', '/%c3%28', '/practice%']) {
      expect({ path, status: (await raw(port, path)).status }).toEqual({ path, status: 400 });
    }
    expect((await raw(port, '/')).status).toBe(200);
  });
});

describe('answering as a host that got only what is uploaded', () => {
  const paths = ['/assets/node_modules/font.ttf', '/assets/node_modules/%66ont.ttf', '/functions/page'];
  const statuses = async (port: number, asked: string[]) =>
    Promise.all(asked.map(async (path) => (await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' })).status));

  beforeAll(() => ['assets/node_modules/font.ttf', 'functions/page.html'].forEach((f) => write(`dist/${f}`)));

  it('does not find a file that the upload skips, but finds the others', async () => {
    for (const cleanUrls of [false, true]) {
      const port = await start({ uploadedOnly: true, cleanUrls });
      expect(await statuses(port, paths)).toEqual([404, 404, 404]);
      expect(await statuses(port, ['/', '/practice', '/assets/font.ttf', `/${ENTRY}`])).toEqual([200, 200, 200, 200]);
    }
  });

  it('is off unless asked for', async () => {
    expect(await statuses(await start(), paths)).toEqual([200, 200, 200]);
  });
});

describe('answering as a host with clean addresses', () => {
  const ask = async (port: number, path: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' });
    return [res.status, res.headers.get('location') ?? (await res.text())];
  };

  it('sends every other way to write a page to its clean address, and keeps the query', async () => {
    const port = await start({ cleanUrls: true });
    const wanted = {
      '/index.html': '/', '/index': '/', '/practice.html': '/practice', '/practice/': '/practice',
      '/review/some-case.html': '/review/some-case', '/review/some-case.html?mode=shift&pos=4': '/review/some-case?mode=shift&pos=4',
      '/guide': '/guide/', '/guide/index': '/guide/', '/guide/index.html': '/guide/', '/404.html': '/404',
    };
    for (const [path, to] of Object.entries(wanted)) expect([path, ...(await ask(port, path))]).toEqual([path, 308, to]);
  });

  it('answers clean addresses, other files and missing pages at once', async () => {
    const port = await start({ cleanUrls: true });
    for (const [path, file] of [['/', 'index.html'], ['/practice', 'practice.html'], ['/review/some-case', 'review/some-case.html'],
      ['/guide/', 'guide/index.html'], ['/both', 'both.html'], ['/both/', 'both/index.html'], ['/sw.js', 'sw.js'], ['/with%20space.txt', 'with space.txt']]) {
      expect([path, ...(await ask(port, path))]).toEqual([path, 200, `dist/${file}`]);
    }
    for (const path of ['/nope', '/nope.html', '/nope/', '/review/']) {
      expect([path, ...(await ask(port, path))]).toEqual([path, 404, 'dist/404.html']);
    }
  });

  it('is not how the local server answers unless it is asked to', async () => {
    const port = await start();
    expect(await ask(port, '/practice.html')).toEqual([200, 'dist/practice.html']);
  });
});

describe('while the export is being rebuilt', () => {
  const vanish = (file: string) => {
    rmSync(file, { force: true });
    return createReadStream(file);
  };

  it('answers 503 for a file deleted between finding and opening it, and keeps running', async () => {
    write('dist/_expo/doomed.js');
    const port = await start({ open: (file) => (file.endsWith('doomed.js') ? vanish(file) : createReadStream(file)) });
    const res = await fetch(`http://127.0.0.1:${port}/_expo/doomed.js`);
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200);
  });

  it('answers 404 when the 404 page, or the whole export, is gone', async () => {
    const port = await start(undefined, join(root, 'not-built-yet'));
    for (const path of ['/', '/nope', '/_expo/x.js']) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      expect({ path, status: res.status, cache: res.headers.get('cache-control') }).toEqual({ path, status: 404, cache: 'no-cache' });
    }
  });
});

describe('running the file', () => {
  const script = join(import.meta.dirname, 'play.mjs');

  /** Runs play.mjs until it prints something that matches, or ends. */
  function run(args: string[], until: RegExp): Promise<{ out: string; code: number | null }> {
    return new Promise((done, fail) => {
      let out = '';
      const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, PORT: '0' } });
      const read = (chunk: Buffer) => {
        out += chunk;
        if (until.test(out)) child.kill();
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('error', fail);
      child.on('close', (code) => done({ out, code }));
    });
  }

  it('serves the folder it is given and says where', async () => {
    expect((await run([dist], /Computer.*\n/)).out).toMatch(/Got Through is running\n {2}Computer {2}http:\/\/localhost:\d+/);
  });

  it('says how to make a build, and fails, when there is none', async () => {
    const { out, code } = await run([join(root, 'not-built-yet')], /$^/);
    expect(out).toContain('No build found. Run: bun run build:web');
    expect(code).toBe(1);
  });
});
