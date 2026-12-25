/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { CASES } from '@/lib/game/cases';
import { initialState, tokenizeLine, type Token, type TokenizerState } from './python-tokens';

function tokenizeLines(lines: string[]): { perLine: Token[][]; finalState: TokenizerState } {
  let state = initialState();
  const perLine: Token[][] = [];
  for (const line of lines) {
    const res = tokenizeLine(line, state);
    perLine.push(res.tokens);
    state = res.state;
  }
  return { perLine, finalState: state };
}

function joined(tokens: readonly Token[]): string {
  return tokens.map((t) => t.text).join('');
}

describe('tokenizeLine', () => {
  it('starts from a clean state with no open string', () => {
    expect(initialState()).toEqual({ openString: null });
  });

  it('handles empty lines both outside and inside a triple-quoted string', () => {
    const outside = tokenizeLine('', initialState());
    expect(outside).toEqual({ tokens: [], state: { openString: null } });

    const inside = tokenizeLine('', { openString: '"""' });
    expect(inside).toEqual({ tokens: [], state: { openString: '"""' } });
  });

  it('tracks triple-quoted strings spanning multiple lines for both quote styles', () => {
    for (const quote of ['"""', "'''"] as const) {
      const other = quote === '"""' ? "'''" : '"""';
      const lines = [
        `doc = ${quote}first line`,
        `still inside with ${other} and # not a comment and def keyword`,
        '',
        `closes here${quote} + x`,
      ];
      const { perLine, finalState } = tokenizeLines(lines);

      expect(perLine[0]).toEqual([
        { kind: 'plain', text: 'doc = ' },
        { kind: 'string', text: `${quote}first line` },
      ]);
      expect(perLine[1]).toEqual([
        { kind: 'string', text: `still inside with ${other} and # not a comment and def keyword` },
      ]);
      expect(perLine[2]).toEqual([]);
      expect(perLine[3]).toEqual([
        { kind: 'string', text: `closes here${quote}` },
        { kind: 'plain', text: ' + x' },
      ]);
      expect(finalState).toEqual({ openString: null });
    }
  });

  it('recognizes string prefixes on single-line and multiline strings', () => {
    const prefixes = ['r', 'b', 'f', 'u', 'rb', 'br', 'rf', 'fr', 'R', 'B', 'F', 'RB', 'FR'];
    for (const p of prefixes) {
      const single = tokenizeLine(`x = ${p}"hello"`, initialState());
      expect(single.tokens).toEqual([
        { kind: 'plain', text: 'x = ' },
        { kind: 'string', text: `${p}"hello"` },
      ]);
      expect(single.state.openString).toBeNull();

      const multi = tokenizeLines([`x = ${p}"""line 1`, `line 2"""`]);
      expect(multi.perLine[0]).toEqual([
        { kind: 'plain', text: 'x = ' },
        { kind: 'string', text: `${p}"""line 1` },
      ]);
      expect(multi.perLine[1]).toEqual([{ kind: 'string', text: 'line 2"""' }]);
      expect(multi.finalState.openString).toBeNull();
    }
  });

  it('does not treat identifiers ending in prefix letters as string prefixes when followed by spaces or names', () => {
    const res = tokenizeLine('for_x = foo("bar")', initialState());
    expect(res.tokens).toEqual([
      { kind: 'plain', text: 'for_x = foo(' },
      { kind: 'string', text: '"bar"' },
      { kind: 'plain', text: ')' },
    ]);
  });

  it('closes one triple-quoted string and opens another on the same line', () => {
    const { perLine, finalState } = tokenizeLines([
      'a = """start',
      'end""" + \'\'\'second',
      'finish\'\'\' # done',
    ]);
    expect(perLine[1]).toEqual([
      { kind: 'string', text: 'end"""' },
      { kind: 'plain', text: ' + ' },
      { kind: 'string', text: "'''second" },
    ]);
    expect(perLine[2]).toEqual([
      { kind: 'string', text: "finish'''" },
      { kind: 'plain', text: ' ' },
      { kind: 'comment', text: '# done' },
    ]);
    expect(finalState.openString).toBeNull();
  });

  it('handles escape sequences inside strings, including escaped quotes and backslashes', () => {
    // Escaped quote does not close the string
    const escapedQuote = tokenizeLine('s = "a\\"b" + 1', initialState());
    expect(escapedQuote.tokens).toEqual([
      { kind: 'plain', text: 's = ' },
      { kind: 'string', text: '"a\\"b"' },
      { kind: 'plain', text: ' + ' },
      { kind: 'number', text: '1' },
    ]);

    // Escaped backslash before closing quote DOES close the string
    const escapedBackslash = tokenizeLine('s = "trail\\\\" + 2', initialState());
    expect(escapedBackslash.tokens).toEqual([
      { kind: 'plain', text: 's = ' },
      { kind: 'string', text: '"trail\\\\"' },
      { kind: 'plain', text: ' + ' },
      { kind: 'number', text: '2' },
    ]);

    // Triple backslash before quote escapes the quote, keeping the string open until the next quote
    const tripleBackslash = tokenizeLine('s = "a\\\\\\"b" + 3', initialState());
    expect(tripleBackslash.tokens).toEqual([
      { kind: 'plain', text: 's = ' },
      { kind: 'string', text: '"a\\\\\\"b"' },
      { kind: 'plain', text: ' + ' },
      { kind: 'number', text: '3' },
    ]);

    // Escaped quote inside a triple-quoted string does not close it prematurely
    const escapedTriple = tokenizeLines(['s = """keep \\""" open', 'closed"""']);
    expect(escapedTriple.perLine[0]).toEqual([
      { kind: 'plain', text: 's = ' },
      { kind: 'string', text: '"""keep \\""" open' },
    ]);
    expect(escapedTriple.perLine[1]).toEqual([{ kind: 'string', text: 'closed"""' }]);
    expect(escapedTriple.finalState.openString).toBeNull();

    // Trailing backslash at end of line does not throw or loop
    const trailingSlash = tokenizeLine('s = "abc\\', initialState());
    expect(trailingSlash.tokens).toEqual([
      { kind: 'plain', text: 's = ' },
      { kind: 'string', text: '"abc\\' },
    ]);
    expect(trailingSlash.state.openString).toBeNull();
  });

  it('treats unterminated single-line strings as strings without leaking state to the next line', () => {
    for (const quote of ['"', "'"]) {
      const first = tokenizeLine(`x = ${quote}no closing quote # still string`, initialState());
      expect(first.tokens).toEqual([
        { kind: 'plain', text: 'x = ' },
        { kind: 'string', text: `${quote}no closing quote # still string` },
      ]);
      expect(first.state.openString).toBeNull();

      const next = tokenizeLine('return True', first.state);
      expect(next.tokens).toEqual([
        { kind: 'keyword', text: 'return' },
        { kind: 'plain', text: ' ' },
        { kind: 'constant', text: 'True' },
      ]);
    }
  });

  it('keeps an unterminated triple-quoted string open across lines', () => {
    const first = tokenizeLine('x = """unterminated', initialState());
    expect(first.state).toEqual({ openString: '"""' });
    const second = tokenizeLine('return 42', first.state);
    expect(second.tokens).toEqual([{ kind: 'string', text: 'return 42' }]);
    expect(second.state).toEqual({ openString: '"""' });
  });

  it('highlights comments and ignores # inside strings', () => {
    const comment = tokenizeLine('x = 1  # a comment with def "str"', initialState());
    expect(comment.tokens).toEqual([
      { kind: 'plain', text: 'x = ' },
      { kind: 'number', text: '1' },
      { kind: 'plain', text: '  ' },
      { kind: 'comment', text: '# a comment with def "str"' },
    ]);

    const hashInString = tokenizeLine('color = "#ff00aa"  # hex', initialState());
    expect(hashInString.tokens).toEqual([
      { kind: 'plain', text: 'color = ' },
      { kind: 'string', text: '"#ff00aa"' },
      { kind: 'plain', text: '  ' },
      { kind: 'comment', text: '# hex' },
    ]);
  });

  it('highlights decorators at line start (with optional indent) but not @ as an operator', () => {
    const simple = tokenizeLine('@property', initialState());
    expect(simple.tokens).toEqual([{ kind: 'decorator', text: '@property' }]);

    const indentedWithArgs = tokenizeLine('    @functools.lru_cache(maxsize=128)', initialState());
    expect(indentedWithArgs.tokens).toEqual([
      { kind: 'plain', text: '    ' },
      { kind: 'decorator', text: '@functools.lru_cache' },
      { kind: 'plain', text: '(maxsize=' },
      { kind: 'number', text: '128' },
      { kind: 'plain', text: ')' },
    ]);

    const matmul = tokenizeLine('result = matrix_a @ matrix_b', initialState());
    expect(matmul.tokens).toEqual([{ kind: 'plain', text: 'result = matrix_a @ matrix_b' }]);

    // No space after the @: only its place, after other code on the line, says it is not a decorator.
    const tight = tokenizeLine('r = a @b', initialState());
    expect(tight.tokens).toEqual([{ kind: 'plain', text: 'r = a @b' }]);

    const bareAt = tokenizeLine('  @ 123', initialState());
    expect(bareAt.tokens).toEqual([
      { kind: 'plain', text: '  @ ' },
      { kind: 'number', text: '123' },
    ]);
  });

  it('tokenizes integer, hex, octal, binary, underscored, float, scientific, and complex numbers', () => {
    const literals = [
      '0',
      '42',
      '1_000_000',
      '0xff',
      '0XDEAD_BEEF',
      '0o755',
      '0O12_34',
      '0b1010_0101',
      '0B11',
      '3.14',
      '.5',
      '5.',
      '1_000.25_5',
      '1e10',
      '1.5e-3',
      '2E+4',
      '.5e2',
      '3j',
      '1.5J',
      '2e-3j',
    ];
    for (const num of literals) {
      const res = tokenizeLine(num, initialState());
      expect(res.tokens).toEqual([{ kind: 'number', text: num }]);
    }

    // Attribute access after a dot is not a number
    const attr = tokenizeLine('obj.value', initialState());
    expect(attr.tokens).toEqual([{ kind: 'plain', text: 'obj.value' }]);
  });

  it('distinguishes keywords and constants from identifiers that start with them', () => {
    const res = tokenizeLine(
      'if is_valid and not NoneType and default == False or return_value is None:',
      initialState(),
    );
    expect(res.tokens).toEqual([
      { kind: 'keyword', text: 'if' },
      { kind: 'plain', text: ' is_valid ' },
      { kind: 'keyword', text: 'and' },
      { kind: 'plain', text: ' ' },
      { kind: 'keyword', text: 'not' },
      { kind: 'plain', text: ' NoneType ' },
      { kind: 'keyword', text: 'and' },
      { kind: 'plain', text: ' default == ' },
      { kind: 'constant', text: 'False' },
      { kind: 'plain', text: ' ' },
      { kind: 'keyword', text: 'or' },
      { kind: 'plain', text: ' return_value ' },
      { kind: 'keyword', text: 'is' },
      { kind: 'plain', text: ' ' },
      { kind: 'constant', text: 'None' },
      { kind: 'plain', text: ':' },
    ]);
  });

  it('highlights function and class names immediately after def or class, even with tabs or multiple spaces', () => {
    const fn = tokenizeLine('async def\t  parse_header(self, data: bytes) -> None:', initialState());
    expect(fn.tokens).toEqual([
      { kind: 'keyword', text: 'async' },
      { kind: 'plain', text: ' ' },
      { kind: 'keyword', text: 'def' },
      { kind: 'plain', text: '\t  ' },
      { kind: 'function', text: 'parse_header' },
      { kind: 'plain', text: '(' },
      { kind: 'constant', text: 'self' },
      { kind: 'plain', text: ', data: bytes) -> ' },
      { kind: 'constant', text: 'None' },
      { kind: 'plain', text: ':' },
    ]);

    const cls = tokenizeLine('class CacheEntry(Base):', initialState());
    expect(cls.tokens).toEqual([
      { kind: 'keyword', text: 'class' },
      { kind: 'plain', text: ' ' },
      { kind: 'function', text: 'CacheEntry' },
      { kind: 'plain', text: '(Base):' },
    ]);

    // Operators reset prevWord so a name after `def (` is not highlighted as a function
    const notFn = tokenizeLine('def (x)', initialState());
    expect(notFn.tokens).toEqual([
      { kind: 'keyword', text: 'def' },
      { kind: 'plain', text: ' (x)' },
    ]);
  });

  it('keeps operators plain alongside keywords, numbers, and identifiers', () => {
    const res = tokenizeLine('if (a := x ** 2 // 3) != y << 1 & ~z:', initialState());
    expect(res.tokens).toEqual([
      { kind: 'keyword', text: 'if' },
      { kind: 'plain', text: ' (a := x ** ' },
      { kind: 'number', text: '2' },
      { kind: 'plain', text: ' // ' },
      { kind: 'number', text: '3' },
      { kind: 'plain', text: ') != y << ' },
      { kind: 'number', text: '1' },
      { kind: 'plain', text: ' & ~z:' },
    ]);
  });

  it('highlights f-strings cleanly, including inner quotes of the opposite style and multiline f-strings', () => {
    const single = tokenizeLine(`msg = f"user={data['id']!r}"`, initialState());
    expect(single.tokens).toEqual([
      { kind: 'plain', text: 'msg = ' },
      { kind: 'string', text: `f"user={data['id']!r}"` },
    ]);

    const multi = tokenizeLines(['msg = f"""hello {name}', 'count = {n}"""']);
    expect(multi.perLine[0]).toEqual([
      { kind: 'plain', text: 'msg = ' },
      { kind: 'string', text: 'f"""hello {name}' },
    ]);
    expect(multi.perLine[1]).toEqual([{ kind: 'string', text: 'count = {n}"""' }]);
    expect(multi.finalState.openString).toBeNull();
  });

  it('preserves tabs and unusual whitespace verbatim', () => {
    const line = '\t  \u00a0return\tx\r';
    const res = tokenizeLine(line, initialState());
    expect(joined(res.tokens)).toBe(line);
    expect(res.tokens.some((t) => t.kind === 'keyword' && t.text === 'return')).toBe(true);
  });

  it('handles very long lines quickly and without losing characters', () => {
    const longExpr = `x = ${Array.from({ length: 2000 }, (_, i) => `v${i} + ${i}`).join(' + ')} # tail`;
    expect(longExpr.length).toBeGreaterThan(20_000);
    const res = tokenizeLine(longExpr, initialState());
    expect(joined(res.tokens)).toBe(longExpr);
    expect(res.tokens[res.tokens.length - 1]).toEqual({ kind: 'comment', text: '# tail' });

    const longString = `"${'a'.repeat(25_000)}"`;
    const strRes = tokenizeLine(longString, initialState());
    expect(strRes.tokens).toEqual([{ kind: 'string', text: longString }]);
  });

  it('reconstructs every real diff line in content/cases.json verbatim', () => {
    let checked = 0;
    for (const c of CASES) {
      for (const f of c.files) {
        for (const h of f.hunks) {
          let state = initialState();
          for (const l of h.lines) {
            const res = tokenizeLine(l.s, state);
            expect(joined(res.tokens)).toBe(l.s);
            state = res.state;
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('property: joining tokens always reproduces the exact input line, never throws, and merges adjacent same-kind tokens', async () => {
    const stateArb: fc.Arbitrary<TokenizerState> = fc.constantFrom(
      { openString: null },
      { openString: '"""' },
      { openString: "'''" },
    );

    // Mix general arbitrary strings with Python-syntax-rich fragments to exercise every branch.
    const pieceArb = fc.oneof(
      fc.constantFrom(
        '"""',
        "'''",
        '"',
        "'",
        '\\',
        '\\\\',
        '\\"',
        "\\'",
        '#',
        '@',
        '@dec.a',
        'def ',
        'class ',
        'return',
        'None',
        'True',
        'r',
        'f',
        'rb',
        '0x1f_',
        '3.14e-2j',
        '.5',
        '\t',
        ' ',
        '\u00a0',
        '\r',
      ),
      fc.string({ maxLength: 16 }),
    );
    const lineArb = fc.oneof(
      fc.string({ maxLength: 120 }),
      fc.array(pieceArb, { maxLength: 12 }).map((parts) => parts.join('')),
    );

    await fc.assert(
      fc.property(lineArb, stateArb, (line, state) => {
        const res = tokenizeLine(line, state);
        expect(joined(res.tokens)).toBe(line);
        expect([null, '"""', "'''"]).toContain(res.state.openString);
        for (let i = 0; i < res.tokens.length; i += 1) {
          expect(res.tokens[i].text.length).toBeGreaterThan(0);
          if (i > 0) {
            expect(res.tokens[i].kind).not.toBe(res.tokens[i - 1].kind);
          }
        }
      }),
      { numRuns: 300, seed: 7301 },
    );
  });

  it('property: threading tokenizer state across arbitrary multi-line snippets reproduces every line verbatim', async () => {
    const fragmentArb = fc.array(
      fc.constantFrom('"""', "'''", '"', "'", '\\', '#', 'def ', 'x', '1', '@a', ' ', '\t', '\n'),
      { maxLength: 10 },
    );
    const linesArb = fc.array(
      fc.oneof(fc.string({ maxLength: 50 }), fragmentArb.map((p) => p.join(''))),
      { maxLength: 12 },
    );

    await fc.assert(
      fc.property(linesArb, (lines) => {
        let state = initialState();
        for (const line of lines) {
          const res = tokenizeLine(line, state);
          expect(joined(res.tokens)).toBe(line);
          state = res.state;
        }
      }),
      { numRuns: 150, seed: 7302 },
    );
  });
});
