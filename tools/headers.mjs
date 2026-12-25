// The headers the hosted game sends: prepare_dist.mjs writes them to dist/_headers for Cloudflare Pages,
// check_dist.mjs checks that file, and play.mjs sends what it says, so the browser tests run under it.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const FOREVER = 'public, max-age=31536000, immutable';

/** @param {unknown} ok @param {string} problem @returns {asserts ok} */
function need(ok, problem) {
  if (!ok) throw new Error(problem);
}

/**
 * The text of dist/_headers. Cloudflare Pages applies matching rules top to bottom and joins duplicate
 * header names with commas, so narrower cache rules must detach Cache-Control before replacing it.
 *
 * - style-src needs 'unsafe-inline': opening a dialog adds a <style> with the measured width of the
 *   scrollbar in it (react-remove-scroll-bar), so its hash cannot be known when the game is built.
 * - Strict-Transport-Security leaves out includeSubDomains: other sites on the same domain are not ours to
 *   promise for. Previews send it too, which is harmless: their pages.dev addresses only answer over HTTPS.
 * @param {string[]} [scriptHashes] from inlineScriptHashes()
 */
export function renderHeaders(scriptHashes = []) {
  const policy = [
    "default-src 'self'",
    ["script-src 'self'", ...scriptHashes].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
  return `# Every page, the service worker and the manifest revalidate on each load.
/*
  Cache-Control: no-cache
  Content-Security-Policy: ${policy}
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), geolocation=(), microphone=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin

# Hashed bundles and assets never change at a given address.
/_expo/*
  ! Cache-Control
  Cache-Control: ${FOREVER}

/assets/*
  ! Cache-Control
  Cache-Control: ${FOREVER}
`;
}

const ATTRIBUTES = `(?:"[^"]*"|'[^']*'|[^'">])*`;
const TAG = new RegExp(`<!--[\\s\\S]*?-->|<(script|style)\\b(${ATTRIBUTES})>([\\s\\S]*?)</\\1\\s*>|<[a-z][^\\s/>]*(${ATTRIBUTES})>`, 'gi');
const ATTRIBUTE = /([^\s=/"']+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"']+))?/g;

/**
 * The code written inside a page: its inline scripts, and the attributes that hold code (onclick="…",
 * href="javascript:…"), which no hash can allow. For pages React wrote, which always quote and escape.
 * @param {string} html
 */
export function inlineCode(html) {
  /** @type {{ scripts: string[]; attributes: string[] }} */
  const found = { scripts: [], attributes: [] };
  for (const [, element, ownAttributes, body, otherAttributes] of html.matchAll(TAG)) {
    const attributes = [...(ownAttributes ?? otherAttributes ?? '').matchAll(ATTRIBUTE)];
    for (const [text, name, value = ''] of attributes) {
      if (/^on/i.test(name) || /^["']?\s*javascript:/i.test(value)) found.attributes.push(text);
    }
    if (element?.toLowerCase() === 'script' && body && !attributes.some(([, name]) => name.toLowerCase() === 'src')) {
      found.scripts.push(body);
    }
  }
  return found;
}

/** The Content-Security-Policy source that allows exactly this inline script. @param {string} script */
export function hashOf(script) {
  // Browsers turn every line ending into \n before they compute the hash.
  return `'sha256-${createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64')}'`;
}

/** The hashes of every inline script in the pages of an export. @param {string} dist */
export function inlineScriptHashes(dist) {
  const pages = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.html'));
  return [...new Set(pages.flatMap((f) => inlineCode(readFileSync(join(dist, f), 'utf8')).scripts.map(hashOf)))].sort();
}

/**
 * @typedef {{ kind: 'set'; name: string; value: string } | { kind: 'detach'; name: string }} HeaderEntry
 * @typedef {{ pattern: string; entries: HeaderEntry[] }} HeaderRule
 */

// What HTTP allows in a header's name and value. Anything else makes Node throw when it sends the header.
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;

/**
 * Parses a Cloudflare Pages `_headers` file and checks its syntax and limits.
 * @param {string} text
 * @returns {HeaderRule[]}
 */
export function parseHeaders(text) {
  /** @type {HeaderRule[]} */
  const rules = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const num = i + 1;
    need(line.length <= 2000, `_headers line ${num} is over Cloudflare Pages' 2000-character limit`);
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      need(trimmed.startsWith('/'), `_headers line ${num} path must start with /: ${trimmed}`);
      need((trimmed.match(/\*/g) ?? []).length <= 1, `_headers line ${num} has more than one *: ${trimmed}`);
      // Cloudflare Pages keeps only the last block of a repeated path, so the earlier headers are lost.
      need(!rules.some((r) => r.pattern === trimmed), `_headers line ${num} repeats the path ${trimmed}`);
      rules.push({ pattern: trimmed, entries: [] });
    } else {
      need(rules.length > 0, `_headers line ${num} has a header before any path`);
      const current = rules[rules.length - 1];
      if (trimmed.startsWith('!')) {
        // Exactly one: Cloudflare Pages reads "!  Name" as a header called " Name", which is not a valid name.
        need(/^! \S/.test(trimmed), `_headers line ${num} must put one space after !: ${trimmed}`);
        const name = trimmed.slice(1).trim();
        need(!name.includes(':'), `_headers line ${num} detach must name a header only: ${trimmed}`);
        need(HEADER_NAME.test(name), `_headers line ${num} has a header name that HTTP does not allow: ${JSON.stringify(name)}`);
        current.entries.push({ kind: 'detach', name: name.toLowerCase() });
      } else {
        const colon = trimmed.indexOf(':');
        need(colon > 0, `_headers line ${num} is not a Header: value line: ${trimmed}`);
        const name = trimmed.slice(0, colon).trim().toLowerCase();
        const value = trimmed.slice(colon + 1).trim();
        need(name !== '' && value !== '', `_headers line ${num} has an empty header name or value`);
        need(HEADER_NAME.test(name), `_headers line ${num} has a header name that HTTP does not allow: ${JSON.stringify(name)}`);
        need(HEADER_VALUE.test(value), `_headers line ${num} has a character in its value that HTTP does not allow`);
        current.entries.push({ kind: 'set', name, value });
      }
    }
  }
  need(rules.length > 0, '_headers has no rules');
  need(rules.length <= 100, `_headers has ${rules.length} rules, over Cloudflare Pages' limit of 100`);
  for (const rule of rules) need(rule.entries.length > 0, `_headers rule ${rule.pattern} has no headers`);
  return rules;
}

/** @param {string} pattern */
function patternToRegex(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const withParams = escaped.replace(/:[A-Za-z0-9_]+/g, '[^/]+');
  return new RegExp(`^${withParams.replace(/\*/g, '.*')}$`);
}

/**
 * Computes the headers Cloudflare Pages sends for `pathname` by applying matching rules top to bottom.
 * @param {HeaderRule[]} rules
 * @param {string} pathname
 * @returns {Record<string, string>}
 */
export function headersFor(rules, pathname) {
  /** @type {Map<string, string[]>} */
  const values = new Map();
  for (const rule of rules) {
    if (!patternToRegex(rule.pattern).test(pathname)) continue;
    // Wherever they stand in a block, its detach lines come first: they only take away what earlier blocks set.
    for (const entry of rule.entries) if (entry.kind === 'detach') values.delete(entry.name);
    for (const entry of rule.entries) {
      if (entry.kind === 'set') values.set(entry.name, [...(values.get(entry.name) ?? []), entry.value]);
    }
  }
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, list] of values) out[name] = list.join(', ');
  return out;
}
