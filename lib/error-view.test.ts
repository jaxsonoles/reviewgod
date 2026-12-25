/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import * as React from 'react';
// @ts-expect-error Its types are not among the dependencies.
import { renderToStaticMarkup } from 'react-dom/server';
import { useGame } from './game/store';

/** What the fake router does, and what the screen did to it. */
const fake = { platform: 'web', path: (): string | undefined => '/practice', ready: true, move: () => {}, brokenButtons: false };
let done: string[] = [];
let buttons: (() => void)[] = [];
let shared = '';

const Box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
mock.module('react-native', () => ({
  Platform: {
    get OS() {
      return fake.platform;
    },
    select: (of: { web?: unknown }) => (fake.platform === 'web' ? of.web : undefined),
    Version: 1,
  },
  Linking: {
    openURL: async (url: string) => {
      shared = url;
    },
  },
  ScrollView: Box,
  View: Box,
  Text: ({ children, onPress }: { children?: React.ReactNode; onPress?: () => void }) => {
    if (onPress) buttons.push(onPress);
    return React.createElement('span', null, children);
  },
}));
mock.module('@/components/ui/button', () => ({
  Button: ({ children, onPress, role }: { children?: React.ReactNode; onPress: () => void; role?: string }) => {
    if (fake.brokenButtons) throw new Error('no styles');
    buttons.push(onPress);
    return React.createElement('button', { role }, children);
  },
}));
mock.module('@/components/ui/icon', () => ({ Icon: () => null }));
mock.module('@/components/ui/text', () => ({ Text: Box }));
mock.module('lucide-react-native', () => ({ TriangleAlert: () => null }));
mock.module('expo-clipboard', () => ({ setStringAsync: async () => true }));
mock.module('expo-router', () => {
  const move = (name: string) => (to: string) => {
    done.push(`${name} ${to}`);
    fake.move();
  };
  return {
    usePathname: () => fake.path(),
    useNavigationContainerRef: () => ({ isReady: () => fake.ready }),
    router: { dismissTo: move('dismissTo'), replace: move('replace') },
  };
});
const { AppErrorBoundary, PlainFallback, ReviewErrorBoundary, ScreenErrorBoundary } = await import('@/components/common/error-view');
const { markOnboarded } = await import('@/components/tutorial/leave-tutorial');

const HOME = 1;
const REPORT = 3;
const retry = async () => void done.push('retry');
const fail = () => {
  throw new Error('no router');
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function draw(Boundary: typeof ScreenErrorBoundary, props: { onLeave?: () => void } = {}): string {
  buttons = [];
  return renderToStaticMarkup(React.createElement(Boundary, { error: new Error('x'), retry, ...props }));
}

beforeEach(() => {
  Object.assign(fake, { platform: 'web', path: () => '/practice', ready: true, move: () => {}, brokenButtons: false });
  done = [];
  Object.assign(globalThis, { window: { location: { assign: (to: string) => done.push(`load ${to}`) } } });
});
afterEach(() => void Reflect.deleteProperty(globalThis, 'window'));

describe('the error screens', () => {
  it('reports the address it broke at', () => {
    draw(ScreenErrorBoundary);
    buttons[REPORT]();
    expect(new URL(shared).searchParams.get('body')).toContain('Route: /practice');
  });

  it('have no link without an address, which Enter would not open on web', () => {
    for (const Boundary of [ScreenErrorBoundary, ReviewErrorBoundary, AppErrorBoundary]) expect(draw(Boundary)).not.toContain('role="link"');
  });

  it.each([
    ['throws', fail],
    ['has no address', () => undefined],
  ])('still show and report when the router %s', (_, path) => {
    fake.path = path;
    for (const Boundary of [ScreenErrorBoundary, ReviewErrorBoundary, AppErrorBoundary]) {
      expect(draw(Boundary)).toContain('Try again');
      buttons[REPORT]();
      expect(new URL(shared).searchParams.get('body')).toContain('Route: unknown');
    }
  });

  it('moves to the queue, and clears the error once the move had its turn', async () => {
    draw(ScreenErrorBoundary);
    buttons[HOME]();
    expect(done).toEqual(['dismissTo /']);
    await settle();
    expect(done).toEqual(['dismissTo /', 'retry']);
  });

  it.each(['web', 'ios'])('never asks a router that is not ready to move, on %s', async (platform) => {
    fake.platform = platform;
    fake.ready = false;
    for (const Boundary of [ScreenErrorBoundary, ReviewErrorBoundary, AppErrorBoundary]) {
      done = [];
      draw(Boundary);
      buttons[HOME]();
      await settle();
      expect(done).toEqual([platform === 'web' ? 'load /' : 'retry']);
    }
  });

  it('finds another way when the move itself fails', async () => {
    fake.move = fail;
    draw(ScreenErrorBoundary);
    buttons[HOME]();
    await settle();
    expect(done).toEqual(['dismissTo /', 'load /']);
  });

  it('lets a new player past a broken introduction, before the queue decides where they belong', async () => {
    useGame.setState((s) => ({ settings: { ...s.settings, onboarded: false } }));
    let seen: boolean | undefined;
    fake.move = () => {
      seen = useGame.getState().settings.onboarded;
    };
    draw(ScreenErrorBoundary, { onLeave: markOnboarded });
    buttons[HOME]();
    expect(seen).toBe(true);
    // The button also retries a moment later. Waited for here, or it would land in the next test.
    await settle();
    useGame.setState((s) => ({ settings: { ...s.settings, onboarded: false } }));
  });
});

describe('PlainFallback', () => {
  it('offers a way to try again without any styled component', () => {
    buttons = [];
    const fallback = new PlainFallback({ retry, children: null });
    fallback.state = PlainFallback.getDerivedStateFromError();
    expect(renderToStaticMarkup(fallback.render())).toContain('try again');
    buttons[0]();
    expect(done).toEqual(['retry']);
  });
});
