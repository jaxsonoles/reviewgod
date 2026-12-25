/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import * as React from 'react';
// @ts-expect-error Its types are not among the dependencies.
import { renderToStaticMarkup } from 'react-dom/server';
import { mockPlatform, resetPlatformMock } from '../test-mocks';

const URL = 'https://github.com/pallets/click/pull/1';
let opened: string[] = [];
let refuse = false;
let props: Record<string, unknown> = {};

mock.module('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatform.OS;
    },
  },
  Linking: {
    openURL: async (url: string) => {
      opened.push(url);
      if (refuse) throw new Error('no browser');
    },
  },
  Pressable: (given: Record<string, unknown>) => {
    props = given;
    return null;
  },
}));
const { WebLink } = await import('./web-link');

beforeEach(() => {
  resetPlatformMock();
  opened = [];
  refuse = false;
  props = {};
});
afterEach(resetPlatformMock);

describe('WebLink', () => {
  it('has the address itself on web, and leaves opening it to the browser', () => {
    renderToStaticMarkup(React.createElement(WebLink, { url: URL, accessibilityLabel: 'Pull request' }));
    expect(props).toMatchObject({
      role: 'link',
      href: URL,
      hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' },
      accessibilityLabel: 'Pull request',
    });
    // With an onPress as well, a click would open the address twice.
    expect(props.onPress).toBeUndefined();
  });

  it.each(['ios', 'android'])('opens the browser with a tap on %s', async (os) => {
    mockPlatform.OS = os;
    renderToStaticMarkup(React.createElement(WebLink, { url: URL }));
    expect(props).toMatchObject({ role: 'link' });
    expect(props.href).toBeUndefined();
    refuse = true;
    (props.onPress as () => void)();
    // A phone without a browser must not end in an unhandled rejection, which would fail this test.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(opened).toEqual([URL]);
  });
});
