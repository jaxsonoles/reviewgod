/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';

// react-native-web drops `accessibilityState` and `accessibilityHint` without a word, so on web each needs the ARIA
// prop that does the same. What the browser makes of them is tested in e2e/aria.e2e.ts.

const ROOT = join(import.meta.dir, '..');
const SOURCES = [...new Bun.Glob('{app,components}/**/*.{ts,tsx}').scanSync({ cwd: ROOT })]
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => !/\.test\.tsx?$|\/test-[\w-]+\.ts$/.test(f));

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
    expect(SOURCES).toEqual(expect.arrayContaining(['app/(tabs)/index.tsx', 'components/diff/diff-line-row.tsx', 'components/diff/use-diff-keys.ts']));
    expect(SOURCES.flatMap((f) => lost(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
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

// A label on an element without a role that can have a name is lost as well: many screen readers skip it and read what
// is in the element, or nothing.

/**
 * The roles that ARIA lets an author name, in version 1.2 (section 5.2.8.4) and in the draft of 1.3. Not in it: the ones
 * that must not have a name (`generic`, `paragraph`, `presentation`, `term`...), and `label`, `text` and the like, which
 * are roles of React Native alone. A `div` or a `span` without a role is `generic`.
 */
const CAN_BE_NAMED = new Set(
  `alert alertdialog application article banner blockquote button cell checkbox columnheader combobox complementary
  contentinfo dialog document feed figure form grid gridcell group heading img link list listbox listitem log main
  marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation note option progressbar radio
  radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status switch tab table
  tablist tabpanel textbox timer toolbar tree treegrid treeitem`.split(/\s+/)
);
/** What react-native-web makes of the roles that only React Native knows. */
const WEB_ROLE: Record<string, string> = { adjustable: 'slider', header: 'heading', image: 'img', summary: 'region' };
/** The roles that elements from packages have of their own on web. The rest of `react-native` has none. */
const PACKAGES: Record<string, Record<string, string>> = {
  // The label of an Image becomes the `alt` of an `img`.
  'react-native': { Button: 'button', Image: 'img', TextInput: 'textbox' },
  'react-native-reanimated': {},
  'expo-router': { Link: 'link' },
  '@rn-primitives/progress': { Root: 'progressbar' },
  '@rn-primitives/toggle': { Root: 'button' },
};
const PLAIN = new Set(['react-native', 'react-native-reanimated']);
const TAGS: Record<string, string> = { a: 'link', button: 'button', img: 'img', main: 'main', nav: 'navigation', input: 'textbox', textarea: 'textbox' };
const LABELS = new Set(['aria-label', 'aria-labelledby', 'accessibilityLabel', 'accessibilityLabelledBy']);
const NONE = 'no role';
const UNKNOWN = 'a role that this test cannot find out';

const isFalse = ({ initializer }: ts.JsxAttribute) => !!initializer && ts.isJsxExpression(initializer) && initializer.expression?.kind === ts.SyntaxKind.FalseKeyword;

type Element = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
type Read = (path: string) => string | undefined;

const fromDisk: Read = (path) => {
  for (const end of ['.tsx', '.ts']) if (existsSync(join(ROOT, path + end))) return readFileSync(join(ROOT, path + end), 'utf8');
};
const parse = (file: string, source: string) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

function find<T extends ts.Node>(node: ts.Node, is: (n: ts.Node) => n is T): T[] {
  const found = is(node) ? [node] : [];
  ts.forEachChild(node, (child) => void found.push(...find(child, is)));
  return found;
}
const isElement = (n: ts.Node): n is Element => ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n);
const isDeclared = (n: ts.Node): n is ts.FunctionDeclaration | ts.VariableDeclaration => ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n);

/** The roles that a value can turn out to be. */
function rolesIn(value: ts.Node | undefined): string[] {
  if (!value) return [UNKNOWN];
  if (ts.isStringLiteralLike(value)) return [WEB_ROLE[value.text] ?? value.text];
  if (ts.isJsxExpression(value) || ts.isAsExpression(value) || ts.isParenthesizedExpression(value)) return rolesIn(value.expression);
  if (ts.isConditionalExpression(value)) return [...rolesIn(value.whenTrue), ...rolesIn(value.whenFalse)];
  return value.getText() === 'undefined' ? [NONE] : [UNKNOWN];
}

/** The name of a prop in an object: `role`, `'role'` or `['role']`. */
function nameOf({ name }: ts.ObjectLiteralElementLike): string | undefined {
  const key = name && ts.isComputedPropertyName(name) ? name.expression : name;
  return key && (ts.isIdentifier(key) ? key === name : ts.isStringLiteralLike(key)) ? (key as ts.Identifier | ts.StringLiteralLike).text : undefined;
}
const roleOfObject = (o: ts.ObjectLiteralExpression) => {
  const role = o.properties.find((p) => nameOf(p) === 'role') ?? o.properties.find((p) => nameOf(p) === 'accessibilityRole');
  return role && rolesIn(ts.isPropertyAssignment(role) ? role.initializer : undefined);
};

/** The roles that an element can have on web: its own, or else the one that its component gives it. */
function rolesOf(element: Element, file: string, read: Read): string[] {
  const tree = element.getSourceFile();
  const own = (name: string) => element.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
  const given = own('role') ?? own('accessibilityRole');
  if (given) return rolesIn(given.initializer);

  // `{...landmark}`, for objects that are written out in the same file.
  for (const spread of element.attributes.properties.filter(ts.isJsxSpreadAttribute)) {
    const { expression } = spread;
    const from = ts.isIdentifier(expression) ? find(tree, isDeclared).find((d) => d.name?.getText() === expression.text) : expression;
    // Not an object that is the value of a prop, as in `{ style: { role: 'button' } }`. `Platform.select({ web: … })` is one.
    const isValue = ({ parent }: ts.Node) => ts.isPropertyAssignment(parent) && !ts.isCallExpression(parent.parent.parent);
    const isProps = (o: ts.Node): boolean => o === from || (!isValue(o) && isProps(o.parent));
    const objects = from && !ts.isFunctionDeclaration(from) ? find(from, ts.isObjectLiteralExpression).filter(isProps) : [];
    const roles = objects.flatMap((o) => roleOfObject(o) ?? []);
    if (roles.length) return roles;
  }

  // Without an address an `a` is a plain box.
  const tag = element.tagName.getText();
  const roles = tag === 'a' && !own('href') && !element.attributes.properties.some(ts.isJsxSpreadAttribute) ? [NONE] : rolesOfComponent(tag, tree, file, read);
  // `<Link asChild><Pressable /></Link>`: the one inside gets what the one outside has.
  const outside = ts.isJsxOpeningElement(element) ? element.parent.parent : element.parent;
  if (roles.includes(NONE) && ts.isJsxElement(outside) && outside.openingElement.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText() === 'asChild' && !isFalse(p)))
    return rolesOf(outside.openingElement, file, read);
  return roles;
}

