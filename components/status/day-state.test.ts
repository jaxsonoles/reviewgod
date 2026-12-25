/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import type { DayStatus } from '@/lib/game/stats';
import { LUCIDE_ICONS, mockLucideIcons } from '../test-mocks';

mockLucideIcons();
const { DAY_STATE, headline } = await import('./day-state');

const ALL_STATES: DayStatus['state'][] = ['ok', 'degraded', 'down', 'partial', 'none'];

describe('DAY_STATE', () => {
  it('defines labels, style classes, and a distinct icon for every day status state', () => {
    const icons = new Set<unknown>();
    for (const state of ALL_STATES) {
      const meta = DAY_STATE[state];
      expect(meta).toBeDefined();
      expect(meta.label.trim().length).toBeGreaterThan(0);
      expect([meta.bar.frame, ...meta.bar.fill].filter(Boolean).length).toBeGreaterThan(0);
      expect(meta.text.trim().length).toBeGreaterThan(0);
      expect(typeof meta.icon).toBe('function');
      icons.add(meta.icon);
    }
    expect(icons.size).toBe(ALL_STATES.length);

    expect(DAY_STATE.ok.icon).toBe(LUCIDE_ICONS.CircleCheck);
    expect(DAY_STATE.degraded.icon).toBe(LUCIDE_ICONS.TriangleAlert);
    expect(DAY_STATE.down.icon).toBe(LUCIDE_ICONS.OctagonAlert);
    expect(DAY_STATE.partial.icon).toBe(LUCIDE_ICONS.Clock);
    expect(DAY_STATE.none.icon).toBe(LUCIDE_ICONS.CircleDashed);
  });
});

describe('headline', () => {
  it('returns the status-page headline for each day state and falls back cleanly for none or undefined', () => {
    const day = (state: DayStatus['state']): DayStatus => ({ day: '2026-12-16', state, good: 0, total: 5 });

    expect(headline(day('ok'))).toBe('All systems operational');
    expect(headline(day('degraded'))).toBe('Degraded performance');
    expect(headline(day('down'))).toBe('Major incident today');
    expect(headline(day('partial'))).toBe('Shift in progress');
    expect(headline(day('none'))).toBe('Waiting for today’s shift');
    expect(headline(undefined)).toBe('Waiting for today’s shift');
  });
});
