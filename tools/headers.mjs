// Shared Cloudflare Pages _headers rules, CSP generation, inline HTML inspection,
// and header evaluation. Used by prepare_dist.mjs (writes dist/_headers),
// check_dist.mjs (validates dist/_headers), and play.mjs (serves dist/_headers locally).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const FOREVER = 'public, max-age=31536000, immutable';

export const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** @param {unknown} ok @param {string} problem @returns {asserts ok} */
function need(ok, problem) {
  if (!ok) throw new Error(problem);
}

/**
 * Computes a CSP SHA-256 source expression (including quotes) for inline script or style text.
 * Normalizes CRLF/CR to LF to match HTML parser newline preprocessing.
 * @param {string} text
 * @returns {string}
 */
export function hashInlineContent(text) {
  const normalized = text.replace(/\r\n?/g, '\n');
  return `'sha256-${createHash('sha256').update(normalized, 'utf8').digest('base64')}'`;
}

/**
 * Builds the strict Content-Security-Policy header value.
 * Script hashes are computed from the built HTML pages so script-src never needs 'unsafe-inline'.
 * @param {Iterable<string>} [scriptHashes]
 * @returns {string}
 */
export function buildContentSecurityPolicy(scriptHashes = []) {
  const hashes = [...new Set(scriptHashes)].sort();
  const scriptSrc = ["'self'", ...hashes].join(' ');
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

/**
 * Renders the Cloudflare Pages `_headers` file for a built export.
 * Cloudflare Pages applies matching rules top to bottom and joins duplicate header names
 * with commas, so narrower cache rules must detach Cache-Control before replacing it.
 * @param {Iterable<string>} [scriptHashes]
 * @returns {string}
 */
export function renderHeaders(scriptHashes = []) {
  const csp = buildContentSecurityPolicy(scriptHashes);
  const securityLines = Object.entries(SECURITY_HEADERS)
    .map(([name, value]) => `  ${name}: ${value}`)
    .join('\n');

  return `# Every page, the service worker and the manifest revalidate on each load,
# and every response carries the security headers.
/*
  Cache-Control: no-cache
  Content-Security-Policy: ${csp}
${securityLines}

# Hashed bundles and assets never change at a given address.
/_expo/*
  ! Cache-Control
  Cache-Control: ${FOREVER}

/assets/*
  ! Cache-Control
  Cache-Control: ${FOREVER}
`;
}

const JS_MIME = /^(?:application|text)\/(?:x-)?(?:java|ecma)script(?:$|[;\s])|^text\/(?:javascript1\.[0-5]|jscript|livescript)(?:$|[;\s])/i;

/** @param {string | null} type */
function isExecutableScriptType(type) {
  if (type === null) return true;
  const trimmed = type.trim().toLowerCase();
  return (
    trimmed === '' ||
    trimmed === 'module' ||
    trimmed === 'importmap' ||
    trimmed === 'speculationrules' ||
    JS_MIME.test(trimmed)
  );
}

const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href']);

/**
 * Parses HTML in a single O(N) pass and extracts inline scripts, inline styles,
 * inline style attributes, inline event handlers, and javascript: URLs.
 * @param {string} html
 * @returns {{
 *   inlineScripts: { body: string; hash: string }[];
 *   inlineStyles: { body: string; hash: string }[];
 *   hasStyleAttr: boolean;
 *   eventHandlers: string[];
 *   javascriptUrls: string[];
 * }}
 */
export function inspectHtmlInline(html) {
  /** @type {{ body: string; hash: string }[]} */
  const inlineScripts = [];
  /** @type {{ body: string; hash: string }[]} */
  const inlineStyles = [];
  let hasStyleAttr = false;
  /** @type {string[]} */
  const eventHandlers = [];
  /** @type {string[]} */
  const javascriptUrls = [];

  const len = html.length;
  let i = 0;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    i = lt;

    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    const next = html[i + 1];
    if (next === '!' || next === '?' || next === '/') {
      const end = html.indexOf('>', i + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Parse opening tag name.
    let p = i + 1;
    if (p >= len || !/[a-zA-Z]/.test(html[p])) {
      i += 1;
      continue;
    }
    while (p < len && /[a-zA-Z0-9:-]/.test(html[p])) p++;
    const tag = html.slice(i + 1, p).toLowerCase();

    // Parse attributes up to the closing '>'.
    /** @type {Map<string, string>} */
    const attrs = new Map();
    while (p < len) {
      while (p < len && /[\s/]/.test(html[p])) p++;
      if (p >= len || html[p] === '>') break;
      const nameStart = p;
      while (p < len && !/[\s=/>]/.test(html[p])) p++;
      const name = html.slice(nameStart, p).toLowerCase();
      while (p < len && /\s/.test(html[p])) p++;
      let value = '';
      if (html[p] === '=') {
        p++;
        while (p < len && /\s/.test(html[p])) p++;
        if (html[p] === '"' || html[p] === "'") {
          const quote = html[p++];
          const valStart = p;
          const valEnd = html.indexOf(quote, p);
          if (valEnd === -1) {
            value = html.slice(valStart);
            p = len;
          } else {
            value = html.slice(valStart, valEnd);
            p = valEnd + 1;
          }
        } else {
          const valStart = p;
          while (p < len && !/[\s>]/.test(html[p])) p++;
          value = html.slice(valStart, p);
        }
      }
      if (name && !attrs.has(name)) attrs.set(name, value);
    }

    if (p >= len) break;
    const tagEnd = p + 1;

    for (const [name, value] of attrs) {
      if (/^on[a-z]+$/.test(name)) eventHandlers.push(`${tag}[${name}]`);
      if (name === 'style') hasStyleAttr = true;
      if (URL_ATTRS.has(name)) {
        const cleaned = value.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
        if (cleaned.startsWith('javascript:')) javascriptUrls.push(`${tag}[${name}]`);
      }
    }

    if (tag === 'script' || tag === 'style') {
      const closeRe = new RegExp(`<\\/${tag}\\b[^>]*>`, 'gi');
      closeRe.lastIndex = tagEnd;
      const closeMatch = closeRe.exec(html);
      const bodyEnd = closeMatch ? closeMatch.index : len;
      const body = html.slice(tagEnd, bodyEnd);
      i = closeMatch ? closeMatch.index + closeMatch[0].length : len;

      if (tag === 'script') {
        if (!attrs.has('src') && isExecutableScriptType(attrs.has('type') ? attrs.get('type') ?? '' : null) && body.length > 0) {
          inlineScripts.push({ body, hash: hashInlineContent(body) });
        }
      } else if (body.length > 0) {
        inlineStyles.push({ body, hash: hashInlineContent(body) });
      }
    } else {
      i = tagEnd;
    }
  }

  return { inlineScripts, inlineStyles, hasStyleAttr, eventHandlers, javascriptUrls };
}

/**
 * Collects the sorted, deduplicated SHA-256 CSP hashes of all inline scripts in HTML pages under `distDir`.
 * @param {string} distDir
 * @returns {string[]}
 */
export function collectInlineScriptHashes(distDir) {
  /** @type {Set<string>} */
  const hashes = new Set();
  for (const entry of readdirSync(distDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    const html = readFileSync(join(entry.parentPath, entry.name), 'utf8');
    for (const script of inspectHtmlInline(html).inlineScripts) {
      hashes.add(script.hash);
    }
  }
  return [...hashes].sort();
}

/**
 * @typedef {{ kind: 'set'; name: string; value: string } | { kind: 'detach'; name: string }} HeaderEntry
 * @typedef {{ pattern: string; entries: HeaderEntry[] }} HeaderRule
 */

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
        current.entries.push({ kind: 'detach', name: name.toLowerCase() });
      } else {
        const colon = trimmed.indexOf(':');
        need(colon > 0, `_headers line ${num} is not a Header: value line: ${trimmed}`);
        const name = trimmed.slice(0, colon).trim().toLowerCase();
        const value = trimmed.slice(colon + 1).trim();
        need(name !== '' && value !== '', `_headers line ${num} has an empty header name or value`);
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
    for (const entry of rule.entries) {
      if (entry.kind === 'detach') {
        values.delete(entry.name);
      } else {
        const list = values.get(entry.name) ?? [];
        list.push(entry.value);
        values.set(entry.name, list);
      }
    }
  }
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, list] of values) out[name] = list.join(', ');
  return out;
}

/**
 * Parses a single Content-Security-Policy header into a map of directive -> source tokens.
 * @param {string} header
 * @returns {Map<string, string[]>}
 */
export function parseCsp(header) {
  need(!header.includes(','), `Content-Security-Policy contains a comma (duplicate header?): ${header}`);
  /** @type {Map<string, string[]>} */
  const directives = new Map();
  for (const raw of header.split(';')) {
    const part = raw.trim();
    if (part === '') continue;
    const tokens = part.split(/\s+/);
    const name = tokens[0].toLowerCase();
    need(!directives.has(name), `Content-Security-Policy repeats directive ${name}`);
    directives.set(name, tokens.slice(1));
  }
  need(directives.size > 0, 'Content-Security-Policy has no directives');
  return directives;
}
