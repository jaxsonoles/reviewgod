// Serves the built game from dist/ on your computer and your phone (same Wi-Fi).
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
const port = Number(process.env.PORT ?? 4173);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2',
};

if (!existsSync(join(dist, 'index.html'))) {
  console.error('No build found. Run: bun run build:web');
  process.exit(1);
}

function resolve(pathname) {
  const base = normalize(join(dist, pathname));
  if (base !== dist && !base.startsWith(dist + sep)) return null;
  const tries = [base, base + '.html', join(base, 'index.html')];
  return tries.find((p) => existsSync(p) && statSync(p).isFile()) ?? null;
}

createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const hit = resolve(pathname);
  const file = hit ?? join(dist, '+not-found.html');
  const hashed = pathname.startsWith('/_expo/') || pathname.startsWith('/assets/');
  res.writeHead(hit ? 200 : 404, {
    'Content-Type': types[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  createReadStream(file).pipe(res);
}).listen(port, () => {
  // Skip adapters a phone cannot reach: virtual machines, containers and VPNs.
  const virtual = /virtualbox|vmware|vethernet|docker|wsl|tailscale|wireguard|loopback|^(utun|veth|br-|virbr)/i;
  const lan = Object.entries(networkInterfaces())
    .filter(([name]) => !virtual.test(name))
    .flatMap(([, addresses]) => addresses)
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.') && !a.address.startsWith('192.168.56.'));
  console.log(`Got Through is running\n  Computer  http://localhost:${port}`);
  for (const a of lan) console.log(`  Phone     http://${a.address}:${port}  (same Wi-Fi)`);
});
