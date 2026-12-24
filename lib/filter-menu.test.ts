/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { FILTER_MENU_EDGE_GAP, filterMenuMaxHeight } from '../components/practice/filter-layout';
import { CASES } from './game/cases';

describe('filterMenuMaxHeight', () => {
  it('fits the open menu inside the safe area on small web and phone screens', () => {
    const viewports = [
      { name: '320x568 web', height: 568, top: 0, bottom: 0 },
      { name: '375x667 phone', height: 667, top: 20, bottom: 0 },
      { name: '390x844 phone', height: 844, top: 47, bottom: 34 },
      { name: '568x320 landscape', height: 320, top: 0, bottom: 21 },
      { name: '1440x900 desktop', height: 900, top: 0, bottom: 0 },
    ];

    for (const v of viewports) {
      const maxH = filterMenuMaxHeight(v.height, v.top, v.bottom);
      const usable = v.height - v.top - v.bottom - FILTER_MENU_EDGE_GAP * 2;
      expect(maxH).toBeGreaterThan(0);
      // Leave room for the menu label, separator, and borders inside the safe area.
      expect(maxH + 72).toBeLessThanOrEqual(usable);
    }
  });

  it('forces scrolling for the real repository list on a 667pt phone and 568px web viewport', () => {
    const repoCount = new Set(CASES.map((c) => c.repo)).size + 1;
    const minListHeight = repoCount * 44;
    expect(filterMenuMaxHeight(568, 0, 0)).toBeLessThan(minListHeight);
    expect(filterMenuMaxHeight(667, 20, 0)).toBeLessThan(minListHeight);
  });

  it('never returns a negative height for degenerate viewports', () => {
    expect(filterMenuMaxHeight(0, 0, 0)).toBe(0);
    expect(filterMenuMaxHeight(100, 47, 34)).toBe(0);
  });
});
