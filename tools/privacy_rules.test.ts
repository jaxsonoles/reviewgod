import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import app from '../app.json';
import pkg from '../package.json';

// Guards the rules in docs/PRIVACY_RULES.md. If this stops a change, read that page first.

const ROOT = join(import.meta.dir, '..');

/** Ways to send or fetch something without the player pressing a link, and cookies. */
const FORBIDDEN_NAMES = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'WebTransport', 'RTCPeerConnection', 'cookie', 'cookieStore']);
/** Elements that show another page inside this one. */
const FORBIDDEN_ELEMENTS = new Set(['iframe', 'embed', 'object', 'WebView']);
/** Code kept as text, such as the script in app/+html.tsx. */
const SCRIPT_TEXT = /\b(?:fetch|sendBeacon|XMLHttpRequest|WebSocket|EventSource|importScripts)\s*\(|document\.cookie/;

/**
 * The only outside addresses the source may hold. Each one is a page that opens when the player presses a link,
 * through WebLink or Linking.openURL. Never add one that is loaded without a press.
 */
const LINKS = new Set(['https://github.com/jaxsonoles/reviewgod']);
/** An address with a scheme anywhere in a text, or one that starts with the host, as in `src="//example.com/a.js"`. */
const ADDRESS = /(?:https?|wss?):\/\/[^\s"'`<>()]*|(?<![^\s"'`(=,])\/\/[\w-]+(?:\.[\w-]+)+[^\s"'`<>()]*/gi;

/** The start of an address whose host follows in a template, as in `//${host}/a.js`. */
const OPEN_ADDRESS = /(?<![^\s"'`(=,])\/\/$/;
/** Declarations that hold an address as a name. Browsers never load it: XML namespaces and the DOCTYPE. */
const NAMES = /\bxmlns(?::[\w.-]+)?\s*=\s*(?:"[^"]*"|'[^']*')|<!DOCTYPE[^>[]*>|@namespace\b[^;{}]*;/gi;
/** The same in JSON, for editors. */
const JSON_SCHEMA = /"\$schema"\s*:\s*"[^"]*"/g;

/** The addresses in a text that are not on the list, whatever is done with them. */
const unlisted = (text: string) => (text.replace(NAMES, '').match(ADDRESS) ?? []).filter((a) => !LINKS.has(a));

const FORBIDDEN_PACKAGES = new RegExp(
  [
    'analytics|sentry|bugsnag|rollbar|crashlytics|datadog|newrelic|honeybadger|raygun|instabug|logrocket|fullstory|hotjar|smartlook',
    'amplitude|mixpanel|posthog|matomo|piwik|plausible|umami|firebase|statsig|launchdarkly|onesignal|appsflyer|kochava|singular',
    'admob|google-mobile-ads|adsense|applovin|fbsdk|facebook|tracking-transparency|fingerprint|device-info|webview|axios|superagent|socket\\.io',
    'expo-(?:device|application|insights|contacts|location|camera|sensors)$',
    // Short or common words count only as a whole part of the name.
    '(?:^|[@/-])(?:segment|heap|branch|adjust|clarity|fathom|braze|gtag|gtm|ky|got|ws)(?:$|[/-])',
  ].join('|'),
  'i'
);

/**
 * What in a source file breaks the rules. Comments do not count, and neither does the text between tags, which is only
 * shown. Inside `<style>` and `<script>` it is code, so there it does.
 */
function violations(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.TSX);
  const found: string[] = [];
  const add = (node: ts.Node, what: string) =>
    found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} ${what}`);

  const checkText = (node: ts.Node, text: string) => {
    for (const address of unlisted(text)) add(node, `the address ${address}`);
    if (SCRIPT_TEXT.test(text)) add(node, 'a request or a cookie in a script kept as text');
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && /^xmlns(?::|$)/.test(node.name.getText(tree))) return;
    if (ts.isIdentifier(node) && FORBIDDEN_NAMES.has(node.text)) add(node, node.text);
    if (ts.isJsxOpeningLikeElement(node) && FORBIDDEN_ELEMENTS.has(node.tagName.getText(tree))) add(node, `<${node.tagName.getText(tree)}>`);
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      checkText(node, node.text);
      if ((ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) && OPEN_ADDRESS.test(node.text)) add(node, 'an address whose host is filled in');
      // window['fetch']
      if (ts.isElementAccessExpression(node.parent) && FORBIDDEN_NAMES.has(node.text)) add(node, node.text);
    }
    if (ts.isJsxText(node) && ts.isJsxElement(node.parent) && /^(?:style|script)$/i.test(node.parent.openingElement.tagName.getText(tree)))
      checkText(node, node.text);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

/** The same for a file that is not code: every address counts, comments included. */
function fileViolations(file: string, text: string): string[] {
  const loaded = file.endsWith('.json') ? text.replace(JSON_SCHEMA, '') : text;
  return [...unlisted(loaded).map((a) => `${file} the address ${a}`), ...(SCRIPT_TEXT.test(text) ? [`${file} a request or a cookie in a script`] : [])];
}

const scan = (pattern: string) => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT })].map((f) => f.replaceAll('\\', '/'));

/** The files the game is made of. The service worker in tools/ is left out: it only fetches the site's own files. */
const sources = () =>
  scan('{app,components,lib,public}/**/*.{ts,tsx,js,jsx,mjs}').filter((f) => !/\.test\.tsx?$|\/test-mocks\.ts$|\/fixtures\//.test(f));
const otherFiles = () => [...scan('*.css'), ...scan('{app,components,lib,public}/**/*.{html,css,svg,json,webmanifest}')];

describe('privacy rules', () => {
  it('makes no request of its own, uses no cookie and holds no outside address but the listed links', () => {
    const files = sources();
    for (const known of ['app/+html.tsx', 'app/(tabs)/index.tsx', 'components/common/web-link.tsx', 'lib/report.ts', 'lib/game/store.ts'])
      expect(files).toContain(known);
    expect(files.flatMap((f) => violations(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  it('holds none in its styles, pages, drawings and manifest either', () => {
    const files = otherFiles();
    expect(files).toEqual(expect.arrayContaining(['global.css', 'public/manifest.json']));
    expect(files.flatMap((f) => fileViolations(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  it('has no package that measures, advertises, reports crashes or sends requests', () => {
    expect(Object.keys({ ...pkg.dependencies }).filter((name) => FORBIDDEN_PACKAGES.test(name))).toEqual([]);
  });

  it('asks no update server, which would give each device an id', () => {
    expect(app.expo).not.toHaveProperty('updates');
  });

  const FORBIDDEN = {
    'a request': `fetch('/score', { method: 'POST' })`,
    'a request through window': `window['fetch']('/score')`,
    'an old kind of request': `new XMLHttpRequest()`,
    'a beacon': `navigator.sendBeacon('/hit')`,
    'a socket': `new WebSocket(address)`,
    'a cookie': `document.cookie = 'id=1'`,
    'a tracking pixel': `const a = <Image source={{ uri: 'https://example.com/p.gif' }} />`,
    'an image named by its address': `const a = <Image source="https://example.com/p.gif" />`,
    'an address kept in a constant': `const U = 'https://example.com/p.gif'; const a = <Image source={{ uri: U }} />`,
    'an image fetched ahead': `Image.prefetch('https://example.com/p.gif')`,
    'an image made in code': `new Image().src = '//example.com/p.gif'`,
    'an image in a list with no spaces': `const a = <img srcSet="/a.png 1x,//example.com/b.png 2x" />`,
    'a host filled in, in a list with no spaces': 'const a = <img srcSet={`/a.png 1x,//${host}/b.png 2x`} />',
    'an address with something added': 'const a = <img src={`https://example.com/p.gif?id=${id}`} />',
    'an address on a host worked out later': 'const a = <img src={`https://${host}/p.gif`} />',
    'an address without a scheme, on a host worked out later': 'const a = <img src={`//${host}/p.gif`} />',
    'a font from another site': `useFonts({ A: 'https://example.com/a.ttf' })`,
    'a style from another site, kept as text': 'const CSS = `body { margin: 0 } @import url(//example.com/a.css);`',
    'a style from another site, between tags': '<style>@import url(//example.com/a.css);</style>',
    'a style from another site, in a template between tags': 'const a = <style>{`a { background: url(//example.com/p.gif) }`}</style>',
    'a request between script tags': `const a = <script>navigator.sendBeacon('/hit')</script>`,
    'a script from another site': `const a = <script src="https://example.com/a.js" />`,
    'a script from another site, kept as text': `const a = '<script src="//example.com/a.js"></script>'`,
    'a style sheet from another site': `const a = <link rel="stylesheet" href="//fonts.example.com/a.css" />`,
    'an embed': `const a = <iframe title="video" />`,
    'a module from another site': `import('https://example.com/a.js')`,
    'a request in a script kept as text': `const a = "addEventListener('load', () => fetch('/hit'))"`,
    'an address that only starts like a listed link': `const a = 'https://github.com/jaxsonoles/reviewgod.example.com/p.gif'`,
  };
  for (const [what, code] of Object.entries(FORBIDDEN)) {
    it(`finds ${what}`, () => expect(violations('a.tsx', code)).not.toEqual([]));
  }

  const FORBIDDEN_FILES = {
    'a.html': '<script src="https://example.com/a.js"></script>',
    'b.html': '<link rel=stylesheet href=//example.com/a.css>',
    'c.html': `<script>fetch('/hit')</script>`,
    'a.css': '@import "https://example.com/a.css";',
    'b.css': 'a { background: url(//example.com/p.gif) }',
    'a.svg': '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/p.gif"/></svg>',
    'b.svg': '<svg><style>@import url(//example.com/a.css);</style></svg>',
    'c.svg': '<!DOCTYPE svg [<!ENTITY a SYSTEM "https://example.com/a.xml">]><svg/>',
    'd.html': '<!DOCTYPE html><img src="https://example.com/p.gif">',
    'c.css': '@namespace svg url(http://www.w3.org/2000/svg); a { background: url("//example.com/p.gif") }',
    'a.json': '{ "$schema": "https://example.com/schema.json", "icon": "https://example.com/i.png" }',
  };
  for (const [file, text] of Object.entries(FORBIDDEN_FILES)) {
    it(`finds it in a file: ${text}`, () => expect(fileViolations(file, text)).toHaveLength(1));
  }

  const FINE = {
    'the listed link': `const REPO_URL = 'https://github.com/jaxsonoles/reviewgod'; const a = <WebLink url={REPO_URL} />`,
    'a page of the listed link': 'Linking.openURL(`${REPO_URL}/issues/new?title=${title}`)',
    'a link from the data of a case': `const a = <WebLink url={c.original.url} />`,
    'a file of the site itself': `const a = <script src="/sw-register.js" />`,
    'words in a text or a comment': `const a = <Text>We fetch no cookie</Text>; // fetch('https://example.com')`,
    'a drawing that names its format': `const a = <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" />`,
    'an address that is only shown': `const a = <Text>See https://example.com</Text>`,
    'a comment in a script kept as text': `const a = 'let x = 1; // the first visit'`,
  };
  for (const [what, code] of Object.entries(FINE)) {
    it(`allows ${what}`, () => expect(violations('a.tsx', code)).toEqual([]));
  }

  const FINE_FILES = {
    'a.svg':
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:inkscape=\'http://www.inkscape.org/namespaces/inkscape\'><path d="M0 0"/></svg>',
    'a.html': '<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><script src="/a.js"></script></html>',
    'a.css': '@namespace svg url(http://www.w3.org/2000/svg); a { background: url(/p.gif) }',
    'a.json': '{ "$schema": "https://json.schemastore.org/web-manifest-combined.json", "icon": "/i.png" }',
  };
  for (const [file, text] of Object.entries(FINE_FILES)) {
    it(`allows the names of formats in ${file}`, () => expect(fileViolations(file, text)).toEqual([]));
  }

  it('knows the packages it is there to stop, and not the ones in use', () => {
    for (const name of ['@sentry/react-native', 'posthog-react-native', '@react-native-firebase/analytics', 'react-native-google-mobile-ads', 'expo-tracking-transparency', 'react-native-webview', 'axios'])
      expect(name).toMatch(FORBIDDEN_PACKAGES);
    for (const name of ['react-native-branch', '@segment/sovran-react-native', 'expo-location', 'ky']) expect(name).toMatch(FORBIDDEN_PACKAGES);
    for (const name of ['expo-updates', 'expo-clipboard', '@rn-primitives/segmented-control']) expect(name).not.toMatch(FORBIDDEN_PACKAGES);
  });
});
