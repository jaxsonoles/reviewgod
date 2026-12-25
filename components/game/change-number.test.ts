/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { CASES } from '@/lib/game/cases';
import type { Review } from '@/lib/game/stats';
import type { GameCase } from '@/lib/game/types';
import { changeNumber } from './change-number';

function makeReview(caseId: string): Review {
  return {
    caseId,
    day: '2026-12-16',
    mode: 'practice',
    at: 1000,
    seconds: 20,
    decision: { type: 'approve' },
    verdict: 'clean-approve',
    hintUsed: false,
    diagnosisCorrect: null,
    points: 100,
  };
}

function makeCase(overrides: Partial<GameCase>): GameCase {
  return {
    id: 'sample',
    kind: 'bug',
    repo: 'org/repo',
    license: 'MIT',
    title: 'Sample',
    pr: null,
    original: { sha: 'abcdef1234567890', url: 'https://example.com/c', date: '2024-01-01T00:00:00Z', subject: 's' },
    files: [],
    hiddenFiles: 0,
    prompt: 'p',
    hint: 'h',
    category: 'edge-case',
    difficulty: 1,
    answer: [{ path: 'a.py', side: 'new', line: 1 }],
    near: [],
    diagnosis: null,
    outcome: { type: 'held', checked: '2026-01-01', headSha: '1234567890abcdef' },
    happened: 'h',
    why: 'w',
    lesson: 'l',
    links: [],
    ...overrides,
  };
}

describe('changeNumber', () => {
  it('returns null before the case has been reviewed, whether it had a pull request or not', () => {
    const withPr = makeCase({ pr: { number: 4210, url: 'https://example.com/pr/4210', base: 'main' } });
    const directPush = makeCase({ pr: null });

    expect(changeNumber(withPr, null)).toBeNull();
    expect(changeNumber(directPush, null)).toBeNull();
  });

  it('returns the #number for a reviewed pull request and the 7-char commit SHA for a direct push', () => {
    const withPr = makeCase({ pr: { number: 4210, url: 'https://example.com/pr/4210', base: 'main' } });
    const directPush = makeCase({ pr: null });
    const review = makeReview('sample');

    expect(changeNumber(withPr, review)).toBe('#4210');
    expect(changeNumber(directPush, review)).toBe('abcdef1');
  });

  it('handles short commit SHAs cleanly without padding', () => {
    const shortSha = makeCase({
      pr: null,
      original: { sha: 'abc', url: 'https://example.com/c', date: '2024-01-01T00:00:00Z', subject: 's' },
    });
    expect(changeNumber(shortSha, makeReview('sample'))).toBe('abc');
  });

  it('hides the change number before review and reveals a valid PR number or short SHA after review for every real case', () => {
    let prCount = 0;
    let directCount = 0;
    for (const c of CASES) {
      expect(changeNumber(c, null)).toBeNull();
      const shown = changeNumber(c, makeReview(c.id));
      expect(shown).not.toBeNull();
      if (c.pr) {
        expect(shown).toBe(`#${c.pr.number}`);
        prCount += 1;
      } else {
        expect(shown).toMatch(/^[0-9a-f]{7}$/);
        directCount += 1;
      }
    }
    expect(prCount).toBeGreaterThan(0);
    expect(directCount).toBeGreaterThan(0);
  });
});
