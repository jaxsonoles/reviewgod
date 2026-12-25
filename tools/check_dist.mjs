// Checks a finished web export before it is shipped, and stops at the first problem.
//   node tools/check_dist.mjs [dist folder]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { FOREVER, headersFor, inspectHtmlInline, parseCsp, parseHeaders } from './headers.mjs';
import { extractHtmlAssets, extractRequiredAssets, toUrl } from './sw_manifest.mjs';

export { headersFor, parseHeaders } from './headers.mjs';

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
  for (const f of ['index.html', 'sw.js', 'sw-register.js', 'manifest.json', '+not-found.html', '404.html', '_headers', ...pages]) {
    need(files.has(f), `${f} is missing`);
    need(readFileSync(join(dist, f), 'utf8').trim() !== '', `${f} is empty`);
  }
  need(!files.has('_sitemap.html'), '_sitemap.html must not be in the export');
  for (const f of files) {
    need(!f.split('/').some((s) => /^\(.+\)$/.test(s)), `${f} must not be in the export`);
  }
}

const NO_CACHE_PATHS = [
  '/', '/index.html', '/practice', '/about', '/licenses', '/review/some-case',
  '/sw.js', '/sw-register.js', '/manifest.json', '/404.html', '/no-such-page',
];
const IMMUTABLE_PATHS = [
  '/_expo/static/js/web/entry-abc123.js',
  '/_expo/static/css/global-def456.css',
  '/assets/node_modules/@fonts/Mono.abc.ttf',
];

const CSP_HASH = /^'sha(?:256|384|512)-[A-Za-z0-9+/=]+'$/;
const CSP_NONCE = /^'nonce-[A-Za-z0-9+/=]+'$/;
const STRICT_REFERRER_POLICIES = new Set([
  'no-referrer',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
]);
const REQUIRED_DISABLED_PERMISSIONS = ['camera', 'geolocation', 'microphone', 'payment', 'usb'];

/**
 * Checks that a Content-Security-Policy header has every required directive and has not been weakened.
 * @param {string | undefined} csp
 * @param {string} path
 * @returns {Map<string, string[]>}
 */
function checkCsp(csp, path) {
  need(csp, `_headers must give ${path} Content-Security-Policy`);
  const directives = parseCsp(csp);

  /** @param {string} name @param {string[]} exact */
  const needExact = (name, exact) => {
    const tokens = directives.get(name);
    need(tokens, `_headers ${path} Content-Security-Policy is missing ${name}`);
    need(
      tokens.length === exact.length && exact.every((t, i) => tokens[i] === t),
      `_headers ${path} Content-Security-Policy must set ${name} ${exact.join(' ')} (got ${tokens.join(' ') || 'empty'})`,
    );
  };

  needExact('default-src', ["'self'"]);
  needExact('font-src', ["'self'"]);
  needExact('connect-src', ["'self'"]);
  needExact('manifest-src', ["'self'"]);
  needExact('worker-src', ["'self'"]);
  needExact('frame-ancestors', ["'none'"]);
  needExact('base-uri', ["'self'"]);
  needExact('form-action', ["'none'"]);
  needExact('object-src', ["'none'"]);

  const scriptSrc = directives.get('script-src');
  need(scriptSrc && scriptSrc.length > 0, `_headers ${path} Content-Security-Policy is missing script-src`);
  need(scriptSrc.includes("'self'"), `_headers ${path} Content-Security-Policy script-src must include 'self'`);
  for (const token of scriptSrc) {
    need(
      token === "'self'" || CSP_HASH.test(token),
      `_headers ${path} Content-Security-Policy script-src must not allow ${token}`,
    );
  }
  for (const sub of ['script-src-elem', 'script-src-attr']) {
    const tokens = directives.get(sub);
    if (!tokens) continue;
    for (const token of tokens) {
      need(
        token === "'self'" || token === "'none'" || CSP_HASH.test(token),
        `_headers ${path} Content-Security-Policy ${sub} must not allow ${token}`,
      );
    }
  }

  const styleSrc = directives.get('style-src');
  need(styleSrc && styleSrc.length > 0, `_headers ${path} Content-Security-Policy is missing style-src`);
  need(styleSrc.includes("'self'"), `_headers ${path} Content-Security-Policy style-src must include 'self'`);
  for (const token of styleSrc) {
    need(
      token === "'self'" || token === "'unsafe-inline'" || CSP_HASH.test(token),
      `_headers ${path} Content-Security-Policy style-src must not allow ${token}`,
    );
  }

  const imgSrc = directives.get('img-src');
  need(imgSrc && imgSrc.length > 0, `_headers ${path} Content-Security-Policy is missing img-src`);
  need(imgSrc.includes("'self'"), `_headers ${path} Content-Security-Policy img-src must include 'self'`);
  for (const token of imgSrc) {
    need(
      token === "'self'" || token === 'data:',
      `_headers ${path} Content-Security-Policy img-src must not allow ${token}`,
    );
  }

  return directives;
}

/**
 * Checks that all required non-CSP security headers are present and not weakened on `path`.
 * @param {Record<string, string>} headers
 * @param {string} path
 */
