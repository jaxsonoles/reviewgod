import { readFileSync } from 'node:fs';

/** Contrast as WCAG 2 defines it, for tests. The colours come from global.css, the one place that sets them. */

export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];
export type Theme = 'light' | 'dark';
export const THEMES: readonly Theme[] = ['light', 'dark'];

/** WCAG 1.4.11: what a player must see to use a control needs this much against what is next to it. */
export const NON_TEXT_MIN = 3;

function luminance(colour: Rgb): number {
  const [r, g, b] = colour.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** The colour that shows when `top` is painted on `under`. */
export function paint([r, g, b, alpha]: Rgba, under: Rgb): Rgb {
  const mix = (t: number, u: number) => t * alpha + u * (1 - alpha);
  return [mix(r, under[0]), mix(g, under[1]), mix(b, under[2])];
}

/** The colours of one theme by their name in class names: `bg-card` is `card`. */
export function themeColours(theme: Theme, css = readFileSync(`${__dirname}/../global.css`, 'utf8')): Map<string, Rgb> {
  const block = css.match(new RegExp(`@variant ${theme} \\{([^}]*)\\}`))?.[1];
  if (!block) throw new Error(`global.css has no ${theme} theme`);
  const colours = new Map<string, Rgb>();
  for (const [, name, value] of block.matchAll(/--color-([\w-]+):\s*([^;]+);/g)) {
    const hex = value.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (!hex) throw new Error(`Cannot read --color-${name}: ${value}`);
    colours.set(name, [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)]);
  }
  return colours;
}

/** The colour of `name` on `under`. `name` may have an opacity, as in class names: `primary/35`. */
export function colourOn(colours: Map<string, Rgb>, name: string, under: Rgb = [0, 0, 0]): Rgb {
  const [token, percent = '100'] = name.split('/');
  const colour = colours.get(token);
  if (!colour) throw new Error(`global.css has no --color-${token}`);
  return paint([...colour, Number(percent) / 100], under);
}

/** How well `front` stands out from `back`. Both are names, `back` may be several from the bottom up. */
export function ratio(theme: Theme, front: string, ...back: string[]): number {
  const colours = themeColours(theme);
  const under = back.reduce<Rgb>((below, name) => colourOn(colours, name, below), [0, 0, 0]);
  return contrast(colourOn(colours, front, under), under);
}
