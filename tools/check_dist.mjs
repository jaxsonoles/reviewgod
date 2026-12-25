// Checks a finished web export before it is shipped, and stops at the first problem.
//   node tools/check_dist.mjs [dist folder]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { extractHtmlAssets, extractRequiredAssets, toUrl } from './sw_manifest.mjs';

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

/** @param {string} dist @param {string[]} pages */
export function checkFiles(dist, pages) {
  const files = new Set(listFiles(dist));
  for (const f of ['index.html', 'sw.js', 'manifest.json', '+not-found.html', ...pages]) {
    need(files.has(f), `${f} is missing`);
    need(readFileSync(join(dist, f), 'utf8').trim() !== '', `${f} is empty`);
  }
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
  const list = (/** @type {string} */ name) => {
    const m = source.match(new RegExp(`^const ${name} = new Set\\((\\[.*\\])\\);$`, 'm'));
    need(m, `sw.js has no ${name} list`);
    return /** @type {string[]} */ (JSON.parse(m[1]));
  };
  const urls = list('FILES');
  const real = new Set(listFiles(dist).map(toUrl));
  for (const url of urls) need(real.has(url), `sw.js lists ${url}, which is not in the export`);
  need(urls.includes('/index.html'), 'sw.js does not list /index.html');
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
  const urls = checkServiceWorker(dist);
  checkReferences(dist, urls);
  checkWebManifest(dist);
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
