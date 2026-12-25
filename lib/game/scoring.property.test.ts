/// <reference types="bun" />
import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import * as fc from 'fast-check';
import { ANSWER, difficulty, makeCase, NEAR, runs } from './fixtures/arbitraries';
import { isGood, judge, points, type Decision, type Verdict } from './scoring';
import type { GameCase, LineRef } from './types';

// Property tests run many cases each. On a busy machine one can pass Bun's default of 5 seconds without
// anything being wrong.
setDefaultTimeout(30_000);

const line: fc.Arbitrary<LineRef> = fc.record({
  path: fc.constantFrom('a.py', 'b.py', ''),
  side: fc.constantFrom('new' as const, 'old' as const),
  line: fc.integer({ min: 0, max: 12 }),
});
const decision: fc.Arbitrary<Decision> = fc.oneof(
  fc.constant<Decision>({ type: 'approve' }),
  line.map((at): Decision => ({ type: 'request-changes', at })),
);
const anyCase: fc.Arbitrary<GameCase> = fc
  .record({ kind: fc.constantFrom('bug' as const, 'clean' as const), difficulty, answer: fc.array(line, { minLength: 1, maxLength: 4 }), near: fc.array(line, { maxLength: 5 }) })
  .map(({ kind, ...rest }) => makeCase('case', kind, kind === 'bug' ? rest : { difficulty: rest.difficulty }));
const help = fc.record({ hintUsed: fc.boolean(), diagnosisCorrect: fc.constantFrom(true, false, null) });

/** The best a player can do on a case: right at once, alone, and with the right diagnosis if there is one. */
const best = (c: GameCase) =>
  points(c, c.kind === 'clean' ? 'clean-approve' : 'caught', { hintUsed: false, diagnosisCorrect: c.kind === 'clean' ? null : true });

describe('the points for any decision on any case', () => {
  it('are a whole number from zero to what a perfect review of that case earns, and never above 250', async () => {
    await fc.assert(
      fc.property(anyCase, decision, help, (c, d, o) => {
        const got = points(c, judge(c, d), o);
        expect(Number.isInteger(got)).toBe(true);
        expect(got).toBeGreaterThanOrEqual(0);
        expect(got).toBeLessThanOrEqual(best(c));
        expect(best(c)).toBeLessThanOrEqual(250);
      }),
      runs(300),
    );
  });

  it('are never raised by a hint, and always lowered by one on a review that went well', async () => {
    await fc.assert(
      fc.property(anyCase, decision, help, (c, d, o) => {
        const verdict = judge(c, d);
        const alone = points(c, verdict, { ...o, hintUsed: false });
        const helped = points(c, verdict, { ...o, hintUsed: true });
        expect(helped).toBeLessThanOrEqual(alone);
        if (isGood(verdict)) expect(helped).toBeLessThan(alone);
      }),
      runs(300),
    );
  });

  it('are never lowered by a right diagnosis, nor changed by a wrong one', async () => {
    await fc.assert(
      fc.property(anyCase, decision, help, (c, d, o) => {
        const verdict = judge(c, d);
        const skipped = points(c, verdict, { ...o, diagnosisCorrect: null });
        expect(points(c, verdict, { ...o, diagnosisCorrect: true })).toBeGreaterThanOrEqual(skipped);
        expect(points(c, verdict, { ...o, diagnosisCorrect: false })).toBe(skipped);
      }),
      runs(300),
    );
  });

  it('are higher for any catch than for any miss on the same case, whatever help was used', async () => {
    await fc.assert(
      fc.property(difficulty, help, help, (level, hitHelp, missHelp) => {
        const bug = makeCase('case', 'bug', { difficulty: level });
        const exact = points(bug, judge(bug, { type: 'request-changes', at: ANSWER }), hitHelp);
        const near = points(bug, judge(bug, { type: 'request-changes', at: NEAR }), hitHelp);
        const wrongLine = points(bug, judge(bug, { type: 'request-changes', at: { ...ANSWER, line: 500 } }), missHelp);
        const approved = points(bug, judge(bug, { type: 'approve' }), missHelp);
        expect(exact).toBeGreaterThan(near);
        expect(near).toBeGreaterThan(wrongLine);
        expect(wrongLine).toBeGreaterThan(approved);
        expect(approved).toBe(0);
      }),
      runs(60),
    );
  });

  it('are never lower on a harder case', async () => {
    await fc.assert(
      fc.property(anyCase, decision, help, (c, d, o) => {
        const verdict = judge(c, d);
        const [easy, medium, hard] = ([1, 2, 3] as const).map((level) => points({ ...c, difficulty: level }, verdict, o));
        expect(easy).toBeLessThanOrEqual(medium);
        expect(medium).toBeLessThanOrEqual(hard);
      }),
      runs(200),
    );
  });
});

describe('the verdict on any decision', () => {
  it('goes well only for approving a clean case or tapping an answer or near line of a bug', async () => {
    await fc.assert(
      fc.property(anyCase, decision, (c, d) => {
        const verdict = judge(c, d);
        const on = (refs: LineRef[]) =>
          d.type === 'request-changes' && refs.some((r) => r.path === d.at.path && r.side === d.at.side && r.line === d.at.line);
        const allowed: Verdict[] = c.kind === 'clean' ? ['clean-approve', 'false-alarm'] : ['caught', 'close', 'wrong-line', 'got-through'];
        expect(allowed).toContain(verdict);
        expect(isGood(verdict)).toBe(c.kind === 'clean' ? d.type === 'approve' : on(c.answer) || on(c.near));
        expect(verdict === 'caught').toBe(on(c.answer));
      }),
      runs(400),
    );
  });
});
