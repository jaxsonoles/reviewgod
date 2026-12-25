/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { CASES } from '@/lib/game/cases';
import type { GameCase } from '@/lib/game/types';
import { LUCIDE_ICONS, mockLucideIcons } from '../test-mocks';

mockLucideIcons();
const { caseLinks, caseTimeline } = await import('./history');

function makeCase(overrides: Partial<GameCase> = {}): GameCase {
  return {
    id: 'sample',
    kind: 'bug',
    repo: 'org/repo',
    license: 'MIT',
    title: 'Sample case',
    pr: { number: 123, url: 'https://github.com/org/repo/pull/123', base: 'main' },
    original: {
      sha: '1111111aaaaaaa',
      url: 'https://github.com/org/repo/commit/1111111aaaaaaa',
      date: '2024-03-10T18:30:00Z',
      subject: 'Add caching',
    },
    files: [],
    hiddenFiles: 0,
    prompt: 'p',
    hint: 'h',
    category: 'edge-case',
    difficulty: 2,
    answer: [{ path: 'a.py', side: 'new', line: 1 }],
    near: [],
    diagnosis: null,
    outcome: {
      type: 'hotfix',
      fix: {
        sha: '2222222bbbbbbb',
        url: 'https://github.com/org/repo/commit/2222222bbbbbbb',
        date: '2024-03-20T09:00:00Z',
        subject: 'Fix stale cache lookup',
      },
      daysLive: 10,
      quote: 'Regression in 1111111 broke empty keys',
      files: [],
    },
    happened: 'h',
    why: 'w',
    lesson: 'l',
    links: [],
    ...overrides,
  };
}

describe('caseTimeline', () => {
  it('builds a neutral merge event, bad span, and Wrench event for a hotfix merged via pull request', () => {
    const items = caseTimeline(makeCase());
    expect(items).toEqual([
      {
        type: 'event',
        icon: LUCIDE_ICONS.GitMerge,
        tone: 'neutral',
        date: 'Mar 10, 2024',
        title: 'Merged as pull request #123 into main',
        detail: '1111111',
      },
      {
        type: 'span',
        label: 'Unfixed for 10 days',
        tone: 'bad',
      },
      {
        type: 'event',
        icon: LUCIDE_ICONS.Wrench,
        tone: 'bad',
        date: 'Mar 20, 2024',
        title: 'Hotfixed',
        detail: '2222222  Fix stale cache lookup',
      },
    ]);
  });

  it('counts the Twisted change from the merge of its pull request, not from its commit', () => {
    const items = caseTimeline(CASES.find((c) => c.id === 'twisted-repr-qualname')!);
    expect(items[0]).toMatchObject({ date: 'May 10, 2021', title: 'Merged as pull request #1570 into trunk' });
    expect(items[1]).toMatchObject({ label: 'Unfixed for 73 days' });
    expect(items[2]).toMatchObject({ date: 'Jul 22, 2021', title: 'Reverted' });
  });

  it('uses direct-push wording, Undo2 icon, "Reverted" title, and singular/same-day labels for reverts', () => {
    const sameDay = makeCase({
      pr: null,
      outcome: {
        type: 'revert',
        fix: {
          sha: '9999999ccccccc',
          url: 'https://github.com/org/repo/commit/9999999ccccccc',
          date: '2024-03-10T22:00:00Z',
          subject: 'Revert "Add caching"',
        },
        daysLive: 0,
        quote: 'Broke prod immediately',
        files: [],
      },
    });
    const sameDayItems = caseTimeline(sameDay);
    expect(sameDayItems[0]).toMatchObject({ title: 'Pushed without a pull request', detail: '1111111' });
    expect(sameDayItems[1]).toEqual({ type: 'span', label: 'Fixed within a day', tone: 'bad' });
    expect(sameDayItems[2]).toMatchObject({
      icon: LUCIDE_ICONS.Undo2,
      title: 'Reverted',
      detail: '9999999  Revert "Add caching"',
    });

    const oneDay = makeCase({
      outcome: {
        type: 'revert',
        fix: {
          sha: '9999999ccccccc',
          url: 'https://github.com/org/repo/commit/9999999ccccccc',
          date: '2024-03-11T18:30:00Z',
          subject: 'Revert "Add caching"',
        },
        daysLive: 1,
        quote: 'Revert "Add caching"',
        files: [],
      },
    });
    const oneDayItems = caseTimeline(oneDay);
    expect(oneDayItems[1]).toEqual({ type: 'span', label: 'Unfixed for 1 day', tone: 'bad' });
    // Subject is omitted from detail when the quote already contains it.
    expect(oneDayItems[2]).toMatchObject({ detail: '9999999' });
  });

  it('omits the fix subject when the trimmed quote is already inside the subject', () => {
    const c = makeCase({
      outcome: {
        type: 'hotfix',
        fix: {
          sha: 'abcdef012345',
          url: 'https://example.com/fix',
          date: '2024-03-15T00:00:00Z',
          subject: 'Fix stale cache lookup on empty key',
        },
        daysLive: 5,
        quote: '  Fix stale cache lookup  ',
        files: [],
      },
    });
    expect(caseTimeline(c)[2]).toMatchObject({ detail: 'abcdef0' });
  });

  it('builds a good span and ShieldCheck event for a held clean case', () => {
    const clean = makeCase({
      kind: 'clean',
      original: {
        sha: 'aaaaaaa1111111',
        url: 'https://github.com/org/repo/commit/aaaaaaa1111111',
        date: '2023-05-18T13:11:47Z',
        subject: 'Tighten check',
      },
      outcome: {
        type: 'held',
        checked: '2026-12-16',
        headSha: 'ddddddd9999999',
      },
    });

    expect(caseTimeline(clean)).toEqual([
      {
        type: 'event',
        icon: LUCIDE_ICONS.GitMerge,
        tone: 'neutral',
        date: 'May 18, 2023',
        title: 'Merged as pull request #123 into main',
        detail: 'aaaaaaa',
      },
      {
        type: 'span',
        label: 'On the main branch for 3.6 years',
        tone: 'good',
      },
      {
        type: 'event',
        icon: LUCIDE_ICONS.ShieldCheck,
        tone: 'good',
        date: 'Dec 16, 2026',
        title: 'Last checked: still on the main branch',
        detail: 'HEAD at ddddddd',
      },
    ]);
  });

  it('produces a valid 3-part timeline for every real case in content/cases.json', () => {
    for (const c of CASES) {
      const items = caseTimeline(c);
      expect(items.length).toBe(3);
      expect(items[0].type).toBe('event');
      expect(items[1].type).toBe('span');
      expect(items[2].type).toBe('event');
    }
  });
});

