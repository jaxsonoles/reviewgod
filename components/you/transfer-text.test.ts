/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import type { SaveProblem } from '@/lib/game/save-status';
import { exportNote, importQuestion } from './transfer-text';

const NOT_LOADED: SaveProblem[] = ['unreadable', 'corrupt'];
const LOADED: (SaveProblem | null)[] = [null, 'write', 'outdated'];

describe('export and import wording', () => {
  it('says nothing after an export when the save is loaded', () => {
    for (const problem of LOADED) expect(exportNote(problem, 12)).toBe('');
  });

  it('warns after an export that the file may be missing reviews when the save could not be loaded', () => {
    for (const problem of NOT_LOADED) {
      expect(exportNote(problem, 0)).toBe(
        'Exported 0 reviews. Your saved progress could not be loaded, so this file may be missing reviews.',
      );
      expect(exportNote(problem, 1)).toStartWith('Exported 1 review.');
    }
  });

  it('counts the reviews on the device in the import question when the save is loaded', () => {
    for (const problem of LOADED) {
      expect(importQuestion(problem, 3, 1)).toBe(
        'The export has 3 reviews. It replaces the 1 review on this device, and your settings. It cannot be undone.',
      );
    }
  });

  it('does not claim to replace 0 reviews when the save could not be loaded', () => {
    for (const problem of NOT_LOADED) {
      const question = importQuestion(problem, 3, 0);
      expect(question).toBe(
        'The export has 3 reviews. It replaces your saved progress, which could not be loaded, and your settings. It cannot be undone.',
      );
      expect(question).not.toContain('0 reviews');
    }
  });
});
