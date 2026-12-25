// Checks a finished web export before it is shipped, and stops at the first problem.
//   node tools/check_dist.mjs [dist folder]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { FOREVER, hashOf, headersFor, inlineCode, parseHeaders } from './headers.mjs';
import { extractHtmlAssets, extractRequiredAssets, skippedByUpload, toAddress, toUrl } from './sw_manifest.mjs';

const ROOT = resolve(import.meta.dirname, '..');

/**
 * Most the JavaScript that index.html loads may weigh, in gzipped bytes. It was 1,122,000 in
 * December 2026 with 67 cases inside. Raise it on purpose, not to make a surprise go away.
 */
export const BUNDLE_BUDGET = 1_200_000;

/** @param {unknown} ok @param {string} problem @returns {asserts ok} */
function need(ok, problem) {
  if (!ok) throw new Error(problem);
}

/**
 * Every file under a folder, as sorted relative paths with forward slashes. Comparing with these,
 * and not asking the disk, also catches a wrong capital letter on Windows and macOS.
 * @param {string} dir
 */
export function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => relative(dir, join(f.parentPath, f.name)).split(sep).join('/'))
    .sort();
}

/**
 * The HTML file each route in app/ is exported to, plus one for every case.
 * @param {string} appDir
 * @param {string[]} caseIds
 */
export function expectedPages(appDir, caseIds) {
  const pages = listFiles(appDir)
    .filter((f) => /\.[jt]sx?$/.test(f))
    .map((f) => f.replace(/\.[jt]sx?$/, '').split('/').filter((s) => !/^\(.+\)$/.test(s)).join('/'))
    .filter((f) => !/(^|\/)(_layout|\+html|\+native-intent|.*\+api)$/.test(f));
  return [...pages, ...caseIds.map((id) => `review/${id}`)].map((p) => `${p}.html`).sort();
}

// Skipped as files of the site, but read as its settings and sent along.
const SETTINGS = ['_headers', '_redirects'];

/** @param {string} dist @param {string[]} pages */
export function checkFiles(dist, pages) {
  const files = new Set(listFiles(dist));
  for (const f of ['index.html', 'sw.js', 'sw-register.js', 'manifest.json', '+not-found.html', '404.html', '_headers', ...pages]) {
    need(files.has(f), `${f} is missing`);
    need(readFileSync(join(dist, f), 'utf8').trim() !== '', `${f} is empty`);
  }
  need(!files.has('_sitemap.html'), '_sitemap.html must not be in the export');
  for (const f of files) {
    need(!f.split('/').some((s) => /^\(.+\)$/.test(s)), `${f} must not be in the export`);
    const skipped = SETTINGS.includes(f) ? null : skippedByUpload(f);
    need(skipped === null, `${f} would be missing on the site: the upload to Cloudflare Pages skips ${skipped}`);
  }
}

const NO_CACHE_PATHS = [
  '/', '/index.html', '/practice', '/about', '/licenses', '/review/some-case',
  '/sw.js', '/sw-register.js', '/manifest.json', '/404.html', '/no-such-page',
];
const IMMUTABLE_PATHS = [
  '/_expo/static/js/web/entry-abc123.js',
  '/_expo/static/css/global-def456.css',
  '/assets/packages/@fonts/Mono.abc.ttf',
];

/**
 * The inline scripts every page has, once each. The build allows whatever inline scripts it finds, so this
 * list is where someone decides that one may be there.
 */
export const INLINE_SCRIPTS = [
  // Expo Router: tells the bundle that the page was rendered when the game was built.
  'globalThis.__EXPO_ROUTER_HYDRATE__=true;',
];

/**
 * What every address must send besides Cache-Control. Written out here and not taken from headers.mjs, so
 * that a header made weaker or lost there fails the check. Changing one on purpose takes both files.
 */
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    `default-src 'self'; ${["script-src 'self'", ...INLINE_SCRIPTS.map(hashOf).sort()].join(' ')}; style-src 'self' 'unsafe-inline'; ` +
    "img-src 'self'; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; " +
    "frame-ancestors 'none'; base-uri 'self'; form-action 'none'; object-src 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** @param {string} dist */
