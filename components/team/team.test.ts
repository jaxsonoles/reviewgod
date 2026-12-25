/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { CASES } from '@/lib/game/cases';
import type { Verdict } from '@/lib/game/scoring';
import { hintGiver, REACTIONS, reactionFor, TEAM, TEAM_ORDER, type TeammateId } from './team';

const ALL_VERDICTS: Verdict[] = ['caught', 'close', 'wrong-line', 'got-through', 'clean-approve', 'false-alarm'];

describe('TEAM, TEAM_ORDER, and REACTIONS', () => {
  it('defines consistent metadata for every teammate in TEAM_ORDER', () => {
    expect(TEAM_ORDER).toEqual(['priya', 'marcus', 'lena']);
    for (const id of TEAM_ORDER) {
      const member = TEAM[id];
      expect(member.id).toBe(id);
      expect(member.name.trim().length).toBeGreaterThan(0);
      expect(member.role.trim().length).toBeGreaterThan(0);
      const expectedInitials = member.name
        .split(' ')
        .map((w) => w[0])
        .join('');
      expect(member.initials).toBe(expectedInitials);
    }
  });

  it('gives every verdict non-empty reaction lines covering all teammates', () => {
    for (const verdict of ALL_VERDICTS) {
      const lines = REACTIONS[verdict];
      expect(lines.length).toBeGreaterThanOrEqual(TEAM_ORDER.length);
      const speakers = new Set<TeammateId>();
      for (const [id, text] of lines) {
        expect(TEAM[id]).toBeDefined();
        expect(text.trim().length).toBeGreaterThan(0);
        speakers.add(id);
      }
      expect(speakers).toEqual(new Set(TEAM_ORDER));
    }
  });
});

describe('hintGiver', () => {
  it('always returns the same teammate for the same case id, including empty and unusual strings', () => {
    for (const id of ['', 'a', 'sklearn-gridsearch-predict-proba', '🚀/case:123', 'x'.repeat(500)]) {
      const first = hintGiver(id);
      expect(TEAM[first.id]).toBe(first);
      expect(hintGiver(id)).toBe(first);
    }
  });

  it('distributes real case ids across all three teammates without a lopsided skew', () => {
    const counts = new Map<TeammateId, number>(TEAM_ORDER.map((id) => [id, 0]));
    for (const c of CASES) {
      const giver = hintGiver(c.id);
      counts.set(giver.id, (counts.get(giver.id) ?? 0) + 1);
    }

    const total = CASES.length;
    expect(total).toBeGreaterThanOrEqual(30);
    for (const id of TEAM_ORDER) {
      const share = (counts.get(id) ?? 0) / total;
      // Uniform share across 3 teammates is ~33.3%; flag anything badly lopsided.
      expect(share, `${id} got ${counts.get(id)}/${total}`).toBeGreaterThan(0.15);
      expect(share, `${id} got ${counts.get(id)}/${total}`).toBeLessThan(0.55);
    }
  });
});

describe('reactionFor', () => {
  it('returns the exact same teammate and line for a given verdict and seed', () => {
    for (const verdict of ALL_VERDICTS) {
      for (const seed of ['', '2026-12-16:case-1', 'case-2:1700000000']) {
        const a = reactionFor(verdict, seed);
        const b = reactionFor(verdict, seed);
        expect(a).toEqual(b);
        expect(REACTIONS[verdict].some(([id, text]) => id === a.who.id && text === a.text)).toBe(true);
      }
    }
  });

  it('spreads reactions across all teammates for every verdict', () => {
    // Made-up seeds in the form the outcome screen uses, `caseId:at`. Fixed, so that adding or removing a
    // case cannot turn this test red.
    const seeds = Array.from({ length: 400 }, (_, i) => `case-${i % 80}:${1_700_000_000_000 + i * 86_400_000}`);
    for (const verdict of ALL_VERDICTS) {
      const counts = new Map<TeammateId, number>(TEAM_ORDER.map((id) => [id, 0]));
      for (const seed of seeds) {
        const { who } = reactionFor(verdict, seed);
        counts.set(who.id, (counts.get(who.id) ?? 0) + 1);
      }
      const total = seeds.length;
      for (const id of TEAM_ORDER) {
        const share = (counts.get(id) ?? 0) / total;
        expect(share, `${verdict}/${id} got ${counts.get(id)}/${total}`).toBeGreaterThan(0.1);
        expect(share, `${verdict}/${id} got ${counts.get(id)}/${total}`).toBeLessThan(0.6);
      }
    }
  });

  it('property: hintGiver and reactionFor are deterministic and valid for any string input', async () => {
    const verdictArb = fc.constantFrom<Verdict>(...ALL_VERDICTS);
    await fc.assert(
      fc.property(verdictArb, fc.string({ maxLength: 80 }), (verdict, seed) => {
        const g1 = hintGiver(seed);
        const g2 = hintGiver(seed);
        expect(g1).toBe(g2);
        expect(TEAM[g1.id]).toBe(g1);

        const r1 = reactionFor(verdict, seed);
        const r2 = reactionFor(verdict, seed);
        expect(r1).toEqual(r2);
        expect(TEAM[r1.who.id]).toBe(r1.who);
        expect(REACTIONS[verdict].some(([id, text]) => id === r1.who.id && text === r1.text)).toBe(true);
      }),
      { numRuns: 200, seed: 7307 },
    );
  });
});
