/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { colourOn, contrast, NON_TEXT_MIN, ratio, themeColours, THEMES } from '../test-contrast';
import { mockLucideIcons, mockReactNative } from '../test-mocks';

mockReactNative();
mockLucideIcons();
const { FOCUS_RING, FOCUS_RING_INSET } = await import('./focus-ring');
const { DAY_STATE, TODAY_OPEN } = await import('../status/day-state');

const ROOT = `${import.meta.dirname}/../..`;
const source = (path: string) => readFileSync(`${ROOT}/${path}`, 'utf8');
const sources = ['app', 'components'].flatMap((dir) =>
  readdirSync(`${ROOT}/${dir}`, { recursive: true, encoding: 'utf8' })
    .map((file) => `${dir}/${file.replaceAll('\\', '/')}`)
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.test.ts'))
);

/** Colours one on top of another, from the bottom up, and where they are. */
type Place = [where: string, ...colours: string[]];

const PAGES: Place[] = [
  ['the page', 'background'],
  ['a card', 'card'],
];

/** What a focus ring is drawn on. A button's ring keeps away from the button, so the button's own colour is not here. */
const RING_ON: Place[] = [
  ...PAGES,
  ['a menu or a notice', 'popover'],
  ['the head of a file, a row under the mouse, the text of a licence', 'muted'],
  ['the head of a file under the mouse', 'secondary'],
  ['the tutorial bar, the chosen theme, the current menu item', 'accent'],
  ['the On Call card after a shift', 'background', 'accent/40'],
  ['the sidebar', 'sidebar'],
  ['the open screen in the sidebar', 'sidebar-accent'],
  ['the notice about a save', 'warn-subtle'],
  ['folded lines', 'background', 'diff-hunk/60'],
  ['folded lines under the mouse', 'diff-hunk'],
];

const DIFF: Place[] = [
  ['an unchanged line', 'background'],
  ['an added line', 'diff-add'],
  ['its number', 'diff-add-gutter'],
  ['a removed line', 'diff-del'],
  ['its number', 'diff-del-gutter'],
];

const INPUT_ON: Place[] = [
  ...PAGES,
  ['an answer or a theme under the mouse', 'muted'],
  ['the chosen theme', 'accent'],
];

/** The names of the colours that class names of this kind use. */
const used = (classes: string, kind: 'bg' | 'border' | 'outline') =>
  [...classes.matchAll(new RegExp(`(?:^|[\\s:'])${kind}-([a-z][\\w-]*(?:/\\d+)?)`, 'g'))].map((m) => m[1]);

describe('the helper', () => {
  it('computes what WCAG says', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([255, 255, 255], [255, 255, 255])).toBe(1);
    // The best known grey: the lightest that is still fine for text on white.
    expect(contrast([0x76, 0x76, 0x76], [255, 255, 255])).toBeCloseTo(4.54, 2);
  });

  it('paints a colour with an opacity over what is under it', () => {
    const colours = themeColours('light', '@variant light { --color-a: #000000; --color-b: #ffffff; }');
    expect(colourOn(colours, 'a/40', colourOn(colours, 'b'))).toEqual([153, 153, 153]);
    expect(() => colourOn(colours, 'c')).toThrow('--color-c');
  });
});

for (const theme of THEMES) {
  describe(`the ${theme} theme`, () => {
    const stands = (front: string, [where, ...back]: Place) =>
      it(`${front} on ${where} (${back.join(' + ')})`, () => {
        expect(ratio(theme, front, ...back)).toBeGreaterThanOrEqual(NON_TEXT_MIN);
      });

    describe('shows the focus', () => {
      const colours = themeColours(theme);
      // Each ring by itself, and any colour of the theme: a ring must not pass on the colour of the other, or by
      // having a colour this test does not know.
      for (const [name, ring] of [['the ring outside', FOCUS_RING], ['the ring inside', FOCUS_RING_INSET]] as const) {
        const fronts = used(ring!, 'outline').filter((c) => colours.has(c.split('/')[0]));
        it(`${name} has one colour of the theme`, () => expect(fronts).toHaveLength(1));
        for (const front of fronts) for (const [where, ...back] of RING_ON) stands(front, [`${where}, ${name}`, ...back]);
      }
    });

    describe('shows where the keyboard is in the diff', () => {
      const [, picked, moved] = source('components/diff/diff-line-row.tsx').match(/selected \? '([^']*)' : '([^']*)'\s*\)}\s*\/>/)!;
      for (const place of DIFF) stands(used(moved, 'border')[0], place);
      const frames = used(picked, 'border');
      stands(theme === 'dark' ? frames.at(-1)! : frames[0], ['the picked line', 'diff-select']);
    });

    describe('shows the edge of what can be filled in or chosen', () => {
      for (const place of INPUT_ON) stands('input-strong', place);
      if (theme === 'dark') stands('input-strong', ['the inside of the comment box', 'card', 'input/30']);
      it('the knob on the off switch', () => {
        // It is `bg-background dark:bg-foreground`.
        expect(ratio(theme, theme === 'dark' ? 'foreground' : 'background', 'input-strong')).toBeGreaterThanOrEqual(NON_TEXT_MIN);
      });
    });

    describe('shows which toggles are on', () => {
      const toggle = source('components/ui/toggle.tsx');
      const edge = (part: RegExp) => used(toggle.match(part)?.[1] ?? '', 'border')[0];
      const on = edge(/props\.pressed && '([^']*)'/);
      const off = edge(/outline: cn\(\s*'([^']*)'/);
      // The fill of a toggle that is on is quiet, so its edge has to do it.
      it('with an edge that is not the edge of one that is off', () => {
        expect([on, off]).toEqual([expect.any(String), expect.any(String)]);
        const colours = themeColours(theme);
        for (const [, page] of PAGES) {
          const under = colourOn(colours, page);
          expect(contrast(colourOn(colours, on, under), colourOn(colours, off, under))).toBeGreaterThanOrEqual(NON_TEXT_MIN);
        }
      });
      it('with an edge that stands out on both of its sides', () => {
        expect(on).toBeString();
        for (const back of [...PAGES.map(([, page]) => page), 'accent']) expect(ratio(theme, on, back)).toBeGreaterThanOrEqual(NON_TEXT_MIN);
      });
    });

    describe('shows which theme is chosen', () => {
      const picker = source('components/you/settings-panel.tsx').match(/<Icon as=\{on \? Check : t\.icon\} className=\{cn\('size-4', on \? '([^']*)'/);
      // The fills of the chosen one and the others are nearly the same, so a check mark has to do it.
      it('with a check mark in place of its icon', () => expect(picker).not.toBeNull());
      it('which stands out from the fill it is on', () => {
        const [, check] = picker?.[1].match(/^text-([\w-]+)$/) ?? [];
        expect(check).toBeString();
        expect(ratio(theme, check, 'accent')).toBeGreaterThanOrEqual(NON_TEXT_MIN);
      });
    });

    describe('shows every bar of the uptime strip', () => {
      for (const [state, bar] of [...Object.entries(DAY_STATE).map(([s, d]) => [s, d.bar] as const), ['today, not started', TODAY_OPEN] as const]) {
        // The fill of an open day is quiet and pulses, so there the frame has to do it.
        const colours = bar.frame ? used(bar.frame, 'border') : bar.fill.flatMap((box) => used(box, 'bg'));
        it(`${state} has a colour`, () => expect(colours.length).toBeGreaterThan(0));
        for (const colour of new Set(colours)) for (const [where, ...back] of PAGES) stands(colour, [`${where}: ${state}`, ...back]);
      }
    });
  });
}