export function checkHeaders(dist) {
  const rules = parseHeaders(readFileSync(join(dist, '_headers'), 'utf8'));
  /** @param {string} path @param {string} name @param {string} value */
  const needHeader = (path, name, value) => {
    const got = headersFor(rules, path)[name.toLowerCase()];
    need(got === value, `_headers must give ${path} ${name}: ${value} (got ${got ?? 'none'})`);
  };
  for (const path of NO_CACHE_PATHS) needHeader(path, 'Cache-Control', 'no-cache');
  for (const path of IMMUTABLE_PATHS) needHeader(path, 'Cache-Control', FOREVER);

  const files = listFiles(dist).filter((f) => f !== '_headers');
  for (const page of files.filter((f) => f.endsWith('.html'))) {
    const { scripts, attributes } = inlineCode(readFileSync(join(dist, page), 'utf8'));
    need(attributes.length === 0, `${page} has code in an attribute, which Content-Security-Policy blocks: ${attributes[0]}`);
    const missing = [...INLINE_SCRIPTS];
    for (const script of scripts) {
      const at = missing.indexOf(script);
      need(
        at !== -1,
        `${page} has an inline script that is not expected: ${script.trim().slice(0, 100)} ` +
          '(move it to a file in public/, or add it to INLINE_SCRIPTS in tools/check_dist.mjs on purpose)',
      );
      missing.splice(at, 1);
    }
    need(missing.length === 0, `${page} does not have the inline script that INLINE_SCRIPTS in tools/check_dist.mjs expects: ${missing[0]}`);
  }
  // Every file, and every page without its .html too.
  const addresses = files.map(toUrl).flatMap((url) => [url, url.replace(/\.html$/, '')]);
  for (const path of new Set([...NO_CACHE_PATHS, ...IMMUTABLE_PATHS, ...addresses])) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) needHeader(path, name, value);
  }
  return rules;
}

/**
 * The service worker is valid JavaScript and everything it will download exists.
 * @param {string} dist
 * @returns {string[]} the URLs it keeps for playing offline
 */
export function checkServiceWorker(dist) {
  const source = readFileSync(join(dist, 'sw.js'), 'utf8');
  try {
    new Script(source, { filename: 'sw.js' });
  } catch (err) {
    throw new Error(`sw.js is not valid JavaScript: ${err instanceof Error ? err.message : err}`);
  }
  const registerPath = join(dist, 'sw-register.js');
  if (existsSync(registerPath)) {
    const regSource = readFileSync(registerPath, 'utf8');
    try {
      new Script(regSource, { filename: 'sw-register.js' });
    } catch (err) {
      throw new Error(`sw-register.js is not valid JavaScript: ${err instanceof Error ? err.message : err}`);
    }
  }
  const list = (/** @type {string} */ name) => {
    const m = source.match(new RegExp(`^const ${name} = new Set\\((\\[.*\\])\\);$`, 'm'));
    need(m, `sw.js has no ${name} list`);
    return /** @type {string[]} */ (JSON.parse(m[1]));
  };
  const urls = list('FILES');
  for (const skip of ['/404', '/_headers', '/_sitemap', '/+not-found']) {
    for (const url of [skip, `${skip}.html`]) need(!urls.includes(url), `sw.js must not list ${url}`);
  }
  const real = new Map(listFiles(dist).map((f) => [toAddress(f), f]));
  for (const url of urls) {
    need(!url.endsWith('.html'), `sw.js lists ${url}, which Cloudflare Pages redirects. List the address without .html`);
    const skipped = skippedByUpload(real.get(url) ?? decodeURIComponent(url).slice(1));
    need(skipped === null, `sw.js lists ${url}, but the upload to Cloudflare Pages skips ${skipped}`);
    need(real.has(url), `sw.js lists ${url}, which is not in the export`);
  }
  need(urls.includes('/'), 'sw.js does not list /, the start page');
  for (const url of list('REQUIRED')) need(urls.includes(url), `sw.js requires ${url} but does not list it`);
  return urls;
}

