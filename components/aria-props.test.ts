/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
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
/** The `Button` of this file turns an `accessibilityHint` into a description itself. */
const BUTTON_FILE = 'components/ui/button';

/** What a file calls that `Button`. Any other button, such as the one of react-native, drops the hint. */
function buttonNames(file: string, tree: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const line of tree.statements) {
    if (!ts.isImportDeclaration(line) || !ts.isStringLiteral(line.moduleSpecifier)) continue;
    const from = line.moduleSpecifier.text;
    const path = from.startsWith('@/') ? from.slice(2) : from.startsWith('.') ? posix.join(posix.dirname(file), from) : from;
    const bindings = line.importClause?.namedBindings;
    if (path !== BUTTON_FILE || !bindings || !ts.isNamedImports(bindings)) continue;
    for (const one of bindings.elements) if ((one.propertyName ?? one.name).text === 'Button') names.add(one.name.text);
  }
  return names;
}

/** Whether a prop is there with a value. `aria-describedby={undefined}` is not. */
function isGiven(prop: ts.JsxAttribute, tree: ts.SourceFile): boolean {
  const value = prop.initializer && ts.isJsxExpression(prop.initializer) ? prop.initializer.expression : prop.initializer;
  return !value || !['undefined', 'null', "''", '""'].includes(value.getText(tree));
}

const LOST = new Set(['accessibilityState', 'accessibilityHint']);

/**
 * Every state and hint in a source file that would be lost on web. It reads the code without running it, so two things
 * get past it: an ARIA prop whose value turns out to be undefined, as in `aria-describedby={on ? id : undefined}`, and
 * a spread after the ARIA prop that writes over it. Only a browser can tell those, for the parts e2e/aria.e2e.ts looks
 * at. A name put together at run time is not seen either.
 */
function lost(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.TSX);
  const found: string[] = [];
  const buttons = buttonNames(file, tree);
  const visit = (node: ts.Node) => {
    // As a key in quotes. In other strings, such as `Omit<Props, 'accessibilityHint'>`, the name gives nothing a hint.
    const isKey = ts.isStringLiteralLike(node) && (ts.isPropertyAssignment(node.parent) ? node.parent.name === node : ts.isComputedPropertyName(node.parent));
    if ((ts.isIdentifier(node) || isKey) && LOST.has((node as ts.Identifier | ts.StringLiteralLike).text)) {
      const name = (node as ts.Identifier | ts.StringLiteralLike).text;
      const add = (what: string) => found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} ${what}`);
      const attribute = node.parent;
      if (ts.isJsxAttribute(attribute)) {
        const element = attribute.parent.parent;
        const props = new Set(attribute.parent.properties.map((p) => (ts.isJsxAttribute(p) && isGiven(p, tree) ? p.name.getText(tree) : '')));
        if (name === 'accessibilityHint') {
          if (!buttons.has(element.tagName.getText(tree)) && !props.has('aria-describedby')) add('accessibilityHint');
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
      } else if (!(ts.isPropertyAccessExpression(attribute) && attribute.name === node)) add(`${name} outside of an element`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('states and hints for screen readers', () => {
  it('all reach the web too', () => {
    const files = [...new Bun.Glob('{app,components}/**/*.{ts,tsx}').scanSync({ cwd: ROOT })]
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => !/\.test\.tsx?$|\/test-[\w-]+\.ts$/.test(f));
    expect(files).toEqual(expect.arrayContaining(['app/(tabs)/index.tsx', 'components/diff/diff-line-row.tsx', 'components/diff/use-diff-keys.ts']));
    expect(files.flatMap((f) => lost(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  it.each([
    ['a picked line', '<Pressable accessibilityState={{ selected }} />', ['x.tsx:1 accessibilityState selected']],
    ['one of two states', '<Pressable aria-checked={on} accessibilityState={{ checked: on, busy }} />', ['x.tsx:1 accessibilityState busy']],
    ['the wrong ARIA prop', '<Pressable aria-checked={on} accessibilityState={{ expanded: on }} />', ['x.tsx:1 accessibilityState expanded']],
    ['states made elsewhere', '<Pressable accessibilityState={state} />', ['x.tsx:1 accessibilityState that this test cannot read']],
    ['a hint', '<Pressable accessibilityHint="Opens the diff" />', ['x.tsx:1 accessibilityHint']],
    ['a hint in an object', 'const p = { accessibilityHint: "Opens the diff" };', ['x.tsx:1 accessibilityHint outside of an element']],
    ['a hint under a key in quotes', '<Pressable {...{ "accessibilityHint": "Opens the diff" }} />', ['x.tsx:1 accessibilityHint outside of an element']],
    ['a state under a key in brackets', "const p = { ['accessibilityState']: state };", ['x.tsx:1 accessibilityState outside of an element']],
    ['a description that is undefined', '<Pressable aria-describedby={undefined} accessibilityHint="Opens the diff" />', ['x.tsx:1 accessibilityHint']],
    ['a state that is undefined', '<Pressable aria-pressed={undefined} accessibilityState={{ selected }} />', ['x.tsx:1 accessibilityState selected']],
    ['the button of react-native', "import { Button } from 'react-native'; <Button accessibilityHint=\"Opens the diff\" />", ['x.tsx:1 accessibilityHint']],
    ['another button that took its name', "import { AlertButton as Button } from '@/components/ui/button'; <Button accessibilityHint=\"Hi\" />", ['x.tsx:1 accessibilityHint']],
  ])('would not, for %s', (_, source, expected) => {
    expect(lost('x.tsx', source)).toEqual(expected);
  });

  it.each([
    '<Pressable aria-pressed={on} accessibilityState={{ selected: on }} />',
    '<Pressable disabled={off} accessibilityState={{ disabled: off }} />',
    '<Pressable aria-describedby={id} accessibilityHint="Opens the diff" />',
    "import { Button } from '@/components/ui/button'; <Button accessibilityHint=\"Opens the diff\" />",
    "import { Button as Go } from '../ui/button'; <Go accessibilityHint=\"Opens the diff\" />",
    "type Props = Omit<ButtonProps, 'accessibilityHint'>;",
  ])('do, for %s', (source) => {
    expect(lost('components/x/x.tsx', source)).toEqual([]);
  });

  it('would not, for a hint made in a file without elements', () => {
    expect(lost('x.ts', "export const hint = <T>(text: T) => ({ accessibilityHint: text });")).toEqual(['x.ts:1 accessibilityHint outside of an element']);
  });
});
