/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { APP_VERSION, errorDetails, errorIssueUrl, problemIssueUrl, REPO_URL } from './report';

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
    expect(text).toContain('render@entry.js:10:5');
    expect(text).toContain('@entry.js:11:6');
    expect(text).toContain('index.android.bundle:1:99');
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
      expect(text).toContain('SyntaxError: could not read some JSON');
      expect(text).not.toMatch(/reviews|caseId|secret/);
    }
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
});

describe('problemIssueUrl', () => {
  it('fills in only the version and the platform', () => {
    const body = bodyOf(problemIssueUrl('android 36'));
    expect(body).toContain(`App version: ${APP_VERSION}`);
    expect(body).toContain('Platform: android 36');
  });
});