describe('caseLinks', () => {
  it('lists PR, original commit, fix/revert commit, and deduplicated extra links in order', () => {
    const c = makeCase({
      links: [
        // Duplicates of PR and fix commit URLs must be skipped.
        { label: 'Duplicate PR', url: 'https://github.com/org/repo/pull/123' },
        { label: 'Duplicate Fix', url: 'https://github.com/org/repo/commit/2222222bbbbbbb' },
        { label: 'Bug report', url: 'https://github.com/org/repo/issues/99' },
        // Duplicate within extra links itself must also be skipped.
        { label: 'Bug report again', url: 'https://github.com/org/repo/issues/99' },
      ],
    });

    expect(caseLinks(c)).toEqual([
      { label: 'Pull request #123', detail: 'org/repo', url: 'https://github.com/org/repo/pull/123' },
      { label: 'Original commit', detail: '1111111aaa', url: 'https://github.com/org/repo/commit/1111111aaaaaaa' },
      { label: 'Fix commit', detail: '2222222bbb', url: 'https://github.com/org/repo/commit/2222222bbbbbbb' },
      { label: 'Bug report', url: 'https://github.com/org/repo/issues/99' },
    ]);
  });

  it('labels revert commits as "Revert commit" and omits PR and fix links when absent or held', () => {
    const revertNoPr = makeCase({
      pr: null,
      outcome: {
        type: 'revert',
        fix: {
          sha: 'abcdef0123456789',
          url: 'https://github.com/org/repo/commit/abcdef0123456789',
          date: '2024-03-12T00:00:00Z',
          subject: 'Revert',
        },
        daysLive: 2,
        quote: 'Revert',
        files: [],
      },
    });
    expect(caseLinks(revertNoPr).map((l) => l.label)).toEqual(['Original commit', 'Revert commit']);

    const heldNoPr = makeCase({
      pr: null,
      outcome: { type: 'held', checked: '2026-12-16', headSha: 'abcdef0123456789' },
      links: [{ label: 'Issue', url: 'https://github.com/org/repo/issues/1' }],
    });
    expect(caseLinks(heldNoPr).map((l) => l.label)).toEqual(['Original commit', 'Issue']);
  });

  it('returns only unique URLs for every real case in content/cases.json', () => {
    for (const c of CASES) {
      const links = caseLinks(c);
      expect(links.length).toBeGreaterThanOrEqual(1);
      const urls = links.map((l) => l.url);
      expect(new Set(urls).size).toBe(urls.length);
    }
  });
});