describe('the components', () => {
  it('draw the edge of an input, a choice and an off switch in the strong colour', () => {
    for (const [path, name] of [
      ['components/ui/textarea.tsx', 'border-input-strong'],
      ['components/review/diagnosis.tsx', 'border-input-strong'],
      ['components/you/settings-panel.tsx', 'border-input-strong'],
      ['components/ui/switch.tsx', 'bg-input-strong'],
    ]) {
      expect(source(path)).toContain(name);
      expect(source(path)).not.toMatch(/(?:border-input|(?<!dark:)bg-input)(?!-strong)/);
    }
  });

  // A script moves the focus to these texts so that a screen reader goes on from there. Tab never stops at them and
  // there is nothing to press, so a ring would promise a control that is not there.
  const NO_RING = [
    'components/outcome/verdict-hero.tsx',
    'components/review/diagnosis.tsx',
    'components/review/pr-header.tsx',
    'components/review/teammate-hint.tsx',
  ];
  // The rows of the diff are not tab stops. j and k move a frame over them instead.
  const OWN_FRAME = ['components/diff/diff-line-row.tsx'];

  // The menu moves the focus to the item under the mouse, which has its fill. The ring comes back with the next key.
  const NOT_FOR_THE_MOUSE = ['components/ui/dropdown-menu.tsx'];

  it('take the outline of the browser away only for the ring, or where no ring belongs', () => {
    const without = sources.filter((path) => source(path).includes('outline-none'));
    expect(without.sort()).toEqual([...NO_RING, ...OWN_FRAME, ...NOT_FOR_THE_MOUSE, 'components/ui/focus-ring.ts'].sort());
    for (const path of NO_RING) expect(source(path)).toMatch(/\{\.\.\.FOCUS_TARGET\}[^>]*web:outline-none/);
  });

  it('give every scroll view a ring, as Tab can stop at one that has no control in it', () => {
    // These always have controls in them: the items of a filter menu, and the buttons of the crash screen.
    const NEVER_EMPTY = ['components/practice/filter-menu.tsx', 'components/common/error-view.tsx'];
    const views = sources
      .filter((path) => !NEVER_EMPTY.includes(path))
      .flatMap((path) => (source(path).match(/<ScrollView\s(?:[^>{]|\{(?:[^{}]|\{[^{}]*\})*\})*>/g) ?? []).map((tag) => ({ path, tag })));
    expect(views.length).toBeGreaterThan(12);
    expect(views.filter(({ tag }) => !tag.includes('FOCUS_RING_INSET'))).toEqual([]);
  });

  it('let Tab stop at the text of a licence on web, and give it a name, as no control in it could take the focus', () => {
    const licences = source('app/licenses.tsx');
    expect(licences).toMatch(/<ScrollView\s+\{\.\.\.LICENCE_TEXT\}[^>]*FOCUS_RING_INSET/);
    expect(licences).toMatch(/LICENCE_TEXT =\s+Platform\.OS === 'web' \? \{[^}]*'aria-label': '[^']+'[^}]*tabIndex: 0/);
  });

  it('never show the focus with a fill or a faint ring', () => {
    for (const path of sources) expect(`${path}: ${source(path).match(/focus-visible:(?:bg|ring)-\S+|ring-ring\/\d+/)?.[0]}`).toBe(`${path}: undefined`);
  });
});

describe('the shapes of the days', () => {
  it('differ without their colours', () => {
    const shape = (bar: (typeof DAY_STATE)['ok']['bar']) =>
      [bar.frame, ...bar.fill].map((box) => box?.replace(/(?:bg|border)-\S+/g, '').trim() ?? 'no frame').join(' | ');
    const shapes = [...Object.values(DAY_STATE).map((d) => d.bar), TODAY_OPEN].map(shape);
    expect(new Set(shapes).size).toBe(6);
  });
});

