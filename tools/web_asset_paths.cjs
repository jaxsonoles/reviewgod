// A Metro asset plugin (transformer.assetPlugins), added by metro.config.js for the web export only.
// The export puts a font or icon of a package under assets/ by where it was found, so in assets/node_modules/, and
// the upload to Cloudflare Pages skips every folder of that name. The files go to assets/packages/ instead. Expo
// takes both the place of the file and every address of it from here, and adds the hash to the name afterwards.

/**
 * @template {{ httpServerLocation: string }} T
 * @param {T} asset
 * @returns {T}
 */
module.exports = function webAssetPaths(asset) {
  // Only an export has this. The development server finds the file by its address, which must stay as it is.
  if (!asset.httpServerLocation.includes('?export_path=')) return asset;
  return { ...asset, httpServerLocation: asset.httpServerLocation.replace(/(?<=\/)node_modules(?=\/|$)/g, 'packages') };
};
