// Serves the built game from dist/ on your computer and your phone (same Wi-Fi).
//   node tools/play.mjs [dist folder]
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, posix, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { headersFor, parseHeaders } from './headers.mjs';
import { skippedByUpload, toAddress } from './sw_manifest.mjs';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2',
};

/** False for anything that cannot be read, including a file deleted a moment ago. */
function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * The file in the export that answers a decoded URL path, or null. Never a path outside the export.
 * @param {string} dist absolute path of the export
 * @param {string} pathname
 * @returns {string | null}
 */
export function resolveFile(dist, pathname) {
  // No file of an export has a colon in its name. On Windows one would name a drive or another stream of a file,
  // such as `_headers::$DATA`.
  if (pathname.includes(':')) return null;
  const base = normalize(join(dist, pathname));
  if (base !== dist && !base.startsWith(dist + sep)) return null;
  // Cloudflare Pages never serves its own _headers file.
  // normalize() keeps one trailing separator, and Windows opens `_headers\` as the file.
  if (base.slice(dist.length + 1).replace(/[\\/]+$/, '').toLowerCase() === '_headers') return null;
  // The root itself has no '.html' twin: `dist` + '.html' is a file beside the export.
  const candidates = base === dist ? [join(base, 'index.html')] : [base, base + '.html', join(base, 'index.html')];
  return candidates.find(isFile) ?? null;
}

/**
 * The path whose headers a decoded URL path gets: the one it leads to, so that `/_expo/..%2findex.html`, which is
 * the first page, is not kept for a year as a file of /_expo/ would be.
 * @param {string} pathname
 */
export function headerPath(pathname) {
  return posix.normalize(pathname.replace(/\\/g, '/'));
}

/**
 * Where Cloudflare Pages sends a decoded URL path that is not the clean address of its page, or null when it
 * answers at once: /about.html and /about/ go to /about, and /index.html goes to /.
 * @param {string} dist absolute path of the export
 * @param {string} pathname
 * @returns {string | null}
 */
export function redirectFor(dist, pathname) {
  // resolveFile() does not find about.html for /about/, but the host does.
  const file = resolveFile(dist, pathname) ?? (pathname.endsWith('/') ? resolveFile(dist, pathname.slice(0, -1)) : null);
  if (!file?.endsWith('.html')) return null;
  const address = toAddress(relative(dist, file).split(sep).join('/'));
  return decodeURIComponent(address) === pathname ? null : address;
}

/**
 * @param {string} distDir
 * @param {{ open?: (file: string) => import('node:fs').ReadStream; cleanUrls?: boolean; uploadedOnly?: boolean }} [options] Used in tests:
 *   `open` replaces how a file is read, `cleanUrls` answers /about.html with a redirect to /about as the host does,
 *   `uploadedOnly` answers 404 for a file that the upload to the host skips.
 * @returns {import('node:http').RequestListener}
 */
export function createHandler(distDir, { open = createReadStream, cleanUrls = false, uploadedOnly = false } = {}) {
  const dist = resolve(distDir);
  return (req, res) => {
    let pathname;
    let search;
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      pathname = decodeURIComponent(url.pathname);
      search = url.search;
    } catch {
      res.writeHead(400).end();
      return;
    }
    const found = resolveFile(dist, pathname);
    const missing = uploadedOnly && found !== null && skippedByUpload(relative(dist, found).split(sep).join('/')) !== null;
    const hit = missing ? null : found;
    const file = hit ?? join(dist, '404.html');
    let headers;
    try {
      // Read again for every request, as dist/ may have been rebuilt. A missing file gets the headers of
      // 404.html, so that an old address under /_expo/ is not kept for a year.
      headers = headersFor(parseHeaders(readFileSync(join(dist, '_headers'), 'utf8')), hit ? headerPath(pathname) : '/404.html');
    } catch {
      // Without its policy the game would seem to work here and then break where it is hosted.
      res.writeHead(hit ? 503 : 404, { 'Cache-Control': 'no-cache' }).end('dist/_headers is missing or wrong. Run: bun run build:web');
      return;
    }
    const address = cleanUrls && !missing ? redirectFor(dist, pathname) : null;
    if (address !== null) {
      res.writeHead(308, { ...headers, location: address + search }).end();
      return;
    }
    const stream = open(file);
    // Answer only once the file is open: it can vanish at any moment while dist/ is being rebuilt.
    stream.once('open', () => {
      res.writeHead(hit ? 200 : 404, {
        ...headers,
        'content-type': types[extname(file)] ?? 'application/octet-stream',
      });
      pipeline(stream, res, () => {});
    });
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(hit ? 503 : 404, { ...headers, 'cache-control': 'no-cache' }).end();
    });
  };
}

function main() {
  const dist = process.argv[2] ? resolve(process.argv[2]) : join(import.meta.dirname, '..', 'dist');
  const port = Number(process.env.PORT ?? 4173);
  if (!existsSync(join(dist, 'index.html'))) {
    console.error('No build found. Run: bun run build:web');
    process.exit(1);
  }
  createServer(createHandler(dist)).listen(port, () => {
    // Skip adapters a phone cannot reach: virtual machines, containers and VPNs.
    const virtual = /virtualbox|vmware|vethernet|docker|wsl|tailscale|wireguard|loopback|^(utun|veth|br-|virbr)/i;
    const lan = Object.entries(networkInterfaces())
      .filter(([name]) => !virtual.test(name))
      .flatMap(([, addresses]) => addresses)
      .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.') && !a.address.startsWith('192.168.56.'));
    console.log(`Got Through is running\n  Computer  http://localhost:${port}`);
    for (const a of lan) console.log(`  Phone     http://${a.address}:${port}  (same Wi-Fi)`);
  });
}

const isMain =
  Boolean(process.argv[1]) &&
  (process.platform === 'win32'
    ? resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isMain) main();
