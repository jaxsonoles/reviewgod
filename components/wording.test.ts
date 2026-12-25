/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

// The same texts are read on phones, with a keyboard and by screen readers, and by players who do not see red and green
// apart. So they say "pick" or "press", not "tap", and never name a line or an answer by its colour alone.

const ROOT = join(import.meta.dir, '..');

const TOUCH = /\b(?:tap|taps|tapped|tapping|click|clicks|clicked|clicking|swipe)\b/i;
const COLOUR = /\b(?:green|red|amber)\b/i;
/** Next to a colour, one of these says the same in another way. */
const SIGN = /\((?:\+|-)\)/;

const FINE: Record<string, string> = {
  'A tap when you pick a line, a buzz on the verdict.': 'what haptics feel like, shown on phones only',
  'Read the red': 'the name of a commendation, whose description says "a removed line"',
  'read-the-red': 'its id',
};

/** The texts of a source file that read like words to a player, and what is wrong with them. */
function wrong(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return;
    // Class names, ids and the like are for the browser. A name for screen readers is a text like any other.
    if (ts.isJsxAttribute(node) && /^(?:id|role|key|\w*[cC]lassName|nativeID)$/.test(node.name.getText(tree))) return;
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      const text = node.text.replace(/\s+/g, ' ').trim();
      const at = `${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`;
      if (!(text in FINE)) {
        if (TOUCH.test(text)) found.push(`${at} touch: ${text}`);
        // Each sentence that names a colour also names the sign.
        for (const part of text.split(/(?<=[.!?,]) /)) if (COLOUR.test(part) && !SIGN.test(part)) found.push(`${at} colour: ${part}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('the words of the game', () => {
  it('hold without a touch screen and without colours', () => {
    const files = [...new Bun.Glob('{app,components,lib}/**/*.{ts,tsx}').scanSync({ cwd: ROOT })]
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => !/\.test\.tsx?$|\/test-[\w-]+\.ts$|\/fixtures\//.test(f));
    expect(files).toEqual(expect.arrayContaining(['app/welcome.tsx', 'components/tutorial/coach.ts', 'lib/game/stats.ts']));
    expect(files.flatMap((f) => wrong(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });

  it.each([
    ["const a = 'Not quite. The green one is what broke.';", ['x.tsx:1 colour: The green one is what broke.']],
    ["const a = 'Green lines with a plus (+) were added. Red lines were removed.';", ['x.tsx:1 colour: Red lines were removed.']],
    ['<Text>Tapped line: your comment</Text>', ['x.tsx:1 touch: Tapped line: your comment']],
    ['<Button accessibilityLabel={`Tap line ${n}`} />', ['x.tsx:1 touch: Tap line']],
  ])('would not, for %s', (source, expected) => {
    expect(wrong('x.tsx', source)).toEqual(expected);
  });

  it('may name a colour next to its sign', () => {
    expect(wrong('x.tsx', "const a = 'green lines with a plus (+) were added, red lines with a minus (-) were removed';")).toEqual([]);
  });
});
