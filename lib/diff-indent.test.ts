/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { CHAR_WIDTH, MAX_WRAP_INDENT_SHARE, wrappedIndentWidth } from '../components/diff/indent';
import { CASES, getCase } from './game/cases';
import type { GameCase } from './game/types';

function leadingColumns(line: string): number {
  const m = /^[ \t]*/.exec(line);
  return m ? m[0].replace(/\t/g, '    ').length : 0;
}

function codeWidthFor320(c: GameCase, fontScale: number): number {
  let maxLine = 0;
  for (const f of c.files) {
    for (const h of f.hunks) {
      for (const l of h.lines) maxLine = Math.max(maxLine, l.o ?? 0, l.n ?? 0);
    }
  }
  const gutterWidth = String(maxLine).length * 7.2 * Math.max(1, fontScale) + 16;
  return 320 - gutterWidth - 20 - 12;
}

describe('wrappedIndentWidth', () => {
  it('returns 0 when indent or available width is non-positive', () => {
    expect(wrappedIndentWidth(0, 1, 240)).toBe(0);
    expect(wrappedIndentWidth(-4, 1, 240)).toBe(0);
    expect(wrappedIndentWidth(12, 1, 0)).toBe(0);
    expect(wrappedIndentWidth(12, 1, -10)).toBe(0);
  });

  it('keeps every real line in content/cases.json readable on a 320px screen at 1x, 1.5x, and 2x fontScale', () => {
    const mypy = getCase('mypy-missing-stubs-cache');
    const urllib = getCase('cpython-urllib-suburi');
    expect(mypy).toBeDefined();
    expect(urllib).toBeDefined();

    let deepest = 0;
    for (const c of CASES) {
      for (const fontScale of [1, 1.5, 2]) {
        const available = codeWidthFor320(c, fontScale);
        const cap = available * MAX_WRAP_INDENT_SHARE;
        for (const f of c.files) {
          for (const h of f.hunks) {
            for (const l of h.lines) {
              if (!l.s.trim()) continue;
              const cols = leadingColumns(l.s);
              if (cols > deepest) deepest = cols;
              const spacer = wrappedIndentWidth(cols, fontScale, available);
              expect(spacer).toBeGreaterThanOrEqual(0);
              expect(spacer).toBeLessThan(cap);
              const remaining = available - spacer;
              expect(remaining).toBeGreaterThan(available * (1 - MAX_WRAP_INDENT_SHARE));
            }
          }
        }
      }
    }

    // Confirm the dataset includes the 62-column line in mypy-missing-stubs-cache.
    expect(deepest).toBeGreaterThanOrEqual(62);

    // At 1.5x on 320px, even the 62-column line still leaves double-digit characters of code.
    const availableAt15 = codeWidthFor320(mypy!, 1.5);
    const remainingChars = (availableAt15 - wrappedIndentWidth(62, 1.5, availableAt15)) / (CHAR_WIDTH * 1.5);
    expect(remainingChars).toBeGreaterThanOrEqual(10);
  });

  it('keeps deeper lines strictly wider than shallower lines across real cases at every fontScale', () => {
    for (const id of ['mypy-missing-stubs-cache', 'cpython-urllib-suburi', 'sympy-replace-equality']) {
      const c = getCase(id)!;
      const levels = new Set<number>();
      for (const f of c.files) {
        for (const h of f.hunks) {
          for (const l of h.lines) {
            if (l.s.trim()) levels.add(leadingColumns(l.s));
          }
        }
      }
      const sorted = [...levels].sort((a, b) => a - b);
      expect(sorted.length).toBeGreaterThan(3);

      for (const fontScale of [1, 1.5, 2]) {
        const available = codeWidthFor320(c, fontScale);
        for (let i = 1; i < sorted.length; i++) {
          const prev = wrappedIndentWidth(sorted[i - 1], fontScale, available);
          const next = wrappedIndentWidth(sorted[i], fontScale, available);
          expect(next).toBeGreaterThan(prev);
        }
      }
    }
  });
});
