/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

// Packages no file names, but that must stay installed.
const NEEDED_ANYWAY: Record<string, string> = {
  'expo-constants': 'required peer of expo-router',
  'expo-linking': 'required peer of expo-router',
  'expo-system-ui': 'applies userInterfaceStyle from app.json on Android',
  'react-dom': 'required peer of react-native-web',
  'react-native-web': 'Metro uses it in place of react-native on web',
  'react-native-worklets': 'required peer of react-native-reanimated',
};

// In the app's code only an import counts, so a string such as 'color' cannot stand in for a package.
const code = ['app', 'components', 'lib'].flatMap((dir) =>
  readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    // Not tests or what only tests use: a package they need belongs in devDependencies.
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|(?:^|[\\/])test-mocks\.ts$|(?:^|[\\/])fixtures[\\/]/.test(file))
    .map((file) => read(join(dir, file))),
);
// Settings files name a package as a plain string: a preset, an @import. In app.json only the plugins are packages:
// its other values ("metro", "dark", "portrait") are not.
const plugins: (string | [string, unknown])[] = JSON.parse(read('app.json')).expo.plugins ?? [];
const settings = [
  JSON.stringify(plugins.map((plugin) => (typeof plugin === 'string' ? plugin : plugin[0]))),
  ...['babel.config.js', 'global.css', 'metro.config.js'].map(read),
];

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `text`, a source file of the app, imports the package. */
export const imports = (text: string, name: string) =>
  new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)(['"])${escaped(name)}(?:/[^'"]*)?\\1`).test(text);

const isNamed = (name: string) =>
  code.some((text) => imports(text, name)) ||
  ["'", '"'].some((quote) => settings.some((text) => text.includes(quote + name + quote) || text.includes(`${quote}${name}/`)));

describe('imports()', () => {
  it('sees every way of importing a package, and a file inside one', () => {
    for (const line of [
      `import x from 'color';`,
      `import { x } from "color";`,
      `import type { X } from 'color';`,
      `export * from 'color';`,
      `import 'color';`,
      `const x = require('color');`,
      `const x = await import('color');`,
      `import x from 'color/named';`,
      `import {\n  x,\n} from\n  'color';`,
    ]) {
      expect([line, imports(line, 'color')]).toEqual([line, true]);
    }
  });

  it('does not take a string, a longer name or a local file for the package', () => {
    for (const line of [
      `const kind = 'color';`,
      `style={{ color: 'color' }}`,
      `import x from 'color-string';`,
      `import x from '@scope/color';`,
      `import x from './color';`,
      `// import x from the 'color' package`,
    ]) {
      expect([line, imports(line, 'color')]).toEqual([line, false]);
    }
  });
});

describe('dependencies in package.json', () => {
  const names = Object.keys(JSON.parse(read('package.json')).dependencies);

  it('are each used by the app, or have a reason to stay', () => {
    expect(names.filter((name) => !isNamed(name) && !(name in NEEDED_ANYWAY))).toEqual([]);
  });

  it('have no reason written down for a package that is used or gone', () => {
    expect(Object.keys(NEEDED_ANYWAY).filter((name) => isNamed(name) || !names.includes(name))).toEqual([]);
  });
});
