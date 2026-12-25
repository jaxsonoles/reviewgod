import type { DiffFile, DiffLine, LineRef } from '@/lib/game/types';
import { initialState, tokenizeLine, type Token, type TokenizerState } from './python-tokens';

/** How many unchanged lines to keep visible on each side of a change. */
export const CONTEXT_KEEP = 4;
/** Shorter hidden runs are not worth a "Show more" row. */
const MIN_COLLAPSE = 3;

export interface ModelLine {
  key: string;
  line: DiffLine;
  ref: LineRef;
  tokens: Token[];
}

export interface ModelHunk {
  key: string;
  scope: string;
  range: string;
  lines: ModelLine[];
}

export interface ModelFile {
  key: string;
  path: string;
  add: number;
  del: number;
  hunks: ModelHunk[];
}

export type Row =
  | { type: 'hunk'; key: string; scope: string; range: string }
  | { type: 'line'; key: string; item: ModelLine }
  | { type: 'gap'; key: string; count: number };

export function refFor(path: string, line: DiffLine): LineRef {
  return line.t === 'del'
    ? { path, side: 'old', line: line.o ?? 0 }
    : { path, side: 'new', line: line.n ?? 0 };
}

export function sameRef(a: LineRef | null | undefined, b: LineRef | null | undefined): boolean {
  return !!a && !!b && a.path === b.path && a.side === b.side && a.line === b.line;
}

function rangeOf(lines: DiffLine[]): string {
  const olds = lines.filter((l) => l.o !== null).map((l) => l.o as number);
  const news = lines.filter((l) => l.n !== null).map((l) => l.n as number);
  const o = olds.length ? `-${olds[0]},${olds.length}` : '-0,0';
  const n = news.length ? `+${news[0]},${news.length}` : '+0,0';
  return `@@ ${o} ${n} @@`;
}

/**
 * Tokenize old and new sides as separate streams so a string opened on a removed
 * line does not leak into the added lines that replace it.
 */
function tokenizeHunk(lines: DiffLine[]): Token[][] {
  let oldState: TokenizerState = initialState();
  let newState: TokenizerState = initialState();
  return lines.map((l) => {
    if (l.t === 'del') {
      const r = tokenizeLine(l.s, oldState);
      oldState = r.state;
      return r.tokens;
    }
    const r = tokenizeLine(l.s, newState);
    newState = r.state;
    if (l.t === 'ctx') oldState = tokenizeLine(l.s, oldState).state;
    return r.tokens;
  });
}

export function buildModel(files: DiffFile[], prefix: string): ModelFile[] {
  return files.map((file, fi) => ({
    key: `${prefix}${fi}`,
    path: file.path,
    add: file.add,
    del: file.del,
    hunks: file.hunks.map((hunk, hi) => {
      const tokens = tokenizeHunk(hunk.lines);
      return {
        key: `${prefix}${fi}-${hi}`,
        scope: hunk.scope,
        range: rangeOf(hunk.lines),
        lines: hunk.lines.map((line, li) => ({
          key: `${prefix}${fi}-${hi}-${li}`,
          line,
          ref: refFor(file.path, line),
          tokens: tokens[li],
        })),
      };
    }),
  }));
}

/**
 * Flatten a hunk into rows, folding unchanged lines far from any change (or pinned line)
 * behind gap rows unless the gap has been expanded.
 */
export function hunkRows(
  hunk: ModelHunk,
  expanded: ReadonlySet<string>,
  isPinned: (ref: LineRef) => boolean
): Row[] {
  const n = hunk.lines.length;
  const anchors: number[] = [];
  hunk.lines.forEach((l, i) => {
    if (l.line.t !== 'ctx' || isPinned(l.ref)) anchors.push(i);
  });
  const keep = hunk.lines.map((_, i) =>
    anchors.length === 0 ? true : anchors.some((a) => Math.abs(a - i) <= CONTEXT_KEEP)
  );

  const rows: Row[] = [{ type: 'hunk', key: `${hunk.key}-h`, scope: hunk.scope, range: hunk.range }];
  let i = 0;
  while (i < n) {
    if (keep[i]) {
      rows.push({ type: 'line', key: hunk.lines[i].key, item: hunk.lines[i] });
      i += 1;
      continue;
    }
    let j = i;
    while (j < n && !keep[j]) j += 1;
    const gapKey = `${hunk.key}-g${i}`;
    if (j - i < MIN_COLLAPSE || expanded.has(gapKey)) {
      for (let k = i; k < j; k += 1) {
        rows.push({ type: 'line', key: hunk.lines[k].key, item: hunk.lines[k] });
      }
    } else {
      rows.push({ type: 'gap', key: gapKey, count: j - i });
    }
    i = j;
  }
  return rows;
}
