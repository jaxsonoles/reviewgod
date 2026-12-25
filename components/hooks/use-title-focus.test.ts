/// <reference types="bun" />
import { expect, it, mock } from 'bun:test';
import { mockReactNative } from '../test-mocks';

mockReactNative();
mock.module('expo-router', () => ({ usePathname: () => '/' }));
mock.module('./use-move-focus', () => ({ useMoveFocus: () => null }));
const { hasMoved } = await import('./use-title-focus');

it('tells a page that was loaded from a screen that was opened, also one at the same address', () => {
  expect(hasMoved('/')).toBe(false);
  // Drawn again, or asked by a second component.
  expect(hasMoved('/')).toBe(false);
  expect(hasMoved('/welcome')).toBe(true);
  expect(hasMoved('/')).toBe(true);
});
