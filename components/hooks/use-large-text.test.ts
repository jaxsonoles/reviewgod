/// <reference types="bun" />
import { afterEach, describe, expect, it, mock } from 'bun:test';

const Platform = { OS: 'ios' };
const window = { width: 390, height: 844, fontScale: 1 };
mock.module('react-native', () => ({ Platform, useWindowDimensions: () => window }));
const { isLargeText, isStacked, useLargeText, usePairedButton } = await import('./use-large-text');

afterEach(() => {
  Platform.OS = 'ios';
  Object.assign(window, { width: 390, fontScale: 1 });
});

// What a browser does is tested in e2e/large-text.e2e.ts.
describe('two buttons side by side on a phone', () => {
  it.each([
    ['a phone at the normal text size', 390, 1, false],
    ['a common narrow phone', 360, 1, false],
    ['a small phone', 320, 1, true],
    ['a phone with somewhat larger text', 390, 1.3, false],
    ['Android at 2.0', 412, 2, true],
    ['iOS at the size AX3', 390, 2.35, true],
  ])('%s: %d wide with text at %d is %p', (_, width, fontScale, stacked) => {
    expect(isStacked(width, fontScale)).toBe(stacked);
    Object.assign(window, { width, fontScale });
    expect(usePairedButton()).toBe(stacked ? 'min-w-full' : 'min-w-[120px]');
  });

  it('is left to the styles on web', () => {
    Platform.OS = 'web';
    Object.assign(window, { width: 320, fontScale: 2 });
    expect(usePairedButton()).toBe('min-w-fit');
    expect(useLargeText()).toBe(false);
  });
});

describe('isLargeText', () => {
  it.each([
    [1, false],
    [1.35, false],
    [1.5, true],
    [2, true],
  ])('%d is %p', (fontScale, large) => {
    expect(isLargeText(fontScale)).toBe(large);
    Object.assign(window, { fontScale });
    expect(useLargeText()).toBe(large);
  });
});
