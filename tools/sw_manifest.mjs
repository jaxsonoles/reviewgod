// Builds the precache file list, URLs, and content hash from an exported web dist/ folder.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** @param {string} rel POSIX relative path inside dist/ */
export function shouldInclude(rel) {
  const segs = rel.split('/');
  const base = segs[segs.length - 1];
  if (rel === 'sw.js' || rel === 'metadata.json' || rel === '_headers' || rel.endsWith('.map')) return false;
  if (base === '_sitemap.html' || base === '+not-found.html' || base === '404.html') return false;
  if (segs.some((s) => s.startsWith('.') || /^\(.+\)$/.test(s) || /\[.+\]/.test(s))) return false;
  return true;
}

/** @param {string} rel POSIX relative path inside dist/ */
export function toUrl(rel) {
  return encodeURI('/' + rel).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

/**
 * The address a host with clean addresses, such as Cloudflare Pages, answers for a file without a redirect:
 * `/` for index.html, `/about` for about.html, `/guide/` for guide/index.html. Other files keep their name.
 * @param {string} rel POSIX relative path inside dist/
 */
export function toAddress(rel) {
  return toUrl(rel.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, ''));
}

// The names `wrangler pages deploy` leaves out when it uploads a folder: IGNORE_LIST in its src/pages/validate.ts.
const SKIPPED_AT_THE_TOP = ['_worker.js', '_redirects', '_headers', '_routes.json', 'functions', '.wrangler'];
const SKIPPED_ANYWHERE = ['.DS_Store', 'node_modules', '.git'];

/**
 * The part of a path that makes the upload to Cloudflare Pages leave the file out, or null when it is uploaded.
 * @param {string} rel POSIX relative path inside dist/
 * @returns {string | null}
 */
export function skippedByUpload(rel) {
  const segs = rel.split('/');
  if (SKIPPED_AT_THE_TOP.includes(segs[0])) return segs[0];
  return segs.find((s) => SKIPPED_ANYWHERE.includes(s)) ?? null;
}

function normalizeLocalUrl(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  const path = trimmed.split(/[?#]/, 1)[0];
  if (!path.startsWith('/') || path.startsWith('//') || path === '/') return null;
  return path;
}

/**
 * Extract root-relative local asset URLs referenced via <link href>, src=, and CSS url() in HTML.
 * @param {string} html
 * @returns {string[]}
 */
export function extractHtmlAssets(html) {
  const found = new Set();
  const patterns = [
    /<link\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
    /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi,
  ];
  for (const re of patterns) {
    for (const m of html.matchAll(re)) {
      const url = normalizeLocalUrl(m[1] ?? m[2] ?? m[3]);
      if (url) found.add(url);
    }
  }
  return [...found];
}

/**
 * Extract core script and stylesheet asset URLs from index.html that are required to boot.
 * @param {string} html
 * @returns {string[]}
 */
export function extractRequiredAssets(html) {
  const found = new Set();
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
    const url = normalizeLocalUrl(m[1] ?? m[2] ?? m[3]);
    if (url) found.add(url);
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\brel\s*=\s*(?:"[^"]*\bstylesheet\b[^"]*"|'[^']*\bstylesheet\b[^']*'|stylesheet\b)/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const url = normalizeLocalUrl(href?.[1] ?? href?.[2] ?? href?.[3]);
    if (url) found.add(url);
  }
  return [...found];
}

/**
 * @param {string} distDir
 * @returns {{ version: string; cacheName: string; urls: string[]; required: string[] }}
 */
export function buildManifest(distDir) {
  const entries = readdirSync(distDir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => {
      const abs = join(f.parentPath, f.name);
      const rel = relative(distDir, abs).split(sep).join('/');
      return { abs, rel, url: toAddress(rel) };
    })
    .filter((e) => shouldInclude(e.rel))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

  const hash = createHash('sha256');
  // The address and not the file name: a cache made by a worker that kept the pages under other addresses
  // must not be taken for this one, even when the pages in it are the same.
  for (const e of entries) {
    hash.update(e.url).update('\0').update(readFileSync(e.abs)).update('\0');
  }
  // The stored pages keep the headers they came with, so new headers need a new cache as much as new pages do.
  const headersPath = join(distDir, '_headers');
  if (existsSync(headersPath)) hash.update('_headers').update('\0').update(readFileSync(headersPath)).update('\0');
  const version = hash.digest('hex').slice(0, 12);
  const urls = entries.map((e) => e.url);
  const urlSet = new Set(urls);

  const indexPath = join(distDir, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(`Missing index.html in ${distDir}`);
  }
  const indexHtml = readFileSync(indexPath, 'utf8');
  const referenced = extractHtmlAssets(indexHtml);
  const missing = referenced.filter((u) => !urlSet.has(u));
  if (missing.length > 0) {
    throw new Error(`index.html references assets missing from precache list: ${missing.join(', ')}`);
  }

  const requiredSet = new Set(['/']);
  for (const u of urls) {
    if (/^\/_expo\/static\/(js|css)\//.test(u)) requiredSet.add(u);
  }
  for (const u of extractRequiredAssets(indexHtml)) {
    if (urlSet.has(u)) requiredSet.add(u);
  }
  const required = urls.filter((u) => requiredSet.has(u));

  return {
    version,
    cacheName: `got-through-${version}`,
    urls,
    required,
  };
}
