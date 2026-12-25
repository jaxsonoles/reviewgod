/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { LUCIDE_ICONS, mockLucideIcons } from '../test-mocks';

mockLucideIcons();
const { isActive, NAV_ITEMS } = await import('./nav-items');

describe('NAV_ITEMS', () => {
  it('defines the four primary tabs with distinct hrefs, labels, and icons', () => {
    expect(NAV_ITEMS.map((item) => item.href)).toEqual(['/', '/practice', '/postmortems', '/you']);
    expect(NAV_ITEMS.map((item) => item.label)).toEqual(['Queue', 'Practice', 'Post-mortems', 'You']);
    expect(NAV_ITEMS.map((item) => item.icon)).toEqual([
      LUCIDE_ICONS.Inbox,
      LUCIDE_ICONS.Library,
      LUCIDE_ICONS.History,
      LUCIDE_ICONS.CircleUserRound,
    ]);
  });
});

describe('isActive', () => {
  it('matches the Queue tab ("/") only on the exact root pathname', () => {
    expect(isActive('/', '/')).toBe(true);
    expect(isActive('/practice', '/')).toBe(false);
    expect(isActive('/postmortems', '/')).toBe(false);
    expect(isActive('/you', '/')).toBe(false);
    expect(isActive('/review/case-1', '/')).toBe(false);
    expect(isActive('', '/')).toBe(false);
  });

  it('matches non-root tabs on exact paths and nested child paths', () => {
    expect(isActive('/practice', '/practice')).toBe(true);
    expect(isActive('/practice/filter', '/practice')).toBe(true);
    expect(isActive('/postmortems', '/postmortems')).toBe(true);
    expect(isActive('/postmortems/123', '/postmortems')).toBe(true);
    expect(isActive('/you', '/you')).toBe(true);
    expect(isActive('/you/licenses', '/you')).toBe(true);
  });

  it('activates exactly one tab for each top-level tab route and none for non-tab routes', () => {
    for (const item of NAV_ITEMS) {
      const active = NAV_ITEMS.filter((n) => isActive(item.href, n.href));
      expect(active.map((n) => n.href)).toEqual([item.href]);
    }

    for (const route of ['/review/case-1', '/tutorial', '/about', '/licenses', '/privacy']) {
      expect(NAV_ITEMS.some((n) => isActive(route, n.href))).toBe(false);
    }
  });

  it('matches whole path segments, so a route that only starts with the same letters is not active', () => {
    expect(isActive('/youtube', '/you')).toBe(false);
    expect(isActive('/practices', '/practice')).toBe(false);
    expect(isActive('/you/settings', '/you')).toBe(true);
    expect(isActive('/practice/', '/practice')).toBe(true);
    expect(isActive('/anything', '/')).toBe(false);
  });
});
