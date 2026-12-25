/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { readdirSync } from 'node:fs';
import { APP_VERSION, errorDetails, errorIssueUrl, problemIssueUrl, REPO_URL, SCREENS } from './report';

const AT = { route: '/review/click-confirm-none', platform: 'web' };

function crash(message: string, stack: string, name = 'TypeError'): Error {
  const e = new Error(message);
  e.name = name;
  e.stack = stack;
  return e;
}

const bodyOf = (url: string) => new URL(url).searchParams.get('body') ?? '';

describe('errorDetails', () => {
  it('holds the error, the version, the platform, the route, the case id and the top of the stack', () => {
    const stack = ['TypeError: x is undefined', ...Array.from({ length: 30 }, (_, i) => `    at f${i} (http://localhost:4173/_expo/static/js/web/entry-abc.js:1:${i})`)].join('\n');
    const lines = errorDetails(crash('x is undefined', stack), AT).split('\n');
    expect(lines.slice(0, 6)).toEqual([
      'TypeError: x is undefined',
      '',
      `App version: ${APP_VERSION}`,
      'Platform: web',
      'Route: /review/click-confirm-none',
      'Case: click-confirm-none',
    ]);
    const frames = lines.filter((l) => l.startsWith('at '));
    expect(frames[0]).toBe('at f0 (entry-abc.js:1:0)');
    expect(frames).toHaveLength(8);
  });

  it('names no case away from a review', () => {
    expect(errorDetails(crash('x', ''), { route: '/practice', platform: 'ios 26.0' })).not.toContain('Case:');
  });

  it('reads Safari, Firefox and phone stacks', () => {
    const stack = ['render@https://example.org/js/entry.js:10:5', '@https://example.org/js/entry.js:11:6', 'at go (address at /data/app/~~aB==/base.apk/index.android.bundle:1:99)'].join('\n');
    const text = errorDetails(crash('x', stack), AT);
    expect(text).toContain('at render (entry.js:10:5)');
    expect(text).toContain('at entry.js:11:6');
    expect(text).toContain('at go (index.android.bundle:1:99)');
    expect(text).not.toContain('example.org');
    expect(text).not.toContain('/data/app');
  });

  it.each([
    'C:\\Users\\Ada Lovelace\\projects\\game\\lib\\a.ts',
    'C:/Users/Ada Lovelace/projects/game/lib/a.ts',
    'file:///C:/Users/Ada%20Lovelace/projects/game/lib/a.ts',
    '/Users/Ada Lovelace/projects/game/lib/a.ts',
    '/home/ada/projects/game/lib/a.ts',
    'D:\\work\\Ada\\projects\\a.ts',
    'http://localhost:8081/Users/ada/projects/a.ts?platform=web&root=/Users/ada',
  ])('leaves no local path behind: %s', (path) => {
    const text = errorDetails(crash(`cannot read '${path}'`, `TypeError: cannot read '${path}'\n    at f (${path}:3:4)`), AT);
    expect(text).toContain('at f (a.ts:3:4)');
    expect(text).not.toMatch(/ada|lovelace|projects|localhost/i);
  });

  it('leaves out a bare home folder', () => {
    expect(errorDetails(crash("no such folder 'C:\\Users\\Ada Lovelace'", ''), AT)).not.toMatch(/ada/i);
  });

  it('never repeats saved progress quoted by a JSON error, in the message or in the stack', () => {
    let error: unknown;
    try {
      JSON.parse('{"reviews":[{"caseId":"secret"');
    } catch (e) {
      error = e;
    }
    const quoted = crash('Unexpected token \'x\', "{"reviews":x" is not valid JSON', 'SyntaxError: Unexpected token \'x\', "{"reviews":x" is not valid JSON\n    at f (a.js:1:2)', 'SyntaxError');
    for (const e of [error, quoted]) {
      const text = errorDetails(e, AT);
      expect(text).toStartWith('SyntaxError: ');
      expect(text).not.toMatch(/reviews|caseId|secret/);
    }
  });

  it.each([
    "Cannot read properties of undefined (reading 'x')",
    "undefined is not an object (evaluating 'a.b')",
    "Cannot read property 'x' of undefined",
    'can\'t access property "x", a is undefined',
    "Property 'x' doesn't exist",
    '(0 , r.default) is not a function',
    'Maximum update depth exceeded.',
    'undefined is not iterable (cannot read property Symbol(Symbol.iterator))',
  ])('keeps an ordinary message readable: %s', (message) => {
    expect(errorDetails(crash(message, ''), AT).split('\n')[0]).toBe(`TypeError: ${message}`);
  });

  it('keeps the harmless start of a message that goes on to quote something', () => {
    const first = (message: string) => errorDetails(crash(message, ''), AT).split('\n')[0];
    expect(first('Minified React error #130; visit https://react.dev/errors/130 for more')).toBe('TypeError: Minified React error #130; visit [rest left out]');
    expect(first('Element type is invalid: expected a string or a class/function but got undefined')).toBe('TypeError: Element type is invalid: [rest left out]');
  });

  // Each one is a text that may turn up in a message, in a frame's address, or as the first lines of a stack.
  const PRIVATE = [
    'https://x.example/app.js?token=secret&user=ada',
    'https://ada-lovelace.example',
    '\\\\ada-pc\\Lovelace Files\\a.ts',
    '~ada/lovelace/a.ts',
    'path=/var/ada/lovelace/a.ts',
    'file:///Volumes/Ada Lovelace/projects/a.ts',
    '/Volumes/Ada (Lovelace)/projects/a.ts',
    'C:\\Users\\Ada (Lovelace) #1\\a.ts',
    '%2FUsers%2Fada%2Flovelace',
    'Ada Lovelace/projects/a.ts',
    "Ada O'Lovelace/projects/a.ts",
    'ada@lovelace.example',
    '192.168.1.20',
    'ada-pc:8081',
    "'Ada Lovelace'",
    '"Ada"',
    '\u201cAda Lovelace\u201d',
    '`Ada Lovelace`',
    '{"reviews":[{"caseId":"secret"}]}',
    'reviews=[ada]',
  ];
  const LEAK = /ada|lovelace|secret|token=|projects|example|volumes|users|192|8081|reviews/i;

  it.each(PRIVATE)('never repeats %s', (text) => {
    const inMessage = crash(`cannot open ${text} for you`, '');
    const inFrames = crash('x', `TypeError: x\n    at f (${text}:3:4)\n    at ${text}:5:6\ng@https://${text}:7:8`);
    const otherHeader = crash('x', `Error: cannot open ${text}\n${text}:1:2\n    at f (a.ts:3:4)`);
    for (const e of [inMessage, inFrames, otherHeader]) expect(errorDetails(e, AT)).not.toMatch(LEAK);
    expect(errorDetails(otherHeader, AT)).toContain('at f (a.ts:3:4)');
    expect(errorDetails(crash('x', '', text), AT)).not.toMatch(LEAK);
  });

  it('drops frames that a message only pretends to hold', () => {
    const message = 'x\n    at Ada (lovelace.ts:1:2)';
    expect(errorDetails(crash(message, `Error: ${message}\n    at f (a.ts:3:4)`), AT)).not.toMatch(/lovelace|at Ada/);
  });

  it('keeps the route without its query, and nothing that is not a plain path', () => {
    const route = (value?: string) => /Route: (.*)/.exec(errorDetails(crash('x', ''), { route: value, platform: 'web' }))?.[1];
    expect(route('/review/click-confirm-none?user=ada#secret')).toBe('/review/click-confirm-none');
    expect(route('/practice#ada')).toBe('/practice');
    expect(route('/')).toBe('/');
    expect(route('/%2FUsers%2Fada')).toBe('unknown');
    expect(route(undefined)).toBe('unknown');
    expect(errorDetails(crash('x', ''), { route: '/review/click-confirm-none?user=ada', platform: 'web' })).toContain('Case: click-confirm-none');
  });

  it('names only addresses the game has', () => {
    const routeOf = (route: string) => /^Route: (.*)$/m.exec(errorDetails(crash('x', ''), { route, platform: 'web' }))![1];
    for (const route of ['/Users/ada/projects', '/ada', '/review/ada-secret', '/review/click-confirm-none/ada']) expect(routeOf(route)).toBe('unknown');
    for (const route of ['/', '/you', '/review/click-confirm-none']) expect(routeOf(route)).toBe(route);
    const files = ['app', 'app/(tabs)'].flatMap((dir) => readdirSync(dir)).filter((name) => /^[a-z]+\.tsx$/.test(name));
    expect(files.map((name) => name.slice(0, -4)).filter((name) => name !== 'index').sort()).toEqual([...SCREENS].sort());
  });

  it('leaves out keys, ids and host names, but keeps names from the code', () => {
    const secrets = [
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhZGEifQ.SflKxwRJSMeKKF2QT4fw',
      'ghp_1234567890abcdefghijklmnopqrstuvwxyz',
      '550e8400-e29b-41d4-a716-446655440000',
      'ada-lovelace.internal.example',
    ];
    for (const secret of secrets) expect(errorDetails(crash(`Failed for ${secret} now`, ''), AT)).not.toContain(secret.slice(0, 12));
    const plain = 'item.review.outcome.getTimelineEntries is not a function';
    expect(errorDetails(crash(plain, ''), AT)).toStartWith(`TypeError: ${plain}\n`);
  });

  it('takes no name from a message or a folder that looks like a call', () => {
    const message = 'bad\n    at Ada (secret.js:1:2)';
    for (const head of ['My-Error: ', 'Uncaught (in promise) TypeError: ', '']) {
      const text = errorDetails(crash(message, `${head}${message}\n    at real (app.js:3:4)`, 'My-Error'), AT);
      expect(text).toContain('at real (app.js:3:4)');
      expect(text).not.toContain('Ada');
    }
    const text = errorDetails(crash('x', 'TypeError: x\n    at Ada (Lovelace)/projects/a.ts:1:2'), AT);
    expect(text).toContain('at a.ts:1:2');
    expect(text).not.toContain('Ada');
  });

  it('survives an error whose fields are not text or cannot be read', () => {
    const odd = Object.assign(new Error('x'), { stack: 42, name: {}, message: null });
    expect(errorDetails(odd, AT)).toStartWith('Error');
    const trap = new Error('x');
    for (const key of ['stack', 'message', 'name']) {
      Object.defineProperty(trap, key, {
        get: () => {
          throw new Error('no');
        },
      });
    }
    expect(errorDetails(trap, AT)).toContain('Case: click-confirm-none');
  });

  it.each(['?', '/', '\\', ':', 'a:', '~', '@', "'", 'a ', 'at ', 'C:/', '1.', '\n', 'at f (a.js:1:1', 'f@https://'])('is quick on a huge text of %j', (piece) => {
    const huge = piece.repeat(50_000);
    // The best of three: a slow pattern is slow every time, a busy computer is not.
    const times = [1, 2, 3].map(() => {
      const start = performance.now();
      errorDetails(crash(huge, `TypeError: ${huge}\n${huge}`), { route: huge, platform: 'web' });
      errorDetails(crash('x', huge), { route: `/${huge}`, platform: 'web' });
      return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(150);
  });

  it('survives something other than an Error being thrown', () => {
    expect(errorDetails('{"reviews":[]}', AT)).toStartWith('Unknown error');
  });
});

describe('errorIssueUrl', () => {
  it('opens a new issue with the same text filled in', () => {
    const details = errorDetails(crash('x is undefined', 'TypeError: x is undefined\n    at f (a.js:1:2)'), AT);
    const url = errorIssueUrl(details);
    expect(url).toStartWith(`${REPO_URL}/issues/new?`);
    expect(bodyOf(url)).toContain(details);
  });

  it('stays a sensible length, even for text that grows when encoded or is cut inside an emoji', () => {
    const long = `${'a'.repeat(288)}${'🙂'.repeat(400)}`;
    const stack = Array.from({ length: 50 }, (_, i) => `    at ${'漢'.repeat(200)}${i} (a.js:1:${i})`).join('\n');
    const url = errorIssueUrl(errorDetails(crash(long, stack), AT));
    expect(url.length).toBeLessThanOrEqual(4000);
    expect(bodyOf(url)).toContain('Case: click-confirm-none');
  });

  it('gives up frames first and then the message, never the route or the case', () => {
    const tail = ['', 'App version: 1.0.0', 'Platform: web', 'Route: /review/click-confirm-none', 'Case: click-confirm-none', ''];
    const frames = Array.from({ length: 8 }, (_, i) => `at f${i} (a.js:1:${i})`);
    for (const word of ['x', '漢', '🙂', '%', '\uD83D']) {
      for (const size of [10, 290, 3000, 50_000]) {
        const url = errorIssueUrl([`Error: ${word.repeat(size)}`, ...tail, ...frames].join('\n'));
        expect(url.length).toBeLessThanOrEqual(4000);
        for (const line of tail) expect(bodyOf(url)).toContain(line);
        expect(bodyOf(url)).toContain(`Error: ${word === '\uD83D' ? '' : word}`);
      }
    }
    // Frames go only as far as they must.
    const fits = errorIssueUrl(['Error: x', ...tail, ...frames, ...Array(200).fill('at g (a.js:1:1)')].join('\n'));
    expect(bodyOf(fits)).toContain('at f7 (a.js:1:7)');
  });

  it('survives text that is nothing but one long call', () => {
    expect(errorIssueUrl(`at ${'x'.repeat(5000)}`).length).toBeLessThanOrEqual(4000);
  });

  it('is quick on more lines than a report ever has', () => {
    const start = performance.now();
    errorIssueUrl(`${'🙂'.repeat(50_000)}\nRoute: /x${'\nat f'.repeat(20_000)}`);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('stays under the limit whatever the other lines hold', () => {
    expect(errorIssueUrl(`Error: x\nRoute: /${'漢'.repeat(5000)}`).length).toBeLessThanOrEqual(4000);
  });
});

describe('problemIssueUrl', () => {
  it('fills in only the version and the platform', () => {
    const body = bodyOf(problemIssueUrl('android 36'));
    expect(body).toContain(`App version: ${APP_VERSION}`);
    expect(body).toContain('Platform: android 36');
  });
});
