/// <reference types="bun" />
import { describe, expect, it, mock } from 'bun:test';
import { join } from 'node:path';
import { CASES } from '../../lib/game/cases';
import { expectedPages } from '../../tools/check_dist.mjs';

// The title only needs the words of a pull request, not the component that draws them.
mock.module('@/components/ui/text', () => ({ Text: () => null }));
const { pageTitle } = await import('./page-title');

const CASE = CASES.find((c) => c.title.split('`').length === 3)!;

/** Every route in `app/`, as its file is called without the folders in brackets. A new route needs a line here. */
const ROUTES: Record<string, string> = {
  index: 'Queue - reviewgod',
  practice: 'Practice - reviewgod',
  postmortems: 'Post-mortems - reviewgod',
  you: 'Performance review - reviewgod',
  about: 'How cases are made - reviewgod',
  licenses: 'Licences - reviewgod',
  oncall: 'On call - reviewgod',
  report: 'Shift report - reviewgod',
  'review/[id]': `Review: ${CASE.title.replaceAll('`', '')} - reviewgod`,
  tutorial: 'Tutorial - reviewgod',
  welcome: 'Welcome - reviewgod',
  '+not-found': 'Page not found - reviewgod',
};

const routes = expectedPages(join(import.meta.dirname, '..', '..', 'app'), []).map((p) => p.replace(/\.html$/, ''));

describe('pageTitle', () => {
  it('has a title of its own for every route of the app', () => {
    const titles = Object.fromEntries(routes.map((r) => [r, pageTitle(r === 'index' ? [] : r.split('/'), CASE.id)]));
    expect(titles).toEqual(ROUTES);
    expect(new Set(Object.values(titles)).size).toBe(routes.length);
  });

  it('leaves out the folders in brackets that the router names', () => {
    expect(pageTitle(['(tabs)'])).toBe('Queue - reviewgod');
    expect(pageTitle(['(tabs)', 'practice'])).toBe('Practice - reviewgod');
  });

  it('tells all reviews apart, by what the player sees before deciding and nothing else', () => {
    const titles = CASES.map((c) => pageTitle(['review', '[id]'], c.id));
    expect(new Set(titles).size).toBe(CASES.length);
    expect(titles).toEqual(CASES.map((c) => `Review: ${c.title.replaceAll('`', '')} - reviewgod`));
  });

  it('says so when there is no such pull request', () => {
    for (const id of [undefined, '', '[id]', 'no-such-case', '__proto__', 'constructor']) {
      expect(pageTitle(['review', '[id]'], id)).toBe('No pull request here - reviewgod');
    }
  });
});
