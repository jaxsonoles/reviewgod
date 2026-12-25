/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { CASES } from '@/lib/game/cases';
import type { DiffFile, DiffHunk, DiffLine, LineRef } from '@/lib/game/types';
import { buildModel, CONTEXT_KEEP, hunkRows, refFor, sameRef, type ModelHunk } from './diff-model';

const NO_PIN = () => false;
const EMPTY_SET: ReadonlySet<string> = new Set();

function ctx(o: number, n: number, s = `line ${n}`): DiffLine {
  return { t: 'ctx', o, n, s };
}

function add(n: number, s = `added ${n}`): DiffLine {
  return { t: 'add', o: null, n, s };
}

function del(o: number, s = `removed ${o}`): DiffLine {
  return { t: 'del', o, n: null, s };
}

function makeHunkModel(lines: DiffLine[], scope = 'def f():', path = 'a.py'): ModelHunk {
  const file: DiffFile = {
    path,
    add: lines.filter((l) => l.t === 'add').length,
    del: lines.filter((l) => l.t === 'del').length,
    hunks: [{ scope, lines }],
  };
  return buildModel([file], 'p-')[0].hunks[0];
}

describe('refFor', () => {
  it('maps removed lines to the old side and added or unchanged lines to the new side', () => {
    expect(refFor('pkg/mod.py', del(12))).toEqual({ path: 'pkg/mod.py', side: 'old', line: 12 });
    expect(refFor('pkg/mod.py', add(15))).toEqual({ path: 'pkg/mod.py', side: 'new', line: 15 });
    // Context line whose old and new line numbers differ must report the new line number.
    expect(refFor('pkg/mod.py', ctx(10, 14))).toEqual({ path: 'pkg/mod.py', side: 'new', line: 14 });
  });

  it('falls back to line 0 when a diff line is missing its side number', () => {
    expect(refFor('a.py', { t: 'del', o: null, n: 5, s: '' })).toEqual({ path: 'a.py', side: 'old', line: 0 });
    expect(refFor('a.py', { t: 'add', o: 5, n: null, s: '' })).toEqual({ path: 'a.py', side: 'new', line: 0 });
    expect(refFor('a.py', { t: 'ctx', o: 5, n: null, s: '' })).toEqual({ path: 'a.py', side: 'new', line: 0 });
  });
});

describe('sameRef', () => {
  const ref: LineRef = { path: 'a.py', side: 'new', line: 10 };

  it('returns true only when path, side, and line all match', () => {
    expect(sameRef(ref, { path: 'a.py', side: 'new', line: 10 })).toBe(true);
    expect(sameRef(ref, { path: 'b.py', side: 'new', line: 10 })).toBe(false);
    expect(sameRef(ref, { path: 'a.py', side: 'old', line: 10 })).toBe(false);
    expect(sameRef(ref, { path: 'a.py', side: 'new', line: 11 })).toBe(false);
  });

  it('returns false when either reference is null or undefined', () => {
    expect(sameRef(null, ref)).toBe(false);
    expect(sameRef(ref, null)).toBe(false);
    expect(sameRef(undefined, ref)).toBe(false);
    expect(sameRef(null, null)).toBe(false);
    expect(sameRef(undefined, undefined)).toBe(false);
  });
});

