/**
 * A small Python highlighter. It is line based but carries state between lines so
 * triple-quoted strings that span lines are coloured correctly.
 */

export type TokenKind =
  | 'plain'
  | 'keyword'
  | 'constant'
  | 'string'
  | 'number'
  | 'comment'
  | 'function'
  | 'decorator';

export interface Token {
  kind: TokenKind;
  text: string;
}

export interface TokenizerState {
  /** the closing delimiter of an open triple-quoted string, if any */
  openString: '"""' | "'''" | null;
}

const KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del',
  'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in',
  'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while',
  'with', 'yield',
]);

const CONSTANTS = new Set(['None', 'True', 'False', 'self', 'cls', 'NotImplemented', 'Ellipsis']);

const STRING_START = /^([rRbBuUfF]{0,2})("""|'''|"|')/;
const NUMBER =
  /^(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?[jJ]?)/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*/;
const DECORATOR = /^@[A-Za-z_][\w.]*/;

export function initialState(): TokenizerState {
  return { openString: null };
}

function push(out: Token[], kind: TokenKind, text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) last.text += text;
  else out.push({ kind, text });
}

/** Index just past the closing quote, or -1 if the string does not close on this line. */
function findClose(line: string, from: number, quote: string): number {
  let i = from;
  while (i < line.length) {
    if (line[i] === '\\') {
      i += 2;
      continue;
    }
    if (line.startsWith(quote, i)) return i + quote.length;
    i += 1;
  }
  return -1;
}

/** Tokenize one line. Returns the tokens and the state to carry into the next line. */
export function tokenizeLine(line: string, state: TokenizerState): { tokens: Token[]; state: TokenizerState } {
  const out: Token[] = [];
  let i = 0;

  if (state.openString) {
    const end = findClose(line, 0, state.openString);
    if (end === -1) {
      push(out, 'string', line);
      return { tokens: out, state };
    }
    push(out, 'string', line.slice(0, end));
    i = end;
  }

  let prevWord = '';
  while (i < line.length) {
    const rest = line.slice(i);
    const ch = line[i];

    if (ch === ' ' || ch === '\t') {
      const m = /^[ \t]+/.exec(rest)!;
      push(out, 'plain', m[0]);
      i += m[0].length;
      continue;
    }
    if (ch === '#') {
      push(out, 'comment', rest);
      break;
    }
    const str = STRING_START.exec(rest);
    if (str) {
      const quote = str[2];
      const start = str[0].length;
      const end = findClose(rest, start, quote);
      if (end === -1) {
        push(out, 'string', rest);
        if (quote.length === 3) {
          return { tokens: out, state: { openString: quote as '"""' | "'''" } };
        }
        break;
      }
      push(out, 'string', rest.slice(0, end));
      i += end;
      prevWord = '';
      continue;
    }
    if (ch === '@' && line.slice(0, i).trim() === '') {
      const m = DECORATOR.exec(rest);
      if (m) {
        push(out, 'decorator', m[0]);
        i += m[0].length;
        continue;
      }
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] ?? ''))) {
      const m = NUMBER.exec(rest);
      if (m && m[0]) {
        push(out, 'number', m[0]);
        i += m[0].length;
        prevWord = '';
        continue;
      }
    }
    const id = IDENT.exec(rest);
    if (id) {
      const word = id[0];
      const kind: TokenKind =
        prevWord === 'def' || prevWord === 'class'
          ? 'function'
          : KEYWORDS.has(word)
            ? 'keyword'
            : CONSTANTS.has(word)
              ? 'constant'
              : 'plain';
      push(out, kind, word);
      prevWord = word;
      i += word.length;
      continue;
    }
    push(out, 'plain', ch);
    prevWord = '';
    i += 1;
  }

  return { tokens: out, state: { openString: null } };
}
