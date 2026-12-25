/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { CHAR_WIDTH, CODE_FONT_SIZE, MAX_WRAP_INDENT_SHARE, wrappedIndentWidth } from './indent';

describe('wrappedIndentWidth (edge cases and properties)', () => {
  it('exports consistent character width and cap constants', () => {
    expect(CHAR_WIDTH).toBeCloseTo(CODE_FONT_SIZE * 0.6, 10);
    expect(MAX_WRAP_INDENT_SHARE).toBeGreaterThan(0);
    expect(MAX_WRAP_INDENT_SHARE).toBeLessThan(0.5);
  });

  it('returns 0 for NaN or -Infinity indent and availableWidth', () => {
    expect(wrappedIndentWidth(Number.NaN, 1, 240)).toBe(0);
    expect(wrappedIndentWidth(Number.NEGATIVE_INFINITY, 1, 240)).toBe(0);
    expect(wrappedIndentWidth(8, 1, Number.NaN)).toBe(0);
    expect(wrappedIndentWidth(8, 1, Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it('clamps sub-1x, zero, negative, and non-finite fontScale to 1x', () => {
    const baseline = wrappedIndentWidth(8, 1, 240);
    for (const scale of [0.5, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(wrappedIndentWidth(8, scale, 240)).toBe(baseline);
    }
  });

  it('returns the uncapped raw width when availableWidth is Infinity', () => {
    expect(wrappedIndentWidth(4, 1, Number.POSITIVE_INFINITY)).toBeCloseTo(4 * CHAR_WIDTH, 10);
    expect(wrappedIndentWidth(4, 1.5, Number.POSITIVE_INFINITY)).toBeCloseTo(4 * CHAR_WIDTH * 1.5, 10);
  });

  it('returns the cap, not NaN, when the indent is endless', () => {
    expect(wrappedIndentWidth(Infinity, 1, 240)).toBe(240 * MAX_WRAP_INDENT_SHARE);
    expect(wrappedIndentWidth(Number.MAX_VALUE, 4, 240)).toBe(240 * MAX_WRAP_INDENT_SHARE);
    expect(wrappedIndentWidth(1e307, 1, 240)).toBe(240 * MAX_WRAP_INDENT_SHARE);
    expect(wrappedIndentWidth(Infinity, 1, Infinity)).toBe(Infinity);
  });

  it('property: for all finite positive inputs, stays strictly inside (0, min(raw, cap)) and increases with indent, fontScale, and width', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 200 }),
        fc.double({ min: 0.25, max: 4, noNaN: true }),
        fc.double({ min: 40, max: 2000, noNaN: true }),
        (indent, fontScale, availableWidth) => {
          const w = wrappedIndentWidth(indent, fontScale, availableWidth);
          const effectiveScale = fontScale > 1 ? fontScale : 1;
          const raw = indent * CHAR_WIDTH * effectiveScale;
          const cap = availableWidth * MAX_WRAP_INDENT_SHARE;

          expect(w).toBeGreaterThan(0);
          expect(w).toBeLessThan(cap);
          expect(w).toBeLessThan(raw);

          // Deeper indent always indents strictly further.
          expect(wrappedIndentWidth(indent + 1, fontScale, availableWidth)).toBeGreaterThan(w);
          // Larger font scale above 1 never shrinks the spacer.
          expect(wrappedIndentWidth(indent, effectiveScale + 0.5, availableWidth)).toBeGreaterThan(w);
          // Wider available width relaxes the compression toward the raw width.
          expect(wrappedIndentWidth(indent, fontScale, availableWidth + 50)).toBeGreaterThan(w);
        },
      ),
      { numRuns: 200, seed: 7304 },
    );
  });
});
