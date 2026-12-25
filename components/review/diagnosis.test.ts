/// <reference types="bun" />
import { afterAll, beforeEach, describe, expect, it, jest, mock, spyOn } from 'bun:test';
import * as React from 'react';
// @ts-expect-error Its types are not among the dependencies.
import { renderToStaticMarkup } from 'react-dom/server';

let spoken: string[] = [];

const Box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
mock.module('react-native', () => ({
  Platform: { OS: 'ios', select: (of: { ios?: unknown }) => of.ios },
  AccessibilityInfo: {
    sendAccessibilityEvent: () => {},
    announceForAccessibilityWithOptions: (text: string) => spoken.push(text),
  },
  Pressable: Box,
  View: Box,
}));
mock.module('@/components/ui/button', () => ({ Button: Box }));
mock.module('@/components/ui/icon', () => ({ Icon: () => null }));
mock.module('@/components/ui/text', () => ({ Text: Box }));
mock.module('lucide-react-native', () => ({ ArrowRight: () => null, Check: () => null, X: () => null }));
const { DiagnosisStep } = await import('./diagnosis');

// Drawing to text runs no effects, and the one that makes a phone speak is what this is about.
const effects = spyOn(React, 'useEffect').mockImplementation((effect) => void effect());
jest.useFakeTimers();
afterAll(() => {
  effects.mockRestore();
  jest.useRealTimers();
});
beforeEach(() => {
  spoken = [];
});

function draw(counted: boolean): string {
  const diagnosis = { question: 'What happens?', options: ['It stops', 'It hangs'], correct: 0 };
  const shown = renderToStaticMarkup(React.createElement(DiagnosisStep, { diagnosis, line: null, counted, onPick: () => {}, onDone: () => {} }));
  jest.runAllTimers();
  return shown;
}

describe('the words above the diagnosis question', () => {
  it.each([
    [true, 'Good spot. One more question for 50 bonus points.'],
    [false, 'Good spot. One more question: what breaks?'],
  ])('are shown and spoken alike when counted is %p', (counted, words) => {
    expect(draw(counted)).toContain(`<div>${words}</div>`);
    expect(spoken).toEqual([words]);
  });

  it('promise no points, on screen or aloud, on an attempt that earns none', () => {
    expect(draw(false)).not.toMatch(/point|50/i);
    expect(spoken.join()).not.toMatch(/point|50/i);
  });
});
