/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

// react-native-web drops `accessibilityState` and `accessibilityHint` without a word, so on web each needs the ARIA
// prop that does the same. What the browser makes of them is tested in e2e/aria.e2e.ts.

const ROOT = join(import.meta.dir, '..');

/** What tells the same on web. For `disabled` the prop is enough: Pressable makes `aria-disabled` of it. */
const SAME: Record<string, string[]> = {
  busy: ['aria-busy'],
  checked: ['aria-checked'],
  disabled: ['aria-disabled', 'disabled'],
  expanded: ['aria-expanded'],
  selected: ['aria-selected', 'aria-pressed', 'aria-current'],
};
/** These turn an `accessibilityHint` into a description themselves. */
const HINTS_ON_WEB = new Set(['Button']);

/** Every state and hint in a source file that would be lost on web. */
function lost(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && (node.text === 'accessibilityState' || node.text === 'accessibilityHint')) {
      const add = (what: string) => found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} ${what}`);
      const attribute = node.parent;
      if (ts.isJsxAttribute(attribute)) {
        const element = attribute.parent.parent;
        const props = new Set(attribute.parent.properties.map((p) => (ts.isJsxAttribute(p) ? p.name.getText(tree) : '')));
        if (node.text === 'accessibilityHint') {
          if (!HINTS_ON_WEB.has(element.tagName.getText(tree)) && !props.has('aria-describedby')) add('accessibilityHint');
        } else {
          const value = attribute.initializer && ts.isJsxExpression(attribute.initializer) ? attribute.initializer.expression : undefined;
          if (!value || !ts.isObjectLiteralExpression(value)) add('accessibilityState that this test cannot read');
          else
            for (const p of value.properties) {
              const state = p.name?.getText(tree) ?? '...';
              if (!SAME[state]?.some((name) => props.has(name))) add(`accessibilityState ${state}`);
            }
        }
        // Reading the prop is what Button does with it. Anything else hides from this test which element gets it.
      } else if (!(ts.isPropertyAccessExpression(attribute) && attribute.name === node)) add(`${node.text} outside of an element`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('states and hints for screen readers', () => {
  it('all reach the web too', () => {
    const files = [...new Bun.Glob('{app,components}/**/*.tsx').scanSync({ cwd: ROOT })].map((f) => f.replaceAll('\\', '/'));
    expect(files).toEqual(expect.arrayContaining(['app/(tabs)/index.tsx', 'components/diff/diff-line-row.tsx']));
    expect(files.flatMap((f) => lost(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  it.each([
    ['a picked line', '<Pressable accessibilityState={{ selected }} />', ['x.tsx:1 accessibilityState selected']],
    ['one of two states', '<Pressable aria-checked={on} accessibilityState={{ checked: on, busy }} />', ['x.tsx:1 accessibilityState busy']],
    ['the wrong ARIA prop', '<Pressable aria-checked={on} accessibilityState={{ expanded: on }} />', ['x.tsx:1 accessibilityState expanded']],
    ['states made elsewhere', '<Pressable accessibilityState={state} />', ['x.tsx:1 accessibilityState that this test cannot read']],
    ['a hint', '<Pressable accessibilityHint="Opens the diff" />', ['x.tsx:1 accessibilityHint']],
    ['a hint in an object', 'const p = { accessibilityHint: "Opens the diff" };', ['x.tsx:1 accessibilityHint outside of an element']],
  ])('would not, for %s', (_, source, expected) => {
    expect(lost('x.tsx', source)).toEqual(expected);
  });

  it.each([
    '<Pressable aria-pressed={on} accessibilityState={{ selected: on }} />',
    '<Pressable disabled={off} accessibilityState={{ disabled: off }} />',
    '<Pressable aria-describedby={id} accessibilityHint="Opens the diff" />',
    '<Button accessibilityHint="Opens the diff" />',
  ])('do, for %s', (source) => {
    expect(lost('x.tsx', source)).toEqual([]);
  });
});
