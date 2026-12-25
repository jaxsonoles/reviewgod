/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { errorDetails, errorIssueUrl } from './report';

const AT = { route: '/review/click-confirm-none', platform: 'web' };

function crash(message: string): Error {
  const e = new TypeError(message);
  e.stack = '';
  return e;
}

const firstLine = (message: string) => errorDetails(crash(message), AT).split('\n')[0];

describe('names an engine quotes after "reading", "property" and the like', () => {
  it('are kept when they are short names from the code', () => {
    expect(firstLine("Cannot read properties of undefined (reading 'settings')")).toContain("(reading 'settings')");
    expect(firstLine("Cannot read properties of null (reading 'state.reviews')")).toContain("'state.reviews'");
    expect(firstLine('Cannot set property "onboarded" of undefined')).toContain('"onboarded"');
  });

  it('are left out when they are shaped like a key, a token or an id', () => {
    const secrets = [
      'ghp_1234567890abcdefghijklmnopqrstuvwxyz',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhZGEifQ.SflKxwRJSMeKKF2QT4fw',
      'user_secret_token_9876543210abcdef',
      'ada_lovelace_1234567890_secret',
      'a'.repeat(64),
    ];
    for (const secret of secrets) {
      for (const message of [
        `Cannot read properties of undefined (reading '${secret}')`,
        `Error reading '${secret}'`,
        `Failed evaluating "${secret}"`,
        `Cannot access property '${secret}' of null`,
      ]) {
        const details = errorDetails(crash(message), AT);
        expect(details).not.toContain(secret);
        expect(details).not.toContain(secret.slice(0, 12));
        expect(decodeURIComponent(errorIssueUrl(details))).not.toContain(secret.slice(0, 12));
        expect(details.split('\n')[0]).toEndWith('[rest left out]');
      }
    }
  });
});
