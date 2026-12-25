/// <reference types="bun" />
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import * as React from 'react';
// @ts-expect-error Its types are not among the dependencies.
import { renderToString } from 'react-dom/server';

let drawn: Record<string, unknown>[] = [];
mock.module('react-native', () => ({
  Platform: { OS: 'ios', select: (of: Record<string, unknown>) => of.ios ?? of.native ?? of.default },
  ScrollView: ({ children, ...props }: { children?: React.ReactNode }) => {
    drawn.push(props);
    return children;
  },
}));
const { BarsScreen, BetweenBars } = await import('./bars-screen');

beforeEach(() => {
  drawn = [];
});

/** The props of the scroll view around the bars and of the one between them, as an iPhone gets them. */
function views(low: boolean) {
  const between = React.createElement(BetweenBars, null, 'text');
  const props = { low, step: 'review', scroller: { current: null }, onLayout: undefined, children: between };
  renderToString(React.createElement(BarsScreen, props));
  expect(drawn).toHaveLength(2);
  return { around: drawn[0], between: drawn[1] };
}

// What a browser does is tested in e2e/low-screens.e2e.ts.
describe('the two scroll views of a review on an iPhone', () => {
  it.each([
    ['around', 'on a low screen', true],
    ['between', 'on a high one', false],
  ] as const)('only the one %s the bars scrolls %s, and goes to the top when the status bar is pressed', (which, _, low) => {
    const { [which]: scrolls, [which === 'around' ? 'between' : 'around']: rests } = views(low);
    expect(scrolls).toMatchObject({ scrollEnabled: true, scrollsToTop: true });
    expect(rests).toMatchObject({ scrollEnabled: false, scrollsToTop: false });
  });
});