describe('buildModel', () => {
  it('assigns unique hierarchical keys scoped by prefix', () => {
    const files: DiffFile[] = [
      {
        path: 'a.py',
        add: 1,
        del: 0,
        hunks: [
          { scope: 'def a():', lines: [ctx(1, 1), add(2)] },
          { scope: 'def b():', lines: [ctx(10, 11)] },
        ],
      },
      {
        path: 'b.py',
        add: 0,
        del: 1,
        hunks: [{ scope: '', lines: [del(1)] }],
      },
    ];

    const orig = buildModel(files, 'orig-');
    const fix = buildModel(files, 'fix-');

    const collectKeys = (m: ReturnType<typeof buildModel>) => [
      ...m.map((f) => f.key),
      ...m.flatMap((f) => f.hunks.map((h) => h.key)),
      ...m.flatMap((f) => f.hunks.flatMap((h) => h.lines.map((l) => l.key))),
    ];

    const origKeys = collectKeys(orig);
    const fixKeys = collectKeys(fix);
    expect(new Set(origKeys).size).toBe(origKeys.length);
    expect(origKeys.every((k) => !fixKeys.includes(k))).toBe(true);
    expect(orig[0].key).toBe('orig-0');
    expect(orig[0].hunks[1].key).toBe('orig-0-1');
    expect(orig[0].hunks[0].lines[1].key).toBe('orig-0-0-1');
  });

  it('formats unified hunk ranges for mixed, pure-add, pure-delete, and empty hunks', () => {
    expect(makeHunkModel([ctx(10, 12), del(11), add(13), add(14), ctx(12, 15)]).range).toBe('@@ -10,3 +12,4 @@');
    expect(makeHunkModel([add(1), add(2)]).range).toBe('@@ -0,0 +1,2 @@');
    expect(makeHunkModel([del(5), del(6), del(7)]).range).toBe('@@ -5,3 +0,0 @@');
    expect(makeHunkModel([]).range).toBe('@@ -0,0 +0,0 @@');
  });

  it('keeps old and new tokenizer streams isolated so an unclosed string on one side does not leak into the other', () => {
    const hunk = makeHunkModel([
      del(1, 'old = """unclosed on old'),
      add(1, 'return True'),
      ctx(2, 2, 'x = 1'),
    ]);

    // Added line sees clean newState, so `return` and `True` keep their syntax kinds.
    expect(hunk.lines[1].tokens).toEqual([
      { kind: 'keyword', text: 'return' },
      { kind: 'plain', text: ' ' },
      { kind: 'constant', text: 'True' },
    ]);
    // Context line also renders with newState.
    expect(hunk.lines[2].tokens).toEqual([
      { kind: 'plain', text: 'x = ' },
      { kind: 'number', text: '1' },
    ]);

    // Conversely, a triple-quoted string opened on an added line does not leak into a following deleted line.
    const reverse = makeHunkModel([
      add(1, 'doc = """opened on new'),
      del(1, 'return False'),
      add(2, 'still in new doc"""'),
    ]);
    expect(reverse.lines[1].tokens).toEqual([
      { kind: 'keyword', text: 'return' },
      { kind: 'plain', text: ' ' },
      { kind: 'constant', text: 'False' },
    ]);
    expect(reverse.lines[2].tokens).toEqual([{ kind: 'string', text: 'still in new doc"""' }]);

    // A triple-quoted string opened on a context line carries into both deleted and added lines.
    const shared = makeHunkModel([
      ctx(1, 1, 'doc = """shared'),
      del(2, 'old body'),
      add(2, 'new body'),
      ctx(3, 3, 'end"""'),
    ]);
    expect(shared.lines[1].tokens).toEqual([{ kind: 'string', text: 'old body' }]);
    expect(shared.lines[2].tokens).toEqual([{ kind: 'string', text: 'new body' }]);
    expect(shared.lines[3].tokens).toEqual([{ kind: 'string', text: 'end"""' }]);
  });

  it('handles an empty file list cleanly', () => {
    expect(buildModel([], 'x-')).toEqual([]);
  });
});

