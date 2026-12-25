// Runs after `expo export` and before `make_sw.mjs`: prepares dist/ for Cloudflare Pages.
// Copies +not-found.html to 404.html, removes _sitemap.html and duplicate route-group
// folders such as (tabs)/, computes inline script hashes from the built pages, and writes _headers.
import { copyFileSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectInlineScriptHashes, renderHeaders } from './headers.mjs';

export { renderHeaders } from './headers.mjs';
export const HEADERS = renderHeaders();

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
 * @returns {{ removed: string[]; scriptHashes: string[] }}
 */
export function prepareDist(distDir) {
  const notFound = join(distDir, '+not-found.html');
  if (!existsSync(notFound)) {
    throw new Error('Cannot write 404.html: +not-found.html is missing');
  }
  copyFileSync(notFound, join(distDir, '404.html'));

  const removed = [];
  const sitemap = join(distDir, '_sitemap.html');
  if (existsSync(sitemap)) {
    rmSync(sitemap, { force: true });
    removed.push('_sitemap.html');
  }
  removeRouteGroups(distDir, '', removed);

  const scriptHashes = collectInlineScriptHashes(distDir);
  writeFileSync(join(distDir, '_headers'), renderHeaders(scriptHashes), 'utf8');

  return { removed, scriptHashes };
}

const isMain =
  Boolean(process.argv[1]) &&
  (process.platform === 'win32'
    ? resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isMain) {
  const dist = process.argv[2] ? resolve(process.argv[2]) : join(import.meta.dirname, '..', 'dist');
  const { removed, scriptHashes } = prepareDist(dist);
  const cleaned = removed.length > 0 ? `, removed ${removed.join(', ')}` : '';
  console.log(`Prepared export: wrote 404.html and _headers (${scriptHashes.length} inline script hash${scriptHashes.length === 1 ? '' : 'es'})${cleaned}`);
}
