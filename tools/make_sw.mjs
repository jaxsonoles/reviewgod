// Runs after `expo export`: writes dist/sw.js, which caches the whole game so it
// works offline after the first visit. The cache name is a hash of the files, so
// a new build replaces the old one.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name))
  .filter((f) => !f.endsWith('.map') && !f.endsWith('sw.js') && !f.endsWith('metadata.json'))
  .sort();

const hash = createHash('sha256');
for (const f of files) hash.update(f).update(readFileSync(f));
const version = hash.digest('hex').slice(0, 12);

const urls = files.map((f) => '/' + relative(dist, f).split(sep).map(encodeURIComponent).join('/'));

writeFileSync(
  join(dist, 'sw.js'),
  `const CACHE = 'got-through-${version}';
const FILES = new Set(${JSON.stringify(urls)});

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...FILES])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('got-through-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function pageFor(pathname) {
  const clean = pathname.replace(/\\/$/, '');
  for (const p of [clean + '.html', clean + '/index.html']) if (FILES.has(p)) return p;
  return null;
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    // Pages: network first so updates arrive, the cached page when offline.
    e.respondWith(
      fetch(e.request).catch(async () => {
        const page = pageFor(url.pathname);
        return (page && (await caches.match(page))) || (await caches.match('/index.html')) || Response.error();
      }),
    );
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
`,
);
console.log(`sw.js: ${urls.length} files, version ${version}`);
