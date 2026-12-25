/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { FILTER_MENU_EDGE_GAP, filterMenuMaxHeight } from './filter-layout';

describe('filterMenuMaxHeight (boundaries and properties)', () => {
  it('defaults top and bottom insets to 0', () => {
    expect(filterMenuMaxHeight(600)).toBe(filterMenuMaxHeight(600, 0, 0));
  });

  it('caps the option list at 360pt on tall screens regardless of extra height', () => {
    expect(filterMenuMaxHeight(736, 0, 0)).toBe(360);
    expect(filterMenuMaxHeight(900, 0, 0)).toBe(360);
    expect(filterMenuMaxHeight(2000, 50, 34)).toBe(360);
  });

  it('switches cleanly across the 0, header-reserve, half-usable, and 360pt cap regimes', () => {
    // usable = height - 16; at height <= 88, usable <= 72 -> limit = 0
    expect(filterMenuMaxHeight(88, 0, 0)).toBe(0);
    expect(filterMenuMaxHeight(89, 0, 0)).toBe(1);

    // Below usable = 144 (height = 160), header reserve (usable - 72) is tighter than half of usable.
    expect(filterMenuMaxHeight(159, 0, 0)).toBe(71);
    expect(filterMenuMaxHeight(160, 0, 0)).toBe(72);

    // Above usable = 144 up to usable = 720 (height = 736), floor(usable * 0.5) is the bound.
    expect(filterMenuMaxHeight(161, 0, 0)).toBe(72);
    expect(filterMenuMaxHeight(162, 0, 0)).toBe(73);
    expect(filterMenuMaxHeight(735, 0, 0)).toBe(359);
    expect(filterMenuMaxHeight(736, 0, 0)).toBe(360);
    expect(filterMenuMaxHeight(737, 0, 0)).toBe(360);
  });

  it('property: always returns an integer in [0, 360] that respects safe area and monotonicity', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3000 }),
        fc.integer({ min: 0, max: 120 }),
        fc.integer({ min: 0, max: 120 }),
        (height, top, bottom) => {
          const maxH = filterMenuMaxHeight(height, top, bottom);
          const usable = Math.max(0, height - top - bottom - FILTER_MENU_EDGE_GAP * 2);

          expect(Number.isInteger(maxH)).toBe(true);
          expect(maxH).toBeGreaterThanOrEqual(0);
          expect(maxH).toBeLessThanOrEqual(360);
          expect(maxH).toBeLessThanOrEqual(Math.floor(usable * 0.5));
          if (usable >= 72) {
            expect(maxH + 72).toBeLessThanOrEqual(usable);
          } else {
            expect(maxH).toBe(0);
          }

          // Taller viewport never shrinks the menu; larger insets never grow it.
          expect(filterMenuMaxHeight(height + 20, top, bottom)).toBeGreaterThanOrEqual(maxH);
          expect(filterMenuMaxHeight(height, top + 10, bottom)).toBeLessThanOrEqual(maxH);
          expect(filterMenuMaxHeight(height, top, bottom + 10)).toBeLessThanOrEqual(maxH);
        },
      ),
      { numRuns: 200, seed: 7308 },
    );
  });
});
