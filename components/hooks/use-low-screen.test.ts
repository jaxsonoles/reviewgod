/// <reference types="bun" />
import { describe, expect, it, mock } from 'bun:test';

mock.module('react-native', () => ({ Platform: { OS: 'ios' }, useWindowDimensions: () => ({ height: 0, fontScale: 1 }) }));
const { isLow } = await import('./use-low-screen');

// What a browser does is tested in e2e/low-screens.e2e.ts.
describe('isLow', () => {
  it.each([
    ['a phone held upright', 844, 1, false],
    ['a small phone held upright', 568, 1, false],
    ['a phone on its side', 390, 1, true],
    ['just high enough', 500, 1, false],
    ['a phone held upright with somewhat larger text', 844, 1.3, false],
    ['a phone held upright with text twice as large', 844, 2, true],
  ])('%s: %d high with text at %d is %p', (_, height, fontScale, low) => {
    expect(isLow(height, fontScale)).toBe(low);
  });
});