describe('hunkRows', () => {
  it('always starts with a hunk header row and keeps all lines when there are no changes or pins', () => {
    const lines = Array.from({ length: 15 }, (_, i) => ctx(i + 1, i + 1));
    const hunk = makeHunkModel(lines, 'class Widget:');
    const rows = hunkRows(hunk, EMPTY_SET, NO_PIN);

    expect(rows[0]).toEqual({
      type: 'hunk',
      key: `${hunk.key}-h`,
      scope: 'class Widget:',
      range: hunk.range,
    });
    expect(rows.slice(1).every((r) => r.type === 'line')).toBe(true);
    expect(rows.length).toBe(1 + lines.length);
  });

  it('does not fold trailing context runs of 1 or 2 lines past CONTEXT_KEEP, and folds runs of 3+', () => {
    expect(CONTEXT_KEEP).toBe(4);

    // 1 change + 6 ctx lines -> 4 kept + 2 extra (< MIN_COLLAPSE=3) -> no gap
    const sixTrailing = makeHunkModel([add(1), ...Array.from({ length: 6 }, (_, i) => ctx(i + 1, i + 2))]);
    const rowsSix = hunkRows(sixTrailing, EMPTY_SET, NO_PIN);
    expect(rowsSix.some((r) => r.type === 'gap')).toBe(false);
    expect(rowsSix.filter((r) => r.type === 'line').length).toBe(7);

    // 1 change + 7 ctx lines -> 4 kept + 3 extra (>= MIN_COLLAPSE=3) -> 1 gap of 3
    const sevenTrailing = makeHunkModel([add(1), ...Array.from({ length: 7 }, (_, i) => ctx(i + 1, i + 2))]);
    const rowsSeven = hunkRows(sevenTrailing, EMPTY_SET, NO_PIN);
    expect(rowsSeven.filter((r) => r.type === 'line').length).toBe(5);
    expect(rowsSeven[rowsSeven.length - 1]).toEqual({
      type: 'gap',
      key: `${sevenTrailing.key}-g5`,
      count: 3,
    });
  });

  it('respects the collapse threshold between two changes (10 unchanged stay visible, 11 fold into a gap of 3)', () => {
    const makeBetween = (middleCtx: number) =>
      makeHunkModel([
        add(1),
        ...Array.from({ length: middleCtx }, (_, i) => ctx(i + 1, i + 2)),
        add(middleCtx + 2),
      ]);

    // 4 kept after first + 4 kept before second = 8 kept, leaving 2 (< 3) -> no gap
    const rowsTen = hunkRows(makeBetween(10), EMPTY_SET, NO_PIN);
    expect(rowsTen.some((r) => r.type === 'gap')).toBe(false);
    expect(rowsTen.filter((r) => r.type === 'line').length).toBe(12);

    // 4 kept after first + 4 kept before second = 8 kept, leaving 3 (>= 3) -> gap of 3
    const hunkEleven = makeBetween(11);
    const rowsEleven = hunkRows(hunkEleven, EMPTY_SET, NO_PIN);
    const gaps = rowsEleven.filter((r) => r.type === 'gap');
    expect(gaps).toEqual([{ type: 'gap', key: `${hunkEleven.key}-g5`, count: 3 }]);
  });

  it('expands a folded gap back into its exact lines in order', () => {
    const hunk = makeHunkModel([
      add(1),
      ...Array.from({ length: 10 }, (_, i) => ctx(i + 1, i + 2)),
    ]);
    const collapsed = hunkRows(hunk, EMPTY_SET, NO_PIN);
    const gap = collapsed.find((r) => r.type === 'gap');
    expect(gap).toEqual({ type: 'gap', key: `${hunk.key}-g5`, count: 6 });

    const expanded = hunkRows(hunk, new Set([gap!.key]), NO_PIN);
    expect(expanded.some((r) => r.type === 'gap')).toBe(false);
    const lineKeys = expanded.flatMap((r) => (r.type === 'line' ? [r.item.key] : []));
    expect(lineKeys).toEqual(hunk.lines.map((l) => l.key));
  });

  it('keeps a pinned context line and its surrounding context visible without expanding gaps', () => {
    // 1 change at index 0, followed by 20 context lines (indices 1..20)
    const hunk = makeHunkModel([
      add(1),
      ...Array.from({ length: 20 }, (_, i) => ctx(i + 1, i + 2)),
    ]);
    const pinnedRef = hunk.lines[12].ref; // index 12 -> keeps indices 8..16
    const rows = hunkRows(hunk, EMPTY_SET, (r) => sameRef(r, pinnedRef));

    const visibleRefs = rows.flatMap((r) => (r.type === 'line' ? [r.item.ref] : []));
    expect(visibleRefs.some((r) => sameRef(r, pinnedRef))).toBe(true);
    // Indices 5..7 (count 3) before pinned context and 17..20 (count 4) after pinned context both collapse.
    const gaps = rows.filter((r) => r.type === 'gap');
    expect(gaps).toEqual([
      { type: 'gap', key: `${hunk.key}-g5`, count: 3 },
      { type: 'gap', key: `${hunk.key}-g17`, count: 4 },
    ]);
  });

  it('property: every changed or pinned line is always visible, line counts are conserved, and expanding all gaps shows every line in order', async () => {
    const kindArb = fc.constantFrom<'ctx' | 'add' | 'del'>('ctx', 'ctx', 'ctx', 'add', 'del');
    const hunkArb = fc.array(kindArb, { minLength: 0, maxLength: 35 }).chain((kinds) =>
      fc.tuple(
        fc.constant(kinds),
        fc.array(fc.boolean(), { minLength: kinds.length, maxLength: kinds.length }),
      ),
    );

    await fc.assert(
      fc.property(hunkArb, ([kinds, pins]) => {
        let o = 1;
        let n = 1;
        const lines: DiffLine[] = kinds.map((t) => {
          if (t === 'del') return del(o++);
          if (t === 'add') return add(n++);
          return ctx(o++, n++);
        });
        const hunk = makeHunkModel(lines);
        const pinnedSet = new Set<string>();
        pins.forEach((p, i) => {
          if (p) pinnedSet.add(`${hunk.lines[i].ref.side}:${hunk.lines[i].ref.line}`);
        });
        const isPinned = (r: LineRef) => pinnedSet.has(`${r.side}:${r.line}`);

        const collapsed = hunkRows(hunk, EMPTY_SET, isPinned);
        // Header row is always first.
        expect(collapsed[0].type).toBe('hunk');

        // Total lines represented (visible lines + gap counts) equals total lines in hunk.
        const accounted = collapsed.reduce(
          (sum, r) => sum + (r.type === 'line' ? 1 : r.type === 'gap' ? r.count : 0),
          0,
        );
        expect(accounted).toBe(lines.length);

        // No gap is smaller than 3 lines, and all row keys are unique.
        const keys = collapsed.map((r) => r.key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const r of collapsed) {
          if (r.type === 'gap') expect(r.count).toBeGreaterThanOrEqual(3);
        }

        // Every changed or pinned line is visible even before expanding any gap.
        const visibleKeys = new Set(collapsed.flatMap((r) => (r.type === 'line' ? [r.item.key] : [])));
        hunk.lines.forEach((ml) => {
          if (ml.line.t !== 'ctx' || isPinned(ml.ref)) {
            expect(visibleKeys.has(ml.key)).toBe(true);
          }
        });

        // Expanding every gap reveals every line in original order.
        const allGaps = new Set(collapsed.flatMap((r) => (r.type === 'gap' ? [r.key] : [])));
        const expanded = hunkRows(hunk, allGaps, isPinned);
        expect(expanded.some((r) => r.type === 'gap')).toBe(false);
        expect(expanded.flatMap((r) => (r.type === 'line' ? [r.item.key] : []))).toEqual(
          hunk.lines.map((l) => l.key),
        );
      }),
      { numRuns: 200, seed: 7303 },
    );
  });
});

