/// <reference types="bun" />
import { describe, expect, it, mock } from 'bun:test';
import * as React from 'react';
// @ts-expect-error Its types are not among the dependencies.
import { renderToStaticMarkup } from 'react-dom/server';

const Box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
const NoIcon = () => null;
// The real one for web, as it decides which props get to the page.
mock.module('react-native', () => require('react-native-web'));
mock.module('@/components/ui/text', () => ({ Text: Box, TextClassContext: React.createContext(undefined) }));
mock.module('@/components/ui/icon', () => ({ Icon: NoIcon }));
mock.module('lucide-react-native', () => ({
  ChevronDown: NoIcon,
  ChevronRight: NoIcon,
  Crosshair: NoIcon,
  MessageSquare: NoIcon,
  TriangleAlert: NoIcon,
  UnfoldVertical: NoIcon,
}));
const { Button } = await import('@/components/ui/button');
const { DiffView } = await import('@/components/diff/diff-view');

/** Draws these next to each other, and returns the hint texts that each `aria-describedby` leads to, in order. */
function described(...elements: React.ReactElement[]): string[][] {
  const page: string = renderToStaticMarkup(React.createElement('main', null, ...elements));
  const texts = [...page.matchAll(/<span id="([^"]+)" hidden="">([^<]*)<\/span>/g)];
  return [...page.matchAll(/aria-describedby="([^"]*)"/g)].map(([, ids]) =>
    ids.split(' ').flatMap((id) => {
      const found = texts.filter((t) => t[1] === id).map((t) => t[2]);
      return found.length ? found : [`nothing with the id ${id}`];
    })
  );
}

const files = [{ path: 'a.py', add: 1, del: 0, hunks: [{ scope: '', lines: [{ t: 'add' as const, o: null, n: 1, s: 'x = 1' }] }] }];
const diff = (key: string) => React.createElement(DiffView, { key, files, idPrefix: key, wrap: true, bothGutters: false, onSelectLine: () => {} });
const share = (hint: string, more: object = {}) => React.createElement(Button, { key: hint, accessibilityHint: hint, ...more });

describe('the hints on web', () => {
  // Fixed ids would join the texts of the two.
  it('of two buttons each lead to their own text', () => {
    expect(described(share('Copies a summary'), share('Opens the report'))).toEqual([['Copies a summary'], ['Opens the report']]);
  });

  it('of two diffs each lead to their own text', () => {
    const line = ['Leaves a blocking comment on this line'];
    expect(described(diff('a'), diff('b'))).toEqual([line, line]);
  });

  it('of a button come after a description it already has', () => {
    const note = React.createElement('span', { key: 'note', id: 'note', hidden: true }, 'Costs points.');
    expect(described(note, share('Copies a summary', { 'aria-describedby': 'note' }))).toEqual([['Costs points.', 'Copies a summary']]);
  });

  it('do not cost a button without one its description', () => {
    const note = React.createElement('span', { key: 'note', id: 'note', hidden: true }, 'Costs points.');
    expect(described(note, React.createElement(Button, { key: 'b', 'aria-describedby': 'note' }))).toEqual([['Costs points.']]);
    expect(described(React.createElement(Button))).toEqual([]);
  });
});
