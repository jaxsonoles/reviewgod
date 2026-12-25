/// <reference types="bun" />
import { afterEach, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { hashInlineContent } from './headers.mjs';
import { HEADERS, prepareDist, renderHeaders } from './prepare_dist.mjs';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'got-through-prepare-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

describe('preparing a static export for hosting', () => {
  it('copies +not-found.html to 404.html, writes _headers and deletes _sitemap.html and route-group folders', () => {
    const dir = folder({
      'index.html': '<html>index</html>',
      '+not-found.html': '<html>Nothing at this address</html>',
      '_sitemap.html': '<html>Expo sitemap</html>',
      '(tabs)/index.html': '<html>dup index</html>',
      '(tabs)/practice.html': '<html>dup practice</html>',
      'nested/(group)/extra.html': '<html>nested dup</html>',
      'practice.html': '<html>practice</html>',
    });

    const result = prepareDist(dir);
    expect(result.removed.sort()).toEqual(['(tabs)/', '_sitemap.html', 'nested/(group)/']);
    expect(result.scriptHashes).toEqual([]);
    expect(readFileSync(join(dir, '404.html'), 'utf8')).toBe('<html>Nothing at this address</html>');
    expect(readFileSync(join(dir, '+not-found.html'), 'utf8')).toBe('<html>Nothing at this address</html>');
    expect(readFileSync(join(dir, '_headers'), 'utf8')).toBe(HEADERS);
    expect(existsSync(join(dir, '_sitemap.html'))).toBe(false);
    expect(existsSync(join(dir, '(tabs)'))).toBe(false);
    expect(existsSync(join(dir, 'nested/(group)'))).toBe(false);
    expect(existsSync(join(dir, 'practice.html'))).toBe(true);
  });

  it('computes SHA-256 script hashes from the remaining built HTML pages and ignores removed pages and external scripts', () => {
    const hydrate = 'globalThis.__EXPO_ROUTER_HYDRATE__=true;';
    const expectedHash = hashInlineContent(hydrate);
    const dir = folder({
      'index.html': `<html><head><script src="/sw-register.js" defer></script></head><body><script type="module">${hydrate}</script></body></html>`,
      'practice.html': `<html><body><script type="module">${hydrate}</script></body></html>`,
      '+not-found.html': `<html><body><script type="module">${hydrate}</script></body></html>`,
      '_sitemap.html': '<html><body><script>window.__ONLY_SITEMAP__=1;</script></body></html>',
      '(tabs)/index.html': '<html><body><script>window.__ONLY_TABS__=1;</script></body></html>',
    });

    const result = prepareDist(dir);
    expect(result.scriptHashes).toEqual([expectedHash]);
    const written = readFileSync(join(dir, '_headers'), 'utf8');
    expect(written).toBe(renderHeaders([expectedHash]));
    expect(written).toContain(`script-src 'self' ${expectedHash}`);
    expect(written).not.toContain(hashInlineContent('window.__ONLY_SITEMAP__=1;'));
    expect(written).not.toContain(hashInlineContent('window.__ONLY_TABS__=1;'));
  });

  it('normalizes CRLF and LF to the same inline script hash', () => {
    expect(hashInlineContent('a();\r\nb();')).toBe(hashInlineContent('a();\nb();'));
  });

  it('can be run again on an already-prepared export', () => {
    const dir = folder({ '+not-found.html': '<html>404</html>' });
    prepareDist(dir);
    expect(prepareDist(dir)).toEqual({ removed: [], scriptHashes: [] });
    expect(readFileSync(join(dir, '404.html'), 'utf8')).toBe('<html>404</html>');
    expect(readFileSync(join(dir, '_headers'), 'utf8')).toBe(HEADERS);
  });

  it('fails clearly when +not-found.html is missing', () => {
    const dir = folder({ 'index.html': '<html>index</html>' });
    expect(() => prepareDist(dir)).toThrow(/\+not-found\.html is missing/);
  });

  it('works when run as a script from the command line', () => {
    const dir = folder({ '+not-found.html': '<html>404</html>', '_sitemap.html': '<html>sitemap</html>' });
    const run = spawnSync(process.execPath, [join(import.meta.dirname, 'prepare_dist.mjs'), dir], { encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('wrote 404.html and _headers');
    expect(existsSync(join(dir, '404.html'))).toBe(true);
    expect(existsSync(join(dir, '_headers'))).toBe(true);
    expect(existsSync(join(dir, '_sitemap.html'))).toBe(false);
  });
});
