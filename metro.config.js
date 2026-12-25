const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const config = getDefaultConfig(__dirname);

// Set by `bun run build:web`. The apps for phones find their files another way, so they never get this.
if (process.env.WEB_EXPORT) {
  config.transformer.assetPlugins = [...(config.transformer.assetPlugins ?? []), require.resolve('./tools/web_asset_paths.cjs')];
}

module.exports = withUniwindConfig(config, {
  // relative path to your global.css file (from previous step)
  cssEntryFile: './global.css',
  // (optional) path where we gonna auto-generate typings
  // defaults to project's root
  dtsFile: './uniwind-types.d.ts',
});