function rolesOfComponent(tag: string, tree: ts.SourceFile, file: string, read: Read): string[] {
  if (/^[a-z]/.test(tag)) return [TAGS[tag] ?? NONE];
  const [first, member] = tag.split('.');
  for (const line of tree.statements.filter(ts.isImportDeclaration)) {
    const { name, namedBindings } = line.importClause ?? {};
    const one = namedBindings && ts.isNamedImports(namedBindings) ? namedBindings.elements.find((e) => e.name.text === first) : undefined;
    const all = name?.text === first || (namedBindings && ts.isNamespaceImport(namedBindings) && namedBindings.name.text === first);
    if (!one && !all) continue;
    const from = (line.moduleSpecifier as ts.StringLiteral).text;
    const theirs = one ? (one.propertyName ?? one.name).text : (member ?? first);
    if (from in PACKAGES) return [PACKAGES[from][theirs] ?? (PLAIN.has(from) ? NONE : UNKNOWN)];
    const path = from.startsWith('@/') ? from.slice(2) : from.startsWith('.') ? posix.join(posix.dirname(file), from) : undefined;
    const source = path && read(path);
    return source && one ? rolesOfComponent(theirs, parse(path, source), path, read) : [UNKNOWN];
  }
  // A component of the game: the label goes to the element that gets the rest of its props.
  const component = find(tree, isDeclared).find((d) => d.name?.getText() === first);
  const code = component && ts.isVariableDeclaration(component) ? component.initializer : component;
  if (member || !code || !(ts.isFunctionDeclaration(code) || ts.isArrowFunction(code))) return [UNKNOWN];
  const props = code.parameters[0]?.name;
  const rest = props && ts.isObjectBindingPattern(props) ? props.elements.find((e) => e.dotDotDotToken)?.name.getText() : props?.getText();
  const inside = find(code, isElement).filter((e) => e.attributes.properties.some((p) => ts.isJsxSpreadAttribute(p) && p.expression.getText() === rest));
  return inside.length ? inside.flatMap((e) => rolesOf(e, file, read)) : [UNKNOWN];
}

