// Serves the built game from dist/ on your computer and your phone (same Wi-Fi).
//   node tools/play.mjs [dist folder]
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { FOREVER, headersFor, parseHeaders } from './headers.mjs';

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
 * @param {string} distDir
 * @param {{ open?: (file: string) => import('node:fs').ReadStream }} [options] `open` is replaced in tests
 * @returns {import('node:http').RequestListener}
 */
export function createHandler(distDir, { open = createReadStream } = {}) {
  const dist = resolve(distDir);
  const headersPath = join(dist, '_headers');
  /** @type {{ raw: string; rules: import('./headers.mjs').HeaderRule[] } | null} */
  let cachedHeaders = null;

  function loadRules() {
    try {
      const raw = readFileSync(headersPath, 'utf8');
      if (cachedHeaders && cachedHeaders.raw === raw) {
        return cachedHeaders.rules;
      }
      const rules = parseHeaders(raw);
      cachedHeaders = { raw, rules };
      return rules;
    } catch {
      cachedHeaders = null;
      return null;
    }
  }

  /** @param {string} pathname @param {boolean} isHit */
  function responseHeaders(pathname, isHit) {
    const rules = loadRules();
    if (rules) {
      // Missing pages serve 404.html; evaluate headers for /404.html so missing hashed assets are never cached forever.
      return headersFor(rules, isHit ? pathname : '/404.html');
    }
    const hashed = pathname.startsWith('/_expo/') || pathname.startsWith('/assets/');
    return { 'cache-control': isHit && hashed ? FOREVER : 'no-cache' };
  }

  return (req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const hit = resolveFile(dist, pathname);
    const file = hit ?? join(dist, '404.html');
    const stream = open(file);
    // Answer only once the file is open: it can vanish at any moment while dist/ is being rebuilt.
    stream.once('open', () => {
      res.writeHead(hit ? 200 : 404, {
        ...responseHeaders(pathname, Boolean(hit)),
        'content-type': types[extname(file)] ?? 'application/octet-stream',
      });
      pipeline(stream, res, () => {});
    });
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(hit ? 503 : 404, {
          ...responseHeaders('/404.html', false),
          'cache-control': 'no-cache',
        }).end();
      }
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
