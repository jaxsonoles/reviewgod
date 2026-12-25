/// <reference types="bun" />
import { afterAll, beforeEach, describe, expect, it, jest, mock } from 'bun:test';

let done: unknown[] = [];
mock.module('react-native', () => ({
  Platform: { OS: 'ios' },
  AccessibilityInfo: {
    sendAccessibilityEvent: (el: unknown, event: string) => done.push([event, el]),
    announceForAccessibilityWithOptions: (text: string, options: unknown) => done.push([text, options]),
  },
}));
const { FOCUS_TARGET, focusOnPhone } = await import('./use-move-focus');

type Target = ReturnType<Parameters<typeof focusOnPhone>[0]>;
const title = { name: 'title' } as unknown as Target;

jest.useFakeTimers();
afterAll(() => void jest.useRealTimers());
beforeEach(() => {
  done = [];
});

// What a browser does is tested in e2e/focus.e2e.ts.
describe('focusOnPhone', () => {
  it('moves the screen reader to the text, then says the rest without cutting it off', () => {
    focusOnPhone(() => title, { say: 'It got through.' });
    expect(done).toEqual([]);
    jest.runAllTimers();
    expect(done).toEqual([
      ['focus', title],
      ['It got through.', { queue: true }],
    ]);
  });

  it('says nothing more when there is nothing to add', () => {
    focusOnPhone(() => title);
    jest.runAllTimers();
    expect(done).toEqual([['focus', title]]);
  });

  it('does nothing once the player has left the step', () => {
    focusOnPhone(() => title, { say: 'It got through.' })();
    jest.runAllTimers();
    expect(done).toEqual([]);
  });

  it('waits until the entrance animation of the text is over', () => {
    focusOnPhone(() => title, { entrance: 400, say: 'It got through.' });
    jest.advanceTimersByTime(400);
    expect(done).toEqual([]);
    jest.advanceTimersByTime(100);
    expect(done).toEqual([
      ['focus', title],
      ['It got through.', { queue: true }],
    ]);
  });

  it('leaves a player alone who has gone on, also when that was during the wait', () => {
    let goneOn = false;
    focusOnPhone(() => title, { entrance: 220, polite: () => goneOn, say: 'Look at the lock.' });
    jest.advanceTimersByTime(200);
    goneOn = true;
    jest.runAllTimers();
    expect(done).toEqual([]);
  });

  it('is polite only to a player who has gone on', () => {
    focusOnPhone(() => title, { polite: () => false });
    jest.runAllTimers();
    expect(done).toEqual([['focus', title]]);
  });

  it('copes with a text that is gone', () => {
    focusOnPhone(() => null);
    jest.runAllTimers();
    expect(done).toEqual([]);
  });

  it('gives phones no tabIndex, which would change what a hardware keyboard reaches on Android', () => {
    expect(FOCUS_TARGET).toEqual({});
  });
});