/**
 * Every script, style, font and icon the pages ask for exists and is kept for playing offline.
 * @param {string} dist
 * @param {string[]} precached
 */
export function checkReferences(dist, precached) {
  const files = listFiles(dist);
  const real = new Set(files.map(toUrl));
  const kept = new Set(precached);
  for (const page of files.filter((f) => f.endsWith('.html'))) {
    for (const url of extractHtmlAssets(readFileSync(join(dist, page), 'utf8'))) {
      need(real.has(url), `${page} uses ${url}, which is not in the export`);
      need(kept.has(url), `${page} uses ${url}, which sw.js does not list, so it would be missing offline`);
    }
  }
}

/** @param {string} dist */
export function checkWebManifest(dist) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
  } catch (err) {
    throw new Error(`manifest.json is not valid JSON: ${err instanceof Error ? err.message : err}`);
  }
  const icons = manifest?.icons;
  need(Array.isArray(icons) && icons.length > 0, 'manifest.json has no icons');
  const real = new Set(listFiles(dist).map(toUrl));
  for (const { src } of icons) {
    need(typeof src === 'string' && src !== '', 'manifest.json has an icon without a src');
    const url = new URL(src, 'http://x/manifest.json').pathname;
    need(real.has(url), `manifest.json uses the icon ${src}, which is not in the export`);
  }
}

/**
 * Every page has a title of its own, one main part and a link that leads to it, before any script runs.
 * @param {string} dist
 */
export function checkTitlesAndLandmarks(dist) {
  /** @type {Map<string, string>} */
  const seen = new Map();
  /** @type {string | undefined} */
  let copied;
  for (const page of listFiles(dist).filter((f) => f.endsWith('.html'))) {
    const html = readFileSync(join(dist, page), 'utf8').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
    const titles = [...html.matchAll(/<title\b[^>]*>([^<]*)<\/title>/g)].map((m) => m[1].trim());
    need(titles.length === 1, `${page} has ${titles.length} titles instead of one`);
    need(/^\S.* - Got Through$/.test(titles[0]), `${page} has the title "${titles[0]}", which does not say what the page is`);
    if (page === '404.html') copied = titles[0];
    else {
      need(!seen.has(titles[0]), `${page} and ${seen.get(titles[0])} have the same title: ${titles[0]}`);
      seen.set(titles[0], page);
    }
    const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
    /** @param {string} name @param {string} role */
    const landmarks = (name, role) => tags.filter((t) => new RegExp(`^<${name}\\b|\\srole="${role}"`, 'i').test(t));
    const mains = landmarks('main', 'main');
    need(mains.length === 1, `${page} has ${mains.length} main landmarks instead of one`);
    need(/\sid="content"/.test(mains[0]), `${page} has a main landmark that "Skip to content" does not lead to`);
    need((html.match(/<a\b[^>]*\shref="#content"/g) ?? []).length === 1, `${page} does not have one "Skip to content" link`);
    for (const nav of landmarks('nav', 'navigation')) need(/\saria-label="\s*[^"\s]/.test(nav), `${page} has a navigation without a name`);
  }
  // It is a copy of that page.
  const original = [...seen].find(([, page]) => page === '+not-found.html')?.[0];
  need(copied === original, `404.html has the title "${copied}" and +not-found.html has "${original}"`);
}