describe('real cases in content/cases.json', () => {
  it('makes every answer and near line of every bug case reachable through the diff model on the exact right side', () => {
    const bugs = CASES.filter((c) => c.kind === 'bug');
    expect(bugs.length).toBeGreaterThan(0);

    for (const c of bugs) {
      expect(c.answer.length).toBeGreaterThan(0);
      const model = buildModel(c.files, `${c.id}-`);
      const allModelLines = model.flatMap((f) => f.hunks.flatMap((h) => h.lines));

      for (const target of [...c.answer, ...c.near]) {
        const matches = allModelLines.filter((ml) => sameRef(ml.ref, target));
        expect(matches.length, `${c.id}: ${target.path}:${target.side}:${target.line}`).toBeGreaterThan(0);

        // Verify the line's diff type agrees with the expected side.
        for (const ml of matches) {
          if (target.side === 'old') {
            expect(ml.line.t).toBe('del');
            expect(ml.line.o).toBe(target.line);
          } else {
            expect(ml.line.t).not.toBe('del');
            expect(ml.line.n).toBe(target.line);
          }
        }
      }

      // Every answer line must also be reachable through hunkRows (immediately or after expanding gaps),
      // and must be immediately visible when pinned (e.g. when selected or annotated in outcome view).
      for (const target of c.answer) {
        const visibleWhenPinned = model
          .flatMap((f) => f.hunks)
          .flatMap((h) => hunkRows(h, EMPTY_SET, (r) => sameRef(r, target)))
          .flatMap((r) => (r.type === 'line' ? [r.item.ref] : []));
        expect(visibleWhenPinned.some((r) => sameRef(r, target))).toBe(true);

        const visibleAfterExpanding = model
          .flatMap((f) => f.hunks)
          .flatMap((h) => {
            const collapsed = hunkRows(h, EMPTY_SET, NO_PIN);
            const allGaps = new Set(collapsed.flatMap((r) => (r.type === 'gap' ? [r.key] : [])));
            return hunkRows(h, allGaps, NO_PIN);
          })
          .flatMap((r) => (r.type === 'line' ? [r.item.ref] : []));
        expect(visibleAfterExpanding.some((r) => sameRef(r, target))).toBe(true);
      }
    }
  });
});
