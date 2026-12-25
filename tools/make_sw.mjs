// Runs after `expo export`: writes dist/sw.js, which caches the whole game so it
// works offline after the first visit. The cache name is a hash of the files, so
// a new build replaces the old one.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifest } from './sw_manifest.mjs';

/** @param {{ version: string; cacheName: string; urls: string[]; required: string[] }} manifest */
export function renderServiceWorker(manifest) {
  const runtimePath = join(import.meta.dirname, 'sw_runtime.mjs');
  const runtime = readFileSync(runtimePath, 'utf8').replace(/^export /gm, '').trim();

  return `const CACHE = ${JSON.stringify(manifest.cacheName)};
const FILES = new Set(${JSON.stringify(manifest.urls)});
const REQUIRED = new Set(${JSON.stringify(manifest.required)});

${runtime}

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .has(CACHE)
      .then((had) =>
        caches
          .open(CACHE)
          .then((c) => precache(c, { files: FILES, required: REQUIRED, origin: location.origin }))
          // A failed install leaves no half-filled cache behind. A cache that was there before is left
          // alone: when only the worker code changed, the worker before this one is still using it.
          .catch((err) => (had ? Promise.reject(err) : caches.delete(CACHE).then(() => Promise.reject(err)))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('got-through-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const response = handleFetch(e.request, { files: FILES, origin: location.origin, cacheName: CACHE });
  if (response) e.respondWith(response);
});
`;
}

/** @param {string} distDir */
export function writeServiceWorker(distDir) {
  const manifest = buildManifest(distDir);
  const source = renderServiceWorker(manifest);
  writeFileSync(join(distDir, 'sw.js'), source);
  return { ...manifest, source };
}

const isMain =
  Boolean(process.argv[1]) &&
  (process.platform === 'win32'
    ? resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isMain) {
  const dist = process.argv[2] ? resolve(process.argv[2]) : join(import.meta.dirname, '..', 'dist');
  const info = writeServiceWorker(dist);
  console.log(`sw.js: ${info.urls.length} files, version ${info.version}`);
}