/**
 * Every label in a source file on something that cannot have a name on web. It reads the code without running it, so it
 * does not see: a role or a label that is put together at run time or comes in with props from somewhere else; that a
 * role in a spread object is only there on a condition, as in `{...(on ? { role: 'img' } : {})}` (a `Main` inside a
 * `Main` is a plain box); an `asChild` that turns out to be false; a later spread that takes a role away; what a package
 * does with a label, for which it trusts the list above; a label that says less than what it hides, or the same as the
 * text in it.
 * What a browser makes of it all is tested in e2e/aria.e2e.ts, on the screens it goes to.
 */
function unnamed(file: string, source: string, read: Read = fromDisk): string[] {
  const tree = parse(file, source);
  const found: string[] = [];
  const check = (node: ts.Node, what: string, roles: string[]) => {
    const bad = roles.find((role) => !CAN_BE_NAMED.has(role));
    const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    if (bad) found.push(`${file}:${line} ${what}, with ${[NONE, UNKNOWN].includes(bad) ? bad : `the role ${bad}`}`);
  };
  for (const label of find(tree, ts.isJsxAttribute)) {
    const name = label.name.getText(tree);
    const element = label.parent.parent;
    if (LABELS.has(name) && isGiven(label, tree)) check(label, `${name} on ${element.tagName.getText(tree)}`, rolesOf(element, file, read));
  }
  // Props in an object: the role has to be there too, as nothing here tells which element gets them.
  for (const object of find(tree, ts.isObjectLiteralExpression)) {
    const label = object.properties.find((p) => LABELS.has(nameOf(p) ?? ''));
    if (label) check(label, `${nameOf(label)} in an object`, roleOfObject(object) ?? [NONE]);
  }
  return found;
}