function checkSecurityHeaders(headers, path) {
  const hsts = headers['strict-transport-security'];
  need(hsts, `_headers must give ${path} Strict-Transport-Security`);
  const maxAge = hsts.match(/(?:^|;)\s*max-age=(\d+)(?:\s*;|$)/i);
  need(
    maxAge && Number(maxAge[1]) >= 31536000 && /(?:^|;)\s*includeSubDomains(?:\s*;|$)/i.test(hsts),
    `_headers must give ${path} Strict-Transport-Security with max-age>=31536000 and includeSubDomains (got ${hsts})`,
  );

  const xcto = headers['x-content-type-options'];
  need(xcto?.toLowerCase() === 'nosniff', `_headers must give ${path} X-Content-Type-Options: nosniff (got ${xcto ?? 'none'})`);

  const xfo = headers['x-frame-options'];
  need(xfo?.toUpperCase() === 'DENY', `_headers must give ${path} X-Frame-Options: DENY (got ${xfo ?? 'none'})`);

  const referrer = headers['referrer-policy'];
  need(
    referrer && STRICT_REFERRER_POLICIES.has(referrer.toLowerCase()),
    `_headers must give ${path} a strict Referrer-Policy (got ${referrer ?? 'none'})`,
  );

  const permissions = headers['permissions-policy'];
  need(permissions, `_headers must give ${path} Permissions-Policy`);
  const features = new Set(
    permissions
      .split(',')
      .map((p) => p.trim().toLowerCase().replace(/\s+/g, ''))
      .filter(Boolean),
  );
  for (const feature of REQUIRED_DISABLED_PERMISSIONS) {
    need(
      features.has(`${feature}=()`),
      `_headers ${path} Permissions-Policy must disable ${feature}=() (got ${permissions})`,
    );
  }

  const coop = headers['cross-origin-opener-policy'];
  need(
    coop?.toLowerCase() === 'same-origin',
    `_headers must give ${path} Cross-Origin-Opener-Policy: same-origin (got ${coop ?? 'none'})`,
  );
}

/** @param {string} dist */
export function checkHeaders(dist) {
  const rules = parseHeaders(readFileSync(join(dist, '_headers'), 'utf8'));
  /** @type {Set<string>} */
  const policyScriptHashes = new Set();

  for (const path of NO_CACHE_PATHS) {
    const cc = headersFor(rules, path)['cache-control'];
    need(cc === 'no-cache', `_headers must give ${path} Cache-Control: no-cache (got ${cc ?? 'none'})`);
  }
  for (const path of IMMUTABLE_PATHS) {
    const cc = headersFor(rules, path)['cache-control'];
    need(cc === FOREVER, `_headers must give ${path} Cache-Control: ${FOREVER} (got ${cc ?? 'none'})`);
  }
  for (const path of [...NO_CACHE_PATHS, ...IMMUTABLE_PATHS]) {
    const headers = headersFor(rules, path);
    const directives = checkCsp(headers['content-security-policy'], path);
    for (const t of directives.get('script-src') ?? []) {
      if (CSP_HASH.test(t)) policyScriptHashes.add(t);
    }
    checkSecurityHeaders(headers, path);
  }

  // Every exported HTML page must run cleanly under its own effective CSP (both at its .html
  // address and at its clean URL), and every script hash in _headers must match an inline script
  // that is actually present in the export.
  /** @type {Set<string>} */
  const usedScriptHashes = new Set();
  for (const page of listFiles(dist).filter((f) => f.endsWith('.html'))) {
    const htmlUrl = toUrl(page);
    const urls = [htmlUrl];
    if (page === 'index.html') urls.push('/');
    else if (page !== '+not-found.html' && page !== '404.html') urls.push(htmlUrl.replace(/\.html$/, ''));

    const inline = inspectHtmlInline(readFileSync(join(dist, page), 'utf8'));
    need(
      inline.eventHandlers.length === 0,
      `${page} has inline event handler ${inline.eventHandlers[0]}, which Content-Security-Policy would block`,
    );
    need(
      inline.javascriptUrls.length === 0,
      `${page} has a javascript: URL in ${inline.javascriptUrls[0]}, which Content-Security-Policy would block`,
    );
    for (const script of inline.inlineScripts) usedScriptHashes.add(script.hash);

    for (const url of urls) {
      const headers = headersFor(rules, url);
      const directives = checkCsp(headers['content-security-policy'], url);
      const scriptSrc = directives.get('script-src') ?? [];
      const allowedScriptHashes = new Set(scriptSrc.filter((t) => CSP_HASH.test(t)));
      for (const h of allowedScriptHashes) policyScriptHashes.add(h);

      const styleSrc = directives.get('style-src') ?? [];
      const allowedStyleHashes = new Set(styleSrc.filter((t) => CSP_HASH.test(t)));
      // In CSP Level 2+, any hash or nonce in style-src causes browsers to ignore 'unsafe-inline'.
      const styleAllowsUnsafeInline =
        styleSrc.includes("'unsafe-inline'") && !styleSrc.some((t) => CSP_HASH.test(t) || CSP_NONCE.test(t));

      for (const script of inline.inlineScripts) {
        need(
          allowedScriptHashes.has(script.hash),
          `${page} has an inline script (${script.hash}) that Content-Security-Policy would block at ${url}`,
        );
      }
      if (!styleAllowsUnsafeInline) {
        for (const style of inline.inlineStyles) {
          need(
            allowedStyleHashes.has(style.hash),
            `${page} has an inline style (${style.hash}) that Content-Security-Policy would block at ${url}`,
          );
        }
        need(
          !inline.hasStyleAttr,
          `${page} has an inline style attribute that Content-Security-Policy would block at ${url}`,
        );
      }
    }
  }

  for (const hash of policyScriptHashes) {
    need(
      usedScriptHashes.has(hash),
      `_headers script-src lists ${hash}, which does not match any inline script in the export`,
    );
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
  const real = new Set(listFiles(dist).map(toUrl));
  for (const url of urls) need(real.has(url), `sw.js lists ${url}, which is not in the export`);
  need(urls.includes('/index.html'), 'sw.js does not list /index.html');
  for (const skip of ['/404.html', '/_headers', '/_sitemap.html', '/+not-found.html']) {
    need(!urls.includes(skip), `sw.js must not list ${skip}`);
  }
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
  checkHeaders(dist);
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
