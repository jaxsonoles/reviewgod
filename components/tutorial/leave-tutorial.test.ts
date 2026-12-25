/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { StateStorage } from 'zustand/middleware';
import { createSafePersistStorage, useGame } from '@/lib/game/store';
import { mockExpoRouter, resetRouterCalls, routerCalls } from '../test-mocks';

mockExpoRouter();
const { leaveTutorial, markOnboarded } = await import('./leave-tutorial');

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('markOnboarded and leaveTutorial', () => {
  const saved = new Map<string, string>();
  const storage: StateStorage = {
    getItem: (name) => saved.get(name) ?? null,
    setItem: (name, value) => void saved.set(name, value),
    removeItem: (name) => void saved.delete(name),
  };

  beforeEach(() => {
    saved.clear();
    resetRouterCalls();
    useGame.persist.setOptions({ storage: createSafePersistStorage(storage) });
    useGame.setState((s) => ({
      settings: { ...s.settings, onboarded: false },
    }));
  });

  afterEach(async () => {
    resetRouterCalls();
    useGame.setState((s) => ({
      settings: { ...s.settings, onboarded: false },
    }));
    await settle();
    useGame.persist.setOptions({ storage: createSafePersistStorage() });
  });

  it('markOnboarded flips settings.onboarded to true without navigating', () => {
    expect(useGame.getState().settings.onboarded).toBe(false);
    markOnboarded();
    expect(useGame.getState().settings.onboarded).toBe(true);
    expect(routerCalls).toEqual([]);
  });

  it('leaveTutorial marks a new player onboarded and replaces the route with the queue', () => {
    expect(useGame.getState().settings.onboarded).toBe(false);

    leaveTutorial();

    expect(useGame.getState().settings.onboarded).toBe(true);
    expect(routerCalls).toEqual([{ method: 'replace', target: '/' }]);
  });

  it('leaveTutorial dismisses back to /you when an already-onboarded player replays the tutorial', () => {
    useGame.setState((s) => ({ settings: { ...s.settings, onboarded: true } }));

    leaveTutorial();

    expect(useGame.getState().settings.onboarded).toBe(true);
    expect(routerCalls).toEqual([{ method: 'dismissTo', target: '/you' }]);
  });
});
