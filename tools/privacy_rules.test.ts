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
/** Elements that show or run something from another page. */
const FORBIDDEN_ELEMENTS = new Set(['iframe', 'embed', 'object', 'WebView']);
/** Attributes and properties whose address is loaded at once. `href` and `url` wait for a press, except on `<link>`. */
const LOADED_AT_ONCE = new Set(['src', 'srcSet', 'uri', 'poster']);
const REMOTE = /^\s*(?:https?:|wss?:)?\/\//i;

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

/** Every way the text of a source file breaks the rules. Comments and ordinary text are not code, so they never count. */
function violations(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.TSX);
  const found: string[] = [];
  const add = (node: ts.Node, what: string) =>
    found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} ${what}`);

  /** The fixed start of a text, wherever it is in the expression: a branch, a template or the left of a sum. */
  const remote = (node: ts.Node | undefined): boolean => {
    if (!node) return false;
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) return REMOTE.test(node.text);
    return ts.forEachChild(node, (child) => remote(child) || undefined) ?? false;
  };

  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && FORBIDDEN_NAMES.has(node.text)) add(node, node.text);
    // window['fetch']
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && FORBIDDEN_NAMES.has(node.argumentExpression.text))
      add(node, node.argumentExpression.text);
    if (ts.isJsxOpeningLikeElement(node)) {
      const name = node.tagName.getText(tree);
      if (FORBIDDEN_ELEMENTS.has(name)) add(node, `<${name}>`);
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(tree);
      const element = node.parent.parent.tagName.getText(tree);
      if ((LOADED_AT_ONCE.has(name) || (element === 'link' && name === 'href')) && remote(node.initializer)) add(node, `${name} from another site`);
    }
    if (ts.isPropertyAssignment(node) && LOADED_AT_ONCE.has(node.name.getText(tree).replace(/['"]/g, '')) && remote(node.initializer))
      add(node, `${node.name.getText(tree)} from another site`);
    // image.src = 'https://...'
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      LOADED_AT_ONCE.has(node.left.name.text) &&
      remote(node.right)
    )
      add(node, `${node.left.name.text} from another site`);
    // import('https://...') and new Worker('https://...')
    if ((ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) || ts.isNewExpression(node))
      if (node.arguments?.some((a) => ts.isStringLiteralLike(a) && REMOTE.test(a.text)) && !/^URL$/.test(node.expression.getText(tree)))
        add(node, 'code from another site');
    // Code kept as text, such as the script in app/+html.tsx.
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) && /\b(?:fetch|sendBeacon|XMLHttpRequest|WebSocket|EventSource|importScripts)\s*\(|document\.cookie/.test(node.text))
      add(node, 'a request or a cookie in a script kept as text');
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

/** The files the game is made of. The service worker in tools/ is left out: it only fetches the site's own files. */
function sources(): string[] {
  const glob = new Bun.Glob('{app,components,lib,public}/**/*.{ts,tsx,js,jsx,mjs}');
  return [...glob.scanSync({ cwd: ROOT })].map((f) => f.replaceAll('\\', '/')).filter((f) => !/\.test\.tsx?$|\/test-mocks\.ts$|\/fixtures\//.test(f));
}

describe('privacy rules', () => {
  it('makes no request of its own, loads nothing from another site and uses no cookie', () => {
    const files = sources();
    for (const known of ['app/+html.tsx', 'app/(tabs)/index.tsx', 'components/common/web-link.tsx', 'lib/report.ts', 'lib/game/store.ts'])
      expect(files).toContain(known);
    expect(files.flatMap((f) => violations(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  it('loads no style or font from another site', () => {
    expect(readFileSync(join(ROOT, 'global.css'), 'utf8')).not.toMatch(/(?:url\(|@import)\s*['"]?\s*(?:https?:)?\/\//i);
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
    'a socket': `new WebSocket('wss://example.com')`,
    'a cookie': `document.cookie = 'id=1'`,
    'a tracking pixel': `const a = <Image source={{ uri: 'https://example.com/p.gif' }} />`,
    'a pixel made in code': `new Image().src = 'https://example.com/p.gif'`,
    'an address with something added': 'const a = <img src={`https://example.com/p.gif?id=${id}`} />',
    'a script from another site': `const a = <script src="https://example.com/a.js" />`,
    'a font from another site': `const a = <link rel="stylesheet" href="//fonts.example.com/a.css" />`,
    'an embed': `const a = <iframe title="video" />`,
    'a module from another site': `import('https://example.com/a.js')`,
    'a request in a script kept as text': `const a = "addEventListener('load', () => fetch('/hit'))"`,
  };
  for (const [what, code] of Object.entries(FORBIDDEN)) {
    it(`finds ${what}`, () => expect(violations('a.tsx', code)).not.toEqual([]));
  }

  const FINE = {
    'a link the player presses': `const a = <WebLink url="https://github.com/django/django" />`,
    'a link drawn by hand': `const a = <a href="https://github.com/django/django">Source</a>`,
    'an address opened on a tap': `Linking.openURL('https://github.com/django/django')`,
    'an address that is only kept': `const REPO_URL = 'https://github.com/a/b'; const c = { url: REPO_URL }`,
    'a file of the site itself': `const a = <script src="/sw-register.js" />`,
    'words in a text or a comment': `const a = <Text>We fetch no cookie</Text>; // fetch('/x')`,
  };
  for (const [what, code] of Object.entries(FINE)) {
    it(`allows ${what}`, () => expect(violations('a.tsx', code)).toEqual([]));
  }

  it('knows the packages it is there to stop, and not the ones in use', () => {
    for (const name of ['@sentry/react-native', 'posthog-react-native', '@react-native-firebase/analytics', 'react-native-google-mobile-ads', 'expo-tracking-transparency', 'react-native-webview', 'axios'])
      expect(name).toMatch(FORBIDDEN_PACKAGES);
    for (const name of ['react-native-branch', '@segment/sovran-react-native', 'expo-location', 'ky']) expect(name).toMatch(FORBIDDEN_PACKAGES);
    for (const name of ['expo-updates', 'expo-clipboard', '@rn-primitives/segmented-control']) expect(name).not.toMatch(FORBIDDEN_PACKAGES);
  });
});
