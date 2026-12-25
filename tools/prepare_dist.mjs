// Runs after `expo export` and before `make_sw.mjs`: prepares dist/ for Cloudflare Pages.
// Copies +not-found.html to 404.html, writes _headers, and removes _sitemap.html and
// duplicate route-group folders such as (tabs)/.
import { copyFileSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Cloudflare Pages applies matching rules top to bottom and joins duplicate header names
// with commas, so narrower cache rules must detach Cache-Control before replacing it.
// Clean URLs (such as /practice or /review/<id>) are covered by /* alongside /, /index.html,
// /sw.js and /manifest.json.
export const HEADERS = `# Every page, the service worker and the manifest revalidate on each load.
/*
  Cache-Control: no-cache

# Hashed bundles and assets never change at a given address.
/_expo/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable

/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`;

/**
 * Removes Expo route-group folders like `(tabs)/` anywhere inside `dir`.
 * @param {string} dir
 * @param {string} [prefix]
 * @param {string[]} [removed]
 * @returns {string[]}
 */
function removeRouteGroups(dir, prefix = '', removed = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(dir, entry.name);
    if (/^\(.+\)$/.test(entry.name)) {
      rmSync(full, { recursive: true, force: true });
      removed.push(`${rel}/`);
    } else {
      removeRouteGroups(full, rel, removed);
    }
  }
  return removed;
}

/**
 * Prepares a static Expo web export in `distDir` for Cloudflare Pages.
 * @param {string} distDir
 * @returns {{ removed: string[] }}
 */
export function prepareDist(distDir) {
  const notFound = join(distDir, '+not-found.html');
  if (!existsSync(notFound)) {
    throw new Error('Cannot write 404.html: +not-found.html is missing');
  }
  copyFileSync(notFound, join(distDir, '404.html'));
  writeFileSync(join(distDir, '_headers'), HEADERS, 'utf8');

  const removed = [];
  const sitemap = join(distDir, '_sitemap.html');
  if (existsSync(sitemap)) {
    rmSync(sitemap, { force: true });
    removed.push('_sitemap.html');
  }
  removeRouteGroups(distDir, '', removed);

  return { removed };
}

const isMain =
  Boolean(process.argv[1]) &&
  (process.platform === 'win32'
    ? resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isMain) {
  const dist = process.argv[2] ? resolve(process.argv[2]) : join(import.meta.dirname, '..', 'dist');
  const { removed } = prepareDist(dist);
  const cleaned = removed.length > 0 ? `, removed ${removed.join(', ')}` : '';
  console.log(`Prepared export: wrote 404.html and _headers${cleaned}`);
}
