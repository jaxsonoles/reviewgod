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

const sources = [
  ...['app', 'components', 'lib'].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => join(dir, file)),
  ),
  'app.json',
  'babel.config.js',
  'global.css',
  'metro.config.js',
].map(read);

const isNamed = (name: string) =>
  ["'", '"'].some((quote) => sources.some((text) => text.includes(quote + name + quote) || text.includes(`${quote}${name}/`)));

describe('dependencies in package.json', () => {
  const names = Object.keys(JSON.parse(read('package.json')).dependencies);

  it('are each used by the app, or have a reason to stay', () => {
    expect(names.filter((name) => !isNamed(name) && !(name in NEEDED_ANYWAY))).toEqual([]);
  });

  it('have no reason written down for a package that is used or gone', () => {
    expect(Object.keys(NEEDED_ANYWAY).filter((name) => isNamed(name) || !names.includes(name))).toEqual([]);
  });
});
