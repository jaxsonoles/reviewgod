/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { isGood, type Verdict } from '@/lib/game/scoring';
import type { Difficulty } from '@/lib/game/types';
import { LUCIDE_ICONS, mockLucideIcons } from '../test-mocks';

mockLucideIcons();
const { DIFFICULTY_LABEL, TONE_BG, TONE_FILL, TONE_TEXT, VERDICT } = await import('./verdict-meta');

const ALL_VERDICTS: Verdict[] = ['caught', 'close', 'wrong-line', 'got-through', 'clean-approve', 'false-alarm'];
const ALL_TONES = ['good', 'warn', 'bad'] as const;

describe('VERDICT', () => {
  it('defines complete metadata and a distinct icon for every verdict', () => {
    const icons = new Set<unknown>();
    for (const v of ALL_VERDICTS) {
      const meta = VERDICT[v];
      expect(meta).toBeDefined();
      expect(ALL_TONES).toContain(meta.tone);
      expect(meta.label.trim().length).toBeGreaterThan(0);
      expect(meta.title.trim().length).toBeGreaterThan(0);
      expect(meta.line.trim().length).toBeGreaterThan(0);
      expect(typeof meta.icon).toBe('function');
      icons.add(meta.icon);
    }
    expect(icons.size).toBe(ALL_VERDICTS.length);
  });

  it('agrees with isGood() on which verdicts are good, warn, and bad', () => {
    for (const v of ALL_VERDICTS) {
      if (isGood(v)) {
        expect(VERDICT[v].tone).toBe('good');
      } else {
        expect(VERDICT[v].tone).not.toBe('good');
      }
    }
    expect(VERDICT['wrong-line'].tone).toBe('warn');
    expect(VERDICT['got-through'].tone).toBe('bad');
    expect(VERDICT['false-alarm'].tone).toBe('bad');
  });

  it('assigns the expected icon to each verdict', () => {
    expect(VERDICT.caught.icon).toBe(LUCIDE_ICONS.ShieldCheck);
    expect(VERDICT.close.icon).toBe(LUCIDE_ICONS.Crosshair);
    expect(VERDICT['wrong-line'].icon).toBe(LUCIDE_ICONS.MessageSquareDashed);
    expect(VERDICT['got-through'].icon).toBe(LUCIDE_ICONS.Siren);
    expect(VERDICT['clean-approve'].icon).toBe(LUCIDE_ICONS.CircleCheck);
    expect(VERDICT['false-alarm'].icon).toBe(LUCIDE_ICONS.BellRing);
  });
});

describe('tone style maps and DIFFICULTY_LABEL', () => {
  it('provides non-empty distinct Tailwind classes for every tone', () => {
    for (const map of [TONE_TEXT, TONE_BG, TONE_FILL]) {
      const values = ALL_TONES.map((t) => map[t]);
      expect(values.every((v) => typeof v === 'string' && v.length > 0)).toBe(true);
      expect(new Set(values).size).toBe(ALL_TONES.length);
    }
  });

  it('maps every difficulty tier 1..3 to Easy, Medium, and Hard', () => {
    const tiers: Difficulty[] = [1, 2, 3];
    expect(tiers.map((d) => DIFFICULTY_LABEL[d])).toEqual(['Easy', 'Medium', 'Hard']);
  });
});
