import { mock } from 'bun:test';
import type { LucideIcon } from 'lucide-react-native';

/** Shared mutable Platform state for unit tests of pure logic that imports `react-native`. */
export const mockPlatform: { OS: string; Version: string | number } = {
  OS: 'web',
  Version: 1,
};

export function resetPlatformMock(): void {
  mockPlatform.OS = 'web';
  mockPlatform.Version = 1;
}

export function mockReactNative(): void {
  mock.module('react-native', () => ({
    Platform: {
      get OS() {
        return mockPlatform.OS;
      },
      get Version() {
        return mockPlatform.Version;
      },
      select: (of: Record<string, unknown>) => of[mockPlatform.OS] ?? of.default,
    },
    AppState: {
      addEventListener: () => ({ remove: () => {} }),
    },
  }));
}

function makeIcon(name: string): LucideIcon {
  const fn = () => null;
  Object.defineProperty(fn, 'name', { value: name });
  return fn as unknown as LucideIcon;
}

/** Distinct stub icon components covering every `lucide-react-native` import used in pure component modules. */
export const LUCIDE_ICONS = {
  BellRing: makeIcon('BellRing'),
  CircleCheck: makeIcon('CircleCheck'),
  CircleDashed: makeIcon('CircleDashed'),
  CircleUserRound: makeIcon('CircleUserRound'),
  Clock: makeIcon('Clock'),
  Crosshair: makeIcon('Crosshair'),
  GitMerge: makeIcon('GitMerge'),
  History: makeIcon('History'),
  Inbox: makeIcon('Inbox'),
  Library: makeIcon('Library'),
  MessageSquareDashed: makeIcon('MessageSquareDashed'),
  OctagonAlert: makeIcon('OctagonAlert'),
  ShieldCheck: makeIcon('ShieldCheck'),
  Siren: makeIcon('Siren'),
  TriangleAlert: makeIcon('TriangleAlert'),
  Undo2: makeIcon('Undo2'),
  Wrench: makeIcon('Wrench'),
};

export function mockLucideIcons(): void {
  mock.module('lucide-react-native', () => ({ ...LUCIDE_ICONS }));
}

export interface RouterCall {
  method: 'push' | 'replace' | 'dismissTo';
  target: unknown;
}

export const routerCalls: RouterCall[] = [];

export function resetRouterCalls(): void {
  routerCalls.length = 0;
}

export function mockExpoRouter(): void {
  mock.module('expo-router', () => ({
    router: {
      push: (target: unknown) => {
        routerCalls.push({ method: 'push', target });
      },
      replace: (target: unknown) => {
        routerCalls.push({ method: 'replace', target });
      },
      dismissTo: (target: unknown) => {
        routerCalls.push({ method: 'dismissTo', target });
      },
    },
  }));
}