/** @param {string} dist */
export function checkNoSourceMaps(dist) {
  for (const f of listFiles(dist)) {
    need(!f.endsWith('.map'), `${f} is a source map`);
    if (/\.(js|css)$/.test(f)) {
      need(!/[#@]\s*sourceMappingURL=/.test(readFileSync(join(dist, f), 'utf8')), `${f} points to a source map`);
    }
  }
}

/**
 * @param {string} dist
 * @param {number} [budget]
 * @returns {number} gzipped size, in bytes, of the JavaScript that index.html loads
 */
export function checkBundleSize(dist, budget = BUNDLE_BUDGET) {
  const scripts = extractRequiredAssets(readFileSync(join(dist, 'index.html'), 'utf8')).filter((u) => u.endsWith('.js'));
  need(scripts.length > 0, 'index.html loads no JavaScript bundle');
  const size = scripts.reduce((sum, url) => sum + gzipSync(readFileSync(join(dist, decodeURIComponent(url)))).length, 0);
  need(size <= budget, `the JavaScript bundle is ${size} bytes gzipped, over the budget of ${budget}`);
  return size;
}

const LOCAL_URL =
  /\b(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?![\w-]|\.\w)(?::\d+)?(?:[/?#][^\s"'`<>\\)]*)?/gi;
const HOME_PATH = /(?<![\w.-])(?:\/(?:home|Users)\/[\w.-]+\/|[a-z]:[\\/]{1,2}Users[\\/])/gi;

/** Matches a folder however a bundler may have written it. @param {string} folder */
function folderPattern(folder) {
  const forward = folder.replaceAll('\\', '/').replace(/\/+$/, '');
  const spellings = [forward, encodeURI(forward), forward.replaceAll('/', '\\'), forward.replaceAll('/', '\\\\')];
  const escaped = spellings.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![\\w.-])(?:${escaped.join('|')})(?![\\w.-])`, 'i');
}

/**
 * Nothing points at the computer the export was built on.
 * @param {string} dist
 * @param {{ folders?: string[]; caseText?: string }} [options] `caseText` is the code and prose of
 *   the cases, which may quote such an address or path: the same text is then fine in the export.
 */
export function checkNothingLocal(dist, { folders = [ROOT, homedir()], caseText = '' } = {}) {
  const quoted = new Set([...caseText.matchAll(LOCAL_URL), ...caseText.matchAll(HOME_PATH)].map((m) => m[0]));
  const builtIn = folders.filter((f) => /[^\\/]/.test(f)).map(folderPattern);
  for (const f of listFiles(dist)) {
    const text = readFileSync(join(dist, f), 'utf8');
    for (const [url] of text.matchAll(LOCAL_URL)) need(quoted.has(url), `${f} contains the local address ${url}`);
    for (const pattern of builtIn) {
      const m = text.match(pattern);
      need(!m, `${f} contains a path from the build machine: ${m?.[0]}`);
    }
    for (const [path] of text.matchAll(HOME_PATH)) need(quoted.has(path), `${f} contains a path from the build machine: ${path}`);
  }
}

/**
 * Runs every check. Throws an Error that says what is wrong at the first problem.
 * @param {string} dist
 * @param {{ pages: string[]; budget?: number; folders?: string[]; caseText?: string }} options
 */
export function checkDist(dist, { pages, budget, folders, caseText }) {
  need(existsSync(dist), `${dist} does not exist. Run: bun run build:web`);
  checkFiles(dist, pages);
  checkHeaders(dist);
  const urls = checkServiceWorker(dist);
  checkReferences(dist, urls);
  checkWebManifest(dist);
  checkTitlesAndLandmarks(dist);
  checkNoSourceMaps(dist);
  const size = checkBundleSize(dist, budget);
  checkNothingLocal(dist, { folders, caseText });
  return { pages: pages.length, precached: urls.length, size };
}

function main() {
  const dist = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'dist');
  try {
    const caseText = readFileSync(join(ROOT, 'content', 'cases.json'), 'utf8');
    const ids = JSON.parse(caseText).cases.map((/** @type {{ id: string }} */ c) => c.id);
    const info = checkDist(dist, { pages: expectedPages(join(ROOT, 'app'), ids), caseText });
    console.log(`JavaScript bundle: ${info.size} bytes gzipped (budget ${BUNDLE_BUDGET})`);
    console.log(`Export is fine: ${info.pages} pages, ${info.precached} files kept for playing offline`);
  } catch (err) {
    const problem = err instanceof Error ? err.message : String(err);
    console.error(process.env.GITHUB_ACTIONS ? `::error::${problem}` : `Export check failed: ${problem}`);
    process.exit(1);
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  (process.platform === 'win32'
    ? resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isMain) main();
