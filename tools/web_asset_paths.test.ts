/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import webAssetPaths from './web_asset_paths.cjs';

const at = (httpServerLocation: string) => webAssetPaths({ httpServerLocation, name: 'Mono' });

describe('where the web export puts the files of packages', () => {
  it('is a folder the host does not skip, however deep the package is', () => {
    for (const [from, to] of [
      ['node_modules/@fonts/mono', 'packages/@fonts/mono'],
      ['node_modules/a/node_modules/b', 'packages/a/packages/b'],
      ['../../node_modules/a', '../../packages/a'],
      ['node_modules', 'packages'],
    ]) {
      expect(at(`/assets?export_path=/assets/${from}`)).toEqual({ httpServerLocation: `/assets?export_path=/assets/${to}`, name: 'Mono' });
    }
  });

  it('stays the same for the files of the game and for names that only look alike', () => {
    for (const path of ['assets/images', 'my_node_modules/a', 'node_modules.old/a']) {
      expect(at(`/assets?export_path=/assets/${path}`).httpServerLocation).toBe(`/assets?export_path=/assets/${path}`);
    }
  });

  it('is not changed for the development server or for the apps on phones, which find files by it', () => {
    for (const path of ['/assets/?unstable_path=./node_modules/a', '/assets/node_modules/a']) expect(at(path).httpServerLocation).toBe(path);
  });

  it('is only changed when the web export asks for it', () => {
    const plugins = (env: Record<string, string>) => {
      const root = join(import.meta.dirname, '..');
      const { WEB_EXPORT: _, ...rest } = process.env;
      const script = "process.stdout.write('\\n' + JSON.stringify(require('./metro.config.js').transformer.assetPlugins ?? []))";
      const run = spawnSync('node', ['-e', script], { cwd: root, encoding: 'utf8', env: { ...rest, ...env } });
      expect(run.stderr).toBe('');
      return JSON.parse(run.stdout.split('\n').at(-1)!);
    };
    expect(plugins({})).toEqual([]);
    expect(plugins({ WEB_EXPORT: '1' })).toEqual([join(import.meta.dirname, 'web_asset_paths.cjs')]);
  }, 30_000);
});
