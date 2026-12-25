/// <reference types="bun" />
import { afterEach, describe, expect, it, mock } from 'bun:test';
import * as React from 'react';
// @ts-expect-error Its types are not among the dependencies.
import { renderToStaticMarkup } from 'react-dom/server';
import type { Text as RNText } from 'react-native';

// There is no phone to try this on. What is tested is what React Native is asked for: `undefined` leaves a text to grow
// as far as the phone wants it to.
type Drawn = Pick<React.ComponentProps<typeof RNText>, 'children' | 'maxFontSizeMultiplier'>;
const drawn: Drawn[] = [];
const Text = (props: Drawn) => {
  drawn.push(props);
  return React.createElement('span', null, props.children);
};
mock.module('react-native', () => ({ ...require('react-native-web'), Text }));
// Its file has JSX in it, which bun does not expect there.
mock.module('@rn-primitives/slot', () => ({ Slot: Text }));
// Other tests put stand-ins in the place of this module, and those stay.
mock.module('@/components/ui/text', () => require('./text.tsx?with=limits'));
const { Text: OwnText } = await import('@/components/ui/text');
const { Button } = await import('@/components/ui/button');
const { CONTROL_TEXT_MAX } = await import('./text-scale');

afterEach(() => void drawn.splice(0));

const limits = (element: React.ReactElement) => {
  renderToStaticMarkup(element);
  return drawn.map((t) => [t.children, t.maxFontSizeMultiplier]);
};
const words = (text: string) => React.createElement(OwnText, null, text);

describe('how far text grows with the text size of the phone', () => {
  it('has no limit for text to read and for code', () => {
    expect(limits(words('What happened'))).toEqual([['What happened', undefined]]);
  });

  it('has one for the label of a button', () => {
    expect(limits(React.createElement(Button, null, words('Request changes')))).toEqual([['Request changes', CONTROL_TEXT_MAX]]);
  });
});