describe('labels for screen readers', () => {
  it('are all on something that can have a name on web', () => {
    expect(SOURCES.flatMap((f) => unnamed(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  const RN = "import { Pressable, Text, View, Image, TextInput } from 'react-native'; import Animated from 'react-native-reanimated'; ";
  const PARTS: Record<string, string> = {
    'components/x/chip': `${RN} export function Chip({ on, ...props }) { return <View><Pressable role="button" {...props} /></View>; } export const Card = (props) => <View {...props} />; export function Words({ variant, ...props }) { return <Text role={ROLE[variant]} {...props} />; }`,
    'components/x/area': `${RN} export function Area(props) { const landmark = web ? ({ role: 'main', id: 'content' } as const) : undefined; return <View {...landmark} {...props} />; }`,
    'components/x/to': `${RN} import { Link } from 'expo-router'; export function To({ href, ...props }) { return <Link href={href} asChild><Pressable {...props} /></Link>; }`,
  };
  const scan = (source: string) => unnamed('components/x/x.tsx', RN + source, (path) => PARTS[path]).map((s) => s.replace('components/x/x.tsx:1 ', ''));

  it.each([
    ['a box', '<View accessibilityLabel="Step 1 of 4" />', ['accessibilityLabel on View, with no role']],
    ['a text', '<Text aria-label="3 points">+3</Text>', ['aria-label on Text, with no role']],
    ['a text of the game', "import { Words } from '@/components/x/chip'; <Words aria-label=\"3 points\" />", ['aria-label on Words, with a role that this test cannot find out']],
    ['an animated box', '<Animated.View accessible accessibilityLabel="3 points" />', ['accessibilityLabel on Animated.View, with no role']],
    ['a box named by another', '<View aria-labelledby="title" />', ['aria-labelledby on View, with no role']],
    ['a pressable without a role', '<Pressable aria-label="Close" />', ['aria-label on Pressable, with no role']],
    ['a role that takes no name', '<View role="presentation" aria-label="Close" />', ['aria-label on View, with the role presentation']],
    ['a role that only phones know', '<Text accessibilityRole="text" accessibilityLabel="Close" />', ['accessibilityLabel on Text, with the role text']],
    ['a role that is not always there', '<View role={on ? \'img\' : undefined} aria-label="Close" />', ['aria-label on View, with no role']],
    ['a role made elsewhere', '<View role={role} aria-label="Close" />', ['aria-label on View, with a role that this test cannot find out']],
    ['a plain tag', '<div aria-label="Close" />', ['aria-label on div, with no role']],
    ['an object without a role', "const p = { 'aria-label': 'Close', tabIndex: 0 };", ['aria-label in an object, with no role']],
    ['an object with a key in brackets', "const p = { ['aria-label']: 'Close' };", ['aria-label in an object, with no role']],
    ['a role inside another prop', "const p = { style: { role: 'button' } }; <View {...p} aria-label=\"Close\" />", ['aria-label on View, with no role']],
    ['a link that keeps its role', "import { Link } from 'expo-router'; <Link asChild={false}><View aria-label=\"Close\" /></Link>", ['aria-label on View, with no role']],
    ['a link without an address', '<a aria-label="Close">Close</a>', ['aria-label on a, with no role']],
    ['a component that is a box', "import { Card } from './chip'; <Card aria-label=\"Close\" />", ['aria-label on Card, with no role']],
    ['a component from an unknown package', "import { Map } from 'maps'; <Map aria-label=\"Here\" />", ['aria-label on Map, with a role that this test cannot find out']],
  ])('would not be, for %s', (_, source, expected) => {
    expect(scan(source)).toEqual(expected);
  });

  it.each([
    '<View role="img" accessibilityLabel="Step 1 of 4" />',
    '<Pressable accessibilityRole="button" accessibilityLabel="Close" />',
    '<View accessibilityRole="image" accessibilityLabel="Step 1 of 4" />',
    "<View role={WEB ? 'navigation' : 'tablist'} aria-label={WEB ? 'Main' : undefined} />",
    '<View aria-label={undefined} />',
    '<TextInput accessibilityLabel="Comment" />',
    '<Image accessibilityLabel="A pager" />',
    '<button aria-label="Close" />',
    '<a href="/" aria-label="Home" />',
    "<View {...Platform.select({ web: { role: 'img' } })} aria-label=\"Close\" />",
    "const p = { ['role']: 'img', ['aria-label']: 'Close' };",
    "const p = on ? { role: 'img' } : { role: 'group' }; <View {...p} aria-label=\"Close\" />",
    "import { Link } from 'expo-router'; <Link asChild={true}><Pressable aria-label=\"Close\" /></Link>",
    "const p = { role: 'region' as const, 'aria-label': 'Licence text' };",
    "import { Chip } from '@/components/x/chip'; <Chip aria-label=\"Close\" />",
    "import { Area } from './area'; <Area accessibilityLabel=\"Loading\" />",
    "import { To } from './to'; <To accessibilityLabel=\"Open\" />",
    // Nothing gets a label from these.
    "type Props = { 'aria-label'?: string }; const label = props.accessibilityLabel;",
    'function Named({ accessibilityLabel }) { return null; }',
  ])('are, for %s', (source) => {
    expect(scan(source)).toEqual([]);
  });

  it('would not be if a button lost its role', () => {
    const button = "import { Button } from '@/components/ui/button'; <Button accessibilityLabel=\"Close\" />";
    const without: Read = (path) => fromDisk(path)?.replace('role="button"', '');
    expect(unnamed('x.tsx', button)).toEqual([]);
    expect(unnamed('x.tsx', button, without)).toEqual(['x.tsx:1 accessibilityLabel on Button, with no role']);
  });
});
