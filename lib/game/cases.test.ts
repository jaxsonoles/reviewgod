/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { changeNumber } from '@/components/game/change-number';
import { CASES, CATEGORY_LABELS, getCase } from './cases';
import type { Review } from './stats';
import type { Category, GameCase, LineRef } from './types';

const ALL_CATEGORIES: Category[] = [
  'none-handling',
  'edge-case',
  'wrong-condition',
  'type-mismatch',
  'state-mutation',
  'error-handling',
  'api-contract',
  'concurrency',
  'performance',
  'encoding-parsing',
];

function lineExists(c: GameCase, ref: LineRef): boolean {
  const file = c.files.find((f) => f.path === ref.path);
  if (!file) return false;
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (ref.side === 'new' && line.n === ref.line) return true;
      if (ref.side === 'old' && line.o === ref.line) return true;
    }
  }
  return false;
}

describe('cases', () => {
  it('provides a non-empty label for every category', () => {
    expect(Object.keys(CATEGORY_LABELS).sort()).toEqual(ALL_CATEGORIES.slice().sort());
    for (const cat of ALL_CATEGORIES) {
      expect(typeof CATEGORY_LABELS[cat]).toBe('string');
      expect(CATEGORY_LABELS[cat].trim().length).toBeGreaterThan(0);
    }
  });

  it('does not tell a change without a pull request apart until it is reviewed', () => {
    const review = { verdict: 'caught' } as Review;
    expect(CASES.some((c) => !c.pr)).toBe(true);
    for (const c of CASES) {
      expect(changeNumber(c, null)).toBeNull();
      expect(changeNumber(c, review)).toBe(c.pr ? `#${c.pr.number}` : c.original.sha.slice(0, 7));
    }
  });

  it('claims nothing about today in a clean case, only about the day it was checked', async () => {
    const clean = CASES.filter((c) => c.kind === 'clean');
    expect(clean.length).toBeGreaterThan(0);
    for (const c of clean) {
      const note = await Bun.file(`${import.meta.dir}/../../content/annotations/${c.id}.json`).json();
      expect(c.happened).toBe(note.happened);
      for (const text of [c.prompt, c.hint, c.happened, c.why, c.lesson]) {
        expect(text).not.toMatch(/\b(?:today|currently|to this day)\b|\b(?:is|are) still .*\bmain branch\b/i);
      }
    }
  });

  it('returns undefined for unknown case ids', () => {
    expect(getCase('does-not-exist-xyz')).toBeUndefined();
  });

  it('has internally consistent bundled cases', () => {
    expect(CASES.length).toBeGreaterThan(0);

    const ids = new Set<string>();
    for (const c of CASES) {
      expect(c.id.length).toBeGreaterThan(0);
      expect(ids.has(c.id)).toBe(false);
      ids.add(c.id);
      expect(getCase(c.id)).toBe(c);

      expect([1, 2, 3]).toContain(c.difficulty);
      if (c.category !== null) {
        expect(CATEGORY_LABELS[c.category]).toBeDefined();
      }

      if (c.kind === 'clean') {
        expect(c.answer).toEqual([]);
      } else {
        expect(c.answer.length).toBeGreaterThan(0);
      }

      for (const ref of c.answer) {
        expect(lineExists(c, ref)).toBe(true);
      }
      for (const ref of c.near) {
        expect(lineExists(c, ref)).toBe(true);
      }

      if (c.diagnosis !== null) {
        expect(c.diagnosis.options.length).toBeGreaterThanOrEqual(2);
        expect(Number.isInteger(c.diagnosis.correct)).toBe(true);
        expect(c.diagnosis.correct).toBeGreaterThanOrEqual(0);
        expect(c.diagnosis.correct).toBeLessThan(c.diagnosis.options.length);
      }
    }
  });
});
